import { Resolver } from 'dns/promises';
import { env } from '../../config/env';

/**
 * Expected DNS for a customer domain hosted on our Mailcow server, and a
 * verifier that checks what the public DNS actually serves.
 *
 * The evaluation functions are pure so they can be unit-tested without
 * network access; `publicDnsResolver` performs the real lookups.
 */

export type RecordKey = 'ownership' | 'mx' | 'spf' | 'dkim' | 'dmarc' | 'autodiscover' | 'autoconfig';
export type CheckStatus = 'verified' | 'missing' | 'error' | 'pending';

export interface ExpectedRecord {
  key: RecordKey;
  type: 'MX' | 'TXT' | 'CNAME';
  /** Relative host as customers enter it at their registrar ('@' = apex). */
  host: string;
  value: string;
  priority?: number;
  required: boolean;
  purpose: string;
  explanation: string;
}

export interface RecordCheck {
  key: RecordKey;
  status: CheckStatus;
  observed?: string;
  problem?: string;
}

export interface DnsResolver {
  txt(name: string): Promise<string[]>;
  mx(name: string): Promise<{ exchange: string; priority: number }[]>;
  cname(name: string): Promise<string[]>;
}

export const OWNERSHIP_HOST = '_aora-verification';

export function ownershipValue(token: string): string {
  return `aora-verification=${token}`;
}

const stripDot = (s: string): string => s.trim().replace(/\.$/, '').toLowerCase();
const fqdn = (host: string, domain: string): string => (host === '@' ? domain : `${host}.${domain}`);

export function recommendedSpf(): string {
  return `v=spf1 mx a:${env.MAILCOW_HOST} ~all`;
}

export function ownershipRecord(token: string): ExpectedRecord {
  return {
    key: 'ownership', type: 'TXT', host: OWNERSHIP_HOST, value: ownershipValue(token), required: true,
    purpose: 'Domain ownership',
    explanation: 'Proves you control this domain. We do not set up email for a domain until this record is found. You can remove it after your domain is active.',
  };
}

/** The records required for mail delivery once the domain exists on the mail server. */
export function mailRecords(domain: string, dkim: { host: string; value: string } | null): ExpectedRecord[] {
  const host = env.MAILCOW_HOST;
  const records: ExpectedRecord[] = [
    {
      key: 'mx', type: 'MX', host: '@', value: host, priority: 10, required: true,
      purpose: 'Receives email',
      explanation: `Tells other mail servers to deliver email for ${domain} to Aora. Remove any other MX records (for example from a previous email provider), or some messages will go there instead.`,
    },
    {
      key: 'spf', type: 'TXT', host: '@', value: recommendedSpf(), required: true,
      purpose: 'SPF — authorises sending',
      explanation: 'Lets receiving servers confirm Aora is allowed to send email for your domain. A domain may have only one SPF (v=spf1) record; if you already have one, add "mx a:' + host + '" to it instead of creating a second.',
    },
  ];
  if (dkim) {
    records.push({
      key: 'dkim', type: 'TXT', host: dkim.host, value: dkim.value, required: true,
      purpose: 'DKIM — signs your email',
      explanation: 'Adds a cryptographic signature so recipients can verify messages really came from your domain and were not altered.',
    });
  }
  records.push(
    {
      key: 'dmarc', type: 'TXT', host: '_dmarc', value: `v=DMARC1; p=quarantine; adkim=r; aspf=r`, required: false,
      purpose: 'DMARC — recommended',
      explanation: 'Tells receiving servers what to do with messages that fail SPF and DKIM checks. Strongly recommended for deliverability. If you already have a DMARC record, keep it.',
    },
    {
      key: 'autodiscover', type: 'CNAME', host: 'autodiscover', value: host, required: false,
      purpose: 'Automatic setup (Outlook)',
      explanation: 'Lets Outlook and phones configure your mailbox automatically. Optional.',
    },
    {
      key: 'autoconfig', type: 'CNAME', host: 'autoconfig', value: host, required: false,
      purpose: 'Automatic setup (Thunderbird)',
      explanation: 'Lets Thunderbird and other clients configure your mailbox automatically. Optional.',
    },
  );
  return records;
}

