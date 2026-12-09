import { env } from '../../../config/env';
import { logger } from '../../../common/logging/logger';

/**
 * Low-level Mailcow REST client.
 *
 * Behaviour verified against the OpenAPI document served by the deployed
 * instance (https://mail.joinaoramail.com/api/openapi.yaml):
 *  - `get` routes use GET; every other route is POST with a JSON body.
 *  - Authentication is the `X-API-Key` header. A key only works from the IPs
 *    allowed for it; otherwise Mailcow answers 401 `api access denied for ip <ip>`.
 *  - Write routes answer HTTP 200 even when they fail. Success or failure is
 *    in the body: an array of `{type, msg}` messages (type success | danger |
 *    warning | info) or a single `{type: 'success'|'error', msg}`.
 *  - Read routes answer the object/list, or `{}` / `[]` when nothing exists.
 *
 * The API key never leaves this module: it is not logged, not returned and
 * not included in error messages.
 */

export type MailcowFailureKind =
  | 'not_configured'
  | 'auth_failed'
  | 'ip_not_allowed'
  | 'read_only_key'
  | 'rejected'
  | 'http_error'
  | 'network'
  | 'timeout'
  | 'invalid_response';

export class MailcowError extends Error {
  constructor(
    public readonly kind: MailcowFailureKind,
    message: string,
    /** Mailcow message keys, e.g. ['domain_exists'] — safe to log and map. */
    public readonly codes: string[] = [],
    public readonly httpStatus?: number,
    /** For ip_not_allowed: the source address Mailcow saw. */
    public readonly observedIp?: string,
  ) {
    super(message);
    this.name = 'MailcowError';
  }

  has(code: string): boolean {
    return this.codes.includes(code);
  }
}

export interface MailcowMessage {
  type: string;
  msg: unknown;
  log?: unknown;
}

