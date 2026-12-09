import { MailcowClient, MailcowError, interpretWriteResult } from '../../src/providers/email/mailcow/mailcow.client';

const KEY = 'TEST-KEY-abc123-should-never-leak';

function response(status: number, body: unknown): Response {
  const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status, headers: { 'Content-Type': 'application/json' } });
}

function clientWith(...answers: Array<Response | Error>): { client: MailcowClient; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = answers.shift();
    if (!next) throw new Error('no more answers');
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  return { client: new MailcowClient({ baseUrl: 'https://mail.example.test/api/v1', apiKey: KEY, timeoutMs: 200, fetchImpl }), calls };
}

describe('interpretWriteResult (Mailcow answers HTTP 200 even on failure)', () => {
  it('accepts a success message list', () => {
    const r = interpretWriteResult([{ type: 'success', msg: ['domain_added', 'example.org'] }, { type: 'success', msg: 'dkim_added' }]);
    expect(r.ok).toBe(true);
    expect(r.codes).toEqual(['domain_added', 'dkim_added']);
  });

  it('rejects a list containing a danger message even if others succeeded', () => {
    const r = interpretWriteResult([{ type: 'success', msg: 'rl_saved' }, { type: 'danger', msg: ['domain_exists', 'example.org'] }]);
    expect(r.ok).toBe(false);
    expect(r.codes).toContain('domain_exists');
  });

  it('rejects the generic error TaskResult', () => {
    expect(interpretWriteResult({ type: 'error', msg: 'Cannot add item' }).ok).toBe(false);
  });

  it('rejects empty and unrecognised bodies', () => {
    expect(interpretWriteResult(undefined).ok).toBe(false);
    expect(interpretWriteResult('').ok).toBe(false);
    expect(interpretWriteResult([]).ok).toBe(false);
    expect(interpretWriteResult({ foo: 1 }).ok).toBe(false);
  });

  it('does not treat warning-only answers as success', () => {
    expect(interpretWriteResult([{ type: 'warning', msg: 'tag_limit_exceeded' }]).ok).toBe(false);
  });
});

describe('MailcowClient', () => {
  it('authenticates with X-API-Key and uses POST+JSON for writes', async () => {
    const { client, calls } = clientWith(response(200, [{ type: 'success', msg: 'mailbox_added' }]));
    await client.write('/add/mailbox', { local_part: 'a' });
    expect(calls[0].url).toBe('https://mail.example.test/api/v1/add/mailbox');
    expect(calls[0].init.method).toBe('POST');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['X-API-Key']).toBe(KEY);
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('throws a rejected MailcowError with message codes when a 200 write failed', async () => {
    const { client } = clientWith(response(200, [{ type: 'danger', msg: ['password_complexity'] }]));
    const err = await client.write('/add/mailbox', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailcowError);
    expect((err as MailcowError).kind).toBe('rejected');
    expect((err as MailcowError).has('password_complexity')).toBe(true);
  });

  it('reports the IP Mailcow saw when the key is not allowed from this address', async () => {
    const { client } = clientWith(response(401, { type: 'error', msg: 'api access denied for ip 203.0.113.7' }));
    const err = (await client.get('/get/status/version').catch((e: unknown) => e)) as MailcowError;
    expect(err.kind).toBe('ip_not_allowed');
    expect(err.observedIp).toBe('203.0.113.7');
  });

  it('classifies a wrong key as auth_failed', async () => {
    const { client } = clientWith(response(401, { type: 'error', msg: 'authentication failed' }));
    const err = (await client.get('/get/domain/all').catch((e: unknown) => e)) as MailcowError;
    expect(err.kind).toBe('auth_failed');
  });

  it('never treats an empty 200 as "no data"', async () => {
    const { client } = clientWith(response(200, undefined));
    const err = (await client.get('/get/status/version').catch((e: unknown) => e)) as MailcowError;
    expect(err.kind).toBe('invalid_response');
    expect(err.has('empty_response')).toBe(true);
  });

  it('detects in-band errors on read routes', async () => {
    const { client } = clientWith(response(200, { type: 'error', msg: 'authentication failed' }));
    const err = (await client.get('/get/mailbox/all').catch((e: unknown) => e)) as MailcowError;
    expect(err.kind).toBe('auth_failed');
  });

  it('retries a read once on 5xx but never retries writes', async () => {
    const read = clientWith(response(502, 'bad gateway'), response(200, { version: '2026-11' }));
    await expect(read.client.get<{ version: string }>('/get/status/version')).resolves.toEqual({ version: '2026-11' });
    expect(read.calls).toHaveLength(2);

    const write = clientWith(response(502, 'bad gateway'), response(200, [{ type: 'success', msg: 'x' }]));
    await expect(write.client.write('/add/domain', {})).rejects.toBeInstanceOf(MailcowError);
    expect(write.calls).toHaveLength(1);
  });

  it('times out and reports a timeout', async () => {
    const fetchImpl = ((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    })) as unknown as typeof fetch;
    const client = new MailcowClient({ baseUrl: 'https://x.test/api/v1', apiKey: KEY, timeoutMs: 30, fetchImpl });
    const err = (await client.write('/add/domain', {}).catch((e: unknown) => e)) as MailcowError;
    expect(err.kind).toBe('timeout');
  });

  it('refuses to call Mailcow without a key', async () => {
    const client = new MailcowClient({ baseUrl: 'https://x.test/api/v1', apiKey: '' });
    const err = (await client.get('/get/domain/all').catch((e: unknown) => e)) as MailcowError;
    expect(err.kind).toBe('not_configured');
  });

  it('never includes the API key in error messages', async () => {
    const { client } = clientWith(response(500, 'boom'), response(500, 'boom'), response(401, { type: 'error', msg: 'authentication failed' }));
    const errs = [await client.get('/a').catch((e: unknown) => e), await client.get('/b').catch((e: unknown) => e)];
    for (const e of errs) expect(JSON.stringify({ m: (e as Error).message, ...(e as object) })).not.toContain(KEY);
  });
});