// ── Pure evaluators ─────────────────────────────────────────────

export function evaluateOwnership(txts: string[], token: string): RecordCheck {
  const expected = ownershipValue(token);
  const found = txts.some((t) => t.trim() === expected);
  return { key: 'ownership', status: found ? 'verified' : txts.length ? 'error' : 'missing', observed: txts.join(' | ') || undefined, problem: found ? undefined : txts.length ? 'A verification record exists but does not match your token.' : undefined };
}

export function evaluateMx(mx: { exchange: string; priority: number }[], mailHost: string): RecordCheck {
  const observed = mx.map((m) => `${m.priority} ${stripDot(m.exchange)}`).join(', ');
  if (!mx.length) return { key: 'mx', status: 'missing' };
  const ours = mx.filter((m) => stripDot(m.exchange) === stripDot(mailHost));
  if (!ours.length) return { key: 'mx', status: 'error', observed, problem: `MX points elsewhere; it must point to ${mailHost}.` };
  if (ours.length !== mx.length) {
    return { key: 'mx', status: 'error', observed, problem: 'Other MX records are still present. Remove them so all email is delivered to Aora.' };
  }
  return { key: 'mx', status: 'verified', observed };
}

export function evaluateSpf(apexTxts: string[], opts: { mailHost: string; mailIp: string; mxVerified: boolean; platformDomains: string[] }): RecordCheck {
  const spf = apexTxts.map((t) => t.trim()).filter((t) => /^v=spf1(\s|$)/i.test(t));
  if (!spf.length) return { key: 'spf', status: 'missing' };
  if (spf.length > 1) return { key: 'spf', status: 'error', observed: spf.join(' | '), problem: 'More than one SPF record found. Merge them into a single v=spf1 record.' };
  const record = spf[0];
  const terms = record.toLowerCase().split(/\s+/).slice(1);
  if (terms.some((t) => t === '+all' || t === 'all')) {
    return { key: 'spf', status: 'error', observed: record, problem: 'This SPF record allows anyone to send as your domain ("+all"). Use "~all" or "-all".' };
  }
  const host = opts.mailHost.toLowerCase();
  const authorises = terms.some((t) => {
    const m = t.replace(/^[+~?]/, '');
    return (m === 'mx' && opts.mxVerified)
      || m === `a:${host}`
      || m === `ip4:${opts.mailIp}` || m === `ip4:${opts.mailIp}/32`
      || opts.platformDomains.some((d) => m === `include:${d}`);
  });
  return authorises
    ? { key: 'spf', status: 'verified', observed: record }
    : { key: 'spf', status: 'error', observed: record, problem: `Your SPF record does not authorise Aora. Add "a:${opts.mailHost}" to it.` };
}

function dkimKey(txt: string): string {
  const joined = txt.replace(/"\s*"/g, '').replace(/^"|"$/g, '').replace(/\s+/g, '');
  const p = /(?:^|;)p=([^;]*)/i.exec(joined);
  return p ? p[1] : '';
}

export function evaluateDkim(txts: string[], expectedValue: string): RecordCheck {
  if (!txts.length) return { key: 'dkim', status: 'missing' };
  const want = dkimKey(expectedValue);
  const match = want && txts.some((t) => dkimKey(t) === want);
  return match
    ? { key: 'dkim', status: 'verified' }
    : { key: 'dkim', status: 'error', observed: txts.map((t) => `${t.slice(0, 60)}…`).join(' | '), problem: 'The DKIM record does not match your key. Copy the full value again; some DNS panels truncate long records.' };
}