export interface MailcowClientOptions {
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Extracts the message key from Mailcow's `msg` (a string or [key, ...values]). */
export function messageKey(msg: unknown): string {
  if (Array.isArray(msg)) return String(msg[0] ?? '');
  return String(msg ?? '');
}

/**
 * Decides whether a write answer means success.
 * Exported for unit tests — this is the most important guard in the module.
 */
export function interpretWriteResult(body: unknown): { ok: boolean; codes: string[]; messages: MailcowMessage[] } {
  if (body === null || body === undefined || body === '') {
    return { ok: false, codes: ['empty_response'], messages: [] };
  }
  const list: MailcowMessage[] = Array.isArray(body)
    ? (body as MailcowMessage[])
    : typeof body === 'object' && 'type' in (body as object)
      ? [body as MailcowMessage]
      : [];
  if (!list.length) return { ok: false, codes: ['unrecognised_response'], messages: [] };

  const codes = list.map((m) => messageKey(m.msg)).filter(Boolean);
  const failed = list.some((m) => m.type === 'danger' || m.type === 'error');
  const succeeded = list.some((m) => m.type === 'success');
  return { ok: succeeded && !failed, codes, messages: list };
}

function classifyAuthFailure(status: number, body: unknown): MailcowError | null {
  const msg = body && typeof body === 'object' && !Array.isArray(body) ? String((body as { msg?: unknown }).msg ?? '') : '';
  const denied = /api access denied for ip\s+([0-9a-f:.]+)/i.exec(msg);
  if (denied) {
    return new MailcowError('ip_not_allowed', 'Mailcow refused the API request from this server\'s IP address.', ['api_access_denied'], status, denied[1]);
  }
  if (/authentication failed/i.test(msg) || status === 401) {
    return new MailcowError('auth_failed', 'Mailcow rejected the API key.', ['authentication_failed'], status);
  }
  if (/read\/write access denied/i.test(msg) || status === 403) {
    return new MailcowError('read_only_key', 'The Mailcow API key is read-only.', ['read_only'], status);
  }
  return null;
}

export class MailcowClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: MailcowClientOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? env.MAILCOW_API_URL).replace(/\/+$/, '');
    this.apiKey = opts.apiKey ?? env.MAILCOW_API_KEY;
    this.timeoutMs = opts.timeoutMs ?? env.MAILCOW_TIMEOUT_MS;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  get configured(): boolean {
    return Boolean(this.apiKey && this.baseUrl);
  }

  /** GET a read route. Retries once on network failure/5xx (reads are idempotent). */
  async get<T>(path: string): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return (await this.request('GET', path)) as T;
      } catch (err) {
        lastErr = err;
        const retryable = err instanceof MailcowError && (err.kind === 'network' || err.kind === 'timeout' || (err.kind === 'http_error' && (err.httpStatus ?? 0) >= 500));
        if (!retryable) throw err;
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
    throw lastErr;
  }

  /**
   * POST a write route and require Mailcow to confirm success.
   * Writes are never retried automatically: a timed-out write may still have
   * been applied, so callers reconcile by reading state instead.
   */
  async write(path: string, body: unknown, opts: { timeoutMs?: number } = {}): Promise<{ codes: string[]; messages: MailcowMessage[] }> {
    const raw = await this.request('POST', path, body, opts.timeoutMs);
    const result = interpretWriteResult(raw);
    if (!result.ok) {
      throw new MailcowError('rejected', `Mailcow rejected ${path}: ${result.codes.join(', ') || 'no message'}`, result.codes, 200);
    }
    return { codes: result.codes, messages: result.messages };
  }

  private async request(method: 'GET' | 'POST', path: string, body?: unknown, timeoutMs?: number): Promise<unknown> {
    if (!this.configured) {
      throw new MailcowError('not_configured', 'Mailcow API is not configured (MAILCOW_API_KEY missing).');
    }
    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs ?? this.timeoutMs);
    const started = Date.now();
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: {
          'X-API-Key': this.apiKey,
          Accept: 'application/json',
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        },
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        signal: controller.signal,
        redirect: 'error',
      });
    } catch (err) {
      const aborted = (err as { name?: string }).name === 'AbortError';
      logger.warn({ path, method, ms: Date.now() - started, kind: aborted ? 'timeout' : 'network' }, 'Mailcow request failed');
      throw new MailcowError(aborted ? 'timeout' : 'network', aborted ? 'Mailcow did not respond in time.' : 'Could not reach Mailcow.');
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text().catch(() => '');
    let parsed: unknown = undefined;
    if (text) {
      try { parsed = JSON.parse(text); } catch { parsed = undefined; }
    }

    const authFailure = classifyAuthFailure(res.status, parsed);
    if (authFailure && (res.status === 401 || res.status === 403 || authFailure.kind === 'ip_not_allowed')) {
      logger.error({ path, status: res.status, kind: authFailure.kind, observedIp: authFailure.observedIp }, 'Mailcow API access refused');
      throw authFailure;
    }
    if (!res.ok) {
      logger.error({ path, method, status: res.status }, 'Mailcow HTTP error');
      throw new MailcowError('http_error', `Mailcow answered HTTP ${res.status}.`, [], res.status);
    }
    if (text && parsed === undefined) {
      throw new MailcowError('invalid_response', 'Mailcow returned a non-JSON response.', [], res.status);
    }
    // An empty 200 is what Mailcow returns to unauthenticated callers on some
    // read routes; never treat it as "no data".
    if (!text) {
      throw new MailcowError('invalid_response', 'Mailcow returned an empty response (check the API key and its allowed IPs).', ['empty_response'], res.status);
    }
    // Some read routes report errors in-band with HTTP 200.
    if (method === 'GET' && parsed && typeof parsed === 'object' && !Array.isArray(parsed) && (parsed as { type?: string }).type === 'error') {
      const inband = classifyAuthFailure(401, parsed);
      throw inband ?? new MailcowError('rejected', `Mailcow error on ${path}`, [messageKey((parsed as { msg?: unknown }).msg)], res.status);
    }
    logger.debug({ path, method, ms: Date.now() - started }, 'Mailcow request ok');
    return parsed;
  }
}

let shared: MailcowClient | null = null;
export function getMailcowClient(): MailcowClient {
  if (!shared) shared = new MailcowClient();
  return shared;
}
export function setMailcowClient(client: MailcowClient | null): void {
  shared = client;
}
