import { env } from '../../config/env';
import { logger } from '../../common/logging/logger';
import { MailcowClient, MailcowError, getMailcowClient } from '../../providers/email/mailcow/mailcow.client';

/**
 * Discovers the public IPv4 this backend uses for outbound connections and
 * checks whether Mailcow accepts our API key from where we actually connect.
 *
 * URLs are constants (no user input reaches fetch), requests time out
 * quickly, and nothing secret is returned.
 */

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

const SOURCES = [
  { name: 'ipify', url: 'https://api.ipify.org?format=json', parse: (body: string) => (JSON.parse(body) as { ip?: string }).ip ?? '' },
  { name: 'icanhazip', url: 'https://ipv4.icanhazip.com', parse: (body: string) => body.trim() },
] as const;

export type IpType = 'static' | 'dynamic' | 'unknown';
export type MailcowAccess = 'authorized' | 'ip_not_allowed' | 'auth_failed' | 'read_only_key' | 'unreachable' | 'not_configured' | 'error';

export interface OutboundIpReport {
  success: boolean;
  outbound_ip: string | null;
  environment: string;
  platform: string;
  verified_at: string;
  sources: { name: string; ip: string | null; error?: string }[];
  sources_agree: boolean;
  ip_type: IpType;
  ip_type_reason: string;
  mailcow_api: {
    status: MailcowAccess;
    /** The source address Mailcow reported when it refused us, if any. */
    observed_ip?: string;
    version?: string | null;
    detail: string;
  };
  whitelist_recommendation: string;
}

async function fetchWithTimeout(url: string, timeoutMs: number, fetchImpl: typeof fetch): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: controller.signal, redirect: 'error', headers: { Accept: 'application/json, text/plain' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.text()).slice(0, 256);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Static/dynamic cannot be inferred from repeated identical answers. It is
 * decided from how the platform assigns egress addresses.
 */
export function classifyIp(ip: string | null, platform: string, staticEgressIp: string): { type: IpType; reason: string } {
  if (!ip) return { type: 'unknown', reason: 'The outbound IP could not be determined.' };
  if (platform === 'vercel') {
    return { type: 'dynamic', reason: 'Vercel Functions egress from a shared, changing pool of AWS addresses. A static egress IP on Vercel requires the paid Secure Compute add-on. Do not whitelist this address in Mailcow.' };
  }
  if (platform === 'ovh-vps') {
    if (!staticEgressIp) {
      return { type: 'unknown', reason: 'Running on the OVHcloud VPS, but STATIC_EGRESS_IP is not set, so the detected address cannot be confirmed as the VPS\'s assigned IPv4.' };
    }
    return ip === staticEgressIp
      ? { type: 'static', reason: 'Matches STATIC_EGRESS_IP, the IPv4 OVHcloud assigns to this VPS. It stays fixed for the life of the VPS (it changes only if the VPS is deleted or the IP is moved).' }
      : { type: 'unknown', reason: `Detected ${ip}, but STATIC_EGRESS_IP is ${staticEgressIp}. Traffic may be leaving through a different interface, NAT or proxy — investigate before whitelisting.` };
  }
  return { type: 'unknown', reason: 'The hosting platform is not one whose egress model is known (set DEPLOYMENT_PLATFORM). Check the provider\'s networking documentation.' };
}

export async function checkMailcowAccess(client: MailcowClient = getMailcowClient()): Promise<OutboundIpReport['mailcow_api']> {
  if (!client.configured) return { status: 'not_configured', detail: 'MAILCOW_API_KEY is not set on this server.' };
  try {
    const v = await client.get<{ version?: string | null }>('/get/status/version');
    return { status: 'authorized', version: v?.version ?? null, detail: 'Mailcow accepted the API key from this server.' };
  } catch (err) {
    if (err instanceof MailcowError) {
      if (err.kind === 'ip_not_allowed') return { status: 'ip_not_allowed', observed_ip: err.observedIp, detail: `Mailcow saw this server connect from ${err.observedIp ?? 'an unlisted address'}, which is not in the key's allowed IPs.` };
      if (err.kind === 'auth_failed') return { status: 'auth_failed', detail: 'Mailcow does not recognise the API key (wrong, inactive or deleted).' };
      if (err.kind === 'read_only_key') return { status: 'read_only_key', detail: 'The API key is read-only; provisioning needs a read-write key.' };
      if (err.kind === 'network' || err.kind === 'timeout') return { status: 'unreachable', detail: 'Mailcow could not be reached from this server.' };
      if (err.has('empty_response')) return { status: 'auth_failed', detail: 'Mailcow returned an empty answer, which it does for unauthenticated requests.' };
    }
    return { status: 'error', detail: 'Unexpected answer from Mailcow.' };
  }
}

export async function detectOutboundIp(opts: { fetchImpl?: typeof fetch; mailcowClient?: MailcowClient; timeoutMs?: number } = {}): Promise<OutboundIpReport> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 5000;

  const sources = await Promise.all(SOURCES.map(async (s) => {
    try {
      const ip = s.parse(await fetchWithTimeout(s.url, timeoutMs, fetchImpl));
      return IPV4.test(ip) ? { name: s.name, ip } : { name: s.name, ip: null, error: 'invalid response' };
    } catch (err) {
      return { name: s.name, ip: null, error: (err as { name?: string }).name === 'AbortError' ? 'timeout' : 'unreachable' };
    }
  }));
  const ips = sources.map((s) => s.ip).filter((ip): ip is string => Boolean(ip));
  const agree = ips.length > 0 && ips.every((ip) => ip === ips[0]);
  const outbound = agree ? ips[0] : null;
  const { type, reason } = classifyIp(outbound, env.DEPLOYMENT_PLATFORM, env.STATIC_EGRESS_IP);
  const mailcow = await checkMailcowAccess(opts.mailcowClient);

  let recommendation: string;
  if (mailcow.status === 'authorized') {
    recommendation = 'No change needed: Mailcow already accepts this server.';
  } else if (mailcow.status === 'ip_not_allowed' && mailcow.observed_ip) {
    recommendation = type === 'dynamic'
      ? `Do not whitelist ${mailcow.observed_ip}: it belongs to a dynamic pool. Run the backend on the OVHcloud VPS instead.`
      : `Add ${mailcow.observed_ip} to the API key's "Allow API access from these IPs" list in Mailcow (that is the address Mailcow sees, which can differ from the public egress IP when the backend runs on the same host).`;
  } else if (type === 'static' && outbound) {
    recommendation = `Whitelist ${outbound} in Mailcow, then re-run this check to confirm.`;
  } else {
    recommendation = 'Do not whitelist anything until the IP is confirmed static and this check reports the address Mailcow sees.';
  }

  const report: OutboundIpReport = {
    success: Boolean(outbound),
    outbound_ip: outbound,
    environment: env.NODE_ENV,
    platform: env.DEPLOYMENT_PLATFORM,
    verified_at: new Date().toISOString(),
    sources,
    sources_agree: agree,
    ip_type: type,
    ip_type_reason: reason,
    mailcow_api: mailcow,
    whitelist_recommendation: recommendation,
  };
  logger.info({ outbound_ip: outbound, ip_type: type, mailcow: mailcow.status, observed: mailcow.observed_ip }, 'Outbound IP diagnostic');
  return report;
}