export function evaluateDmarc(txts: string[]): RecordCheck {
  const dmarc = txts.filter((t) => /^v=DMARC1/i.test(t.trim()));
  if (!dmarc.length) return { key: 'dmarc', status: 'missing' };
  if (dmarc.length > 1) return { key: 'dmarc', status: 'error', observed: dmarc.join(' | '), problem: 'More than one DMARC record found; receivers ignore all of them.' };
  return { key: 'dmarc', status: 'verified', observed: dmarc[0] };
}

export function evaluateCname(key: RecordKey, cnames: string[], target: string): RecordCheck {
  if (!cnames.length) return { key, status: 'missing' };
  return cnames.some((c) => stripDot(c) === stripDot(target))
    ? { key, status: 'verified', observed: cnames.join(', ') }
    : { key, status: 'error', observed: cnames.join(', '), problem: `Should point to ${target}.` };
}

// ── Live lookups ────────────────────────────────────────────────

function isNotFound(err: unknown): boolean {
  const code = (err as { code?: string }).code;
  return code === 'ENOTFOUND' || code === 'ENODATA' || code === 'NXDOMAIN';
}

/**
 * Queries public recursive resolvers directly (not the host's cache) so a
 * customer who just fixed a record is not shown a stale answer from us.
 * Returns [] for "no such record"; throws for timeouts so callers report
 * "pending" rather than "missing".
 */
export function createPublicResolver(servers = ['1.1.1.1', '8.8.8.8', '9.9.9.9']): DnsResolver {
  const resolver = new Resolver({ timeout: 4000, tries: 2 });
  resolver.setServers(servers);
  const safe = async <T>(fn: () => Promise<T[]>): Promise<T[]> => {
    try { return await fn(); } catch (err) { if (isNotFound(err)) return []; throw err; }
  };
  return {
    txt: async (name) => (await safe(() => resolver.resolveTxt(name))).map((chunks) => chunks.join('')),
    mx: async (name) => safe(() => resolver.resolveMx(name)),
    cname: async (name) => safe(() => resolver.resolveCname(name)),
  };
}

export async function checkOwnership(domain: string, token: string, resolver: DnsResolver): Promise<RecordCheck> {
  try {
    return evaluateOwnership(await resolver.txt(fqdn(OWNERSHIP_HOST, domain)), token);
  } catch {
    return { key: 'ownership', status: 'pending', problem: 'DNS lookup timed out. Try again in a minute.' };
  }
}

export async function checkMailRecords(domain: string, expected: ExpectedRecord[], resolver: DnsResolver): Promise<RecordCheck[]> {
  const out: RecordCheck[] = [];
  const guard = async (key: RecordKey, fn: () => Promise<RecordCheck>): Promise<RecordCheck> => {
    try { return await fn(); } catch { return { key, status: 'pending', problem: 'DNS lookup timed out. Try again in a minute.' }; }
  };
  const mx = await guard('mx', async () => evaluateMx(await resolver.mx(domain), env.MAILCOW_HOST));
  out.push(mx);
  const platformDomains = env.RESERVED_DOMAINS;
  for (const rec of expected) {
    if (rec.key === 'mx') continue;
    if (rec.key === 'spf') {
      out.push(await guard('spf', async () => evaluateSpf(await resolver.txt(domain), { mailHost: env.MAILCOW_HOST, mailIp: env.MAIL_SERVER_IPV4, mxVerified: mx.status === 'verified', platformDomains })));
    } else if (rec.key === 'dkim') {
      out.push(await guard('dkim', async () => evaluateDkim(await resolver.txt(fqdn(rec.host, domain)), rec.value)));
    } else if (rec.key === 'dmarc') {
      out.push(await guard('dmarc', async () => evaluateDmarc(await resolver.txt(fqdn('_dmarc', domain)))));
    } else if (rec.key === 'autodiscover' || rec.key === 'autoconfig') {
      out.push(await guard(rec.key, async () => evaluateCname(rec.key, await resolver.cname(fqdn(rec.host, domain)), rec.value)));
    }
  }
  return out;
}
