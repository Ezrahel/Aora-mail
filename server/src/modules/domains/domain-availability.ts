import { promises as dnsPromises } from 'dns';
import { prisma } from '../../lib/prisma';
import { env } from '../../config/env';
import { logger } from '../../common/logging/logger';
import { isReservedDomain, isValidDomain, normaliseDomain } from './domains.service';
import { IANA_TLDS_SNAPSHOT } from './iana-tlds';

/**
 * Live domain checks for the sign-up and "add domain" forms:
 *
 *  - Extension: is it a real top-level domain (IANA root zone list), and is it
 *    open to the public (.gov, .edu.ng, … are not)? If not, suggest close or
 *    popular extensions that are.
 *  - Registration: is the name already registered? A domain with nameservers
 *    in public DNS certainly is (fast). One without is confirmed with the
 *    registry over RDAP (the standard successor to WHOIS) where the extension
 *    offers it, since a registered domain can exist without nameservers.
 *  - Aora: is it already connected to an Aora account?
 *
 * Every external answer is cached, and any lookup failure yields "unknown"
 * rather than blocking a customer.
 */

export type AvailabilityStatus =
  | 'available' // not registered: can be bought at a registrar
  | 'registered' // registered by someone (perhaps the customer)
  | 'connected' // already connected to an Aora account
  | 'invalid' // not a well-formed domain name
  | 'invalid_extension' // no such top-level domain
  | 'restricted_extension' // real extension, not open to public registration
  | 'reserved' // the platform's own domains
  | 'unknown'; // registry and DNS did not give a usable answer

export interface DomainSuggestion {
  domain: string;
  status: 'available' | 'registered' | 'unknown';
}

export interface DomainCheckResult {
  domain: string;
  registrableDomain: string;
  extension: string;
  status: AvailabilityStatus;
  /** True when the name can be added to Aora as a mail domain. */
  canConnect: boolean;
  message: string;
  /** How registration was determined. */
  source?: 'rdap' | 'dns';
  suggestions: DomainSuggestion[];
}

// ── Extensions ───────────────────────────────────────────────────

/** Extensions customers here reach for first; also the fallback suggestions. */
export const POPULAR_EXTENSIONS = ['com', 'ng', 'com.ng', 'net', 'org', 'co', 'io', 'africa', 'biz', 'org.ng'];

/** Well-known extensions a typo is most likely aiming for (.con → .com, .nh → .ng). */
const COMMON_EXTENSIONS = [
  ...POPULAR_EXTENSIONS,
  'info', 'me', 'app', 'dev', 'shop', 'store', 'online', 'tech', 'xyz', 'site', 'pro', 'ltd', 'agency', 'company',
  'business', 'name', 'mobi', 'ai', 'tv', 'cc', 'us', 'uk', 'ca', 'de', 'fr', 'eu', 'in', 'za', 'gh', 'ke',
  'net.ng', 'name.ng', 'co.uk', 'org.uk', 'co.za', 'com.gh', 'co.ke',
];

/** Second-level extensions sold like top-level ones (company.com.ng). */
const SECOND_LEVEL = new Set([
  'com.ng', 'org.ng', 'net.ng', 'name.ng', 'mobi.ng', 'i.ng', 'gov.ng', 'edu.ng', 'mil.ng', 'sch.ng',
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'ac.uk', 'gov.uk', 'nhs.uk', 'police.uk',
  'com.gh', 'org.gh', 'edu.gh', 'gov.gh',
  'co.za', 'org.za', 'net.za', 'web.za', 'ac.za', 'gov.za',
  'co.ke', 'or.ke', 'ne.ke', 'ac.ke', 'go.ke',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'co.in', 'net.in', 'org.in', 'gov.in', 'com.br', 'co.jp', 'co.nz', 'com.sg', 'com.my', 'com.eg',
]);

/** Real extensions reserved for governments, militaries, schools and treaty bodies. */
const RESTRICTED = new Set([
  'gov', 'mil', 'edu', 'int', 'arpa',
  'gov.ng', 'edu.ng', 'mil.ng', 'sch.ng',
  'ac.uk', 'gov.uk', 'nhs.uk', 'police.uk',
  'edu.gh', 'gov.gh', 'ac.za', 'gov.za', 'ac.ke', 'go.ke', 'edu.au', 'gov.au', 'gov.in',
]);

/** Never valid on the public internet (RFC 2606 / 6761 / 6762). */
const SPECIAL_USE = new Set(['example', 'test', 'invalid', 'localhost', 'local', 'internal', 'onion', 'lan', 'home', 'corp']);

const IANA_TLDS_URL = 'https://data.iana.org/TLD/tlds-alpha-by-domain.txt';
const RDAP_BOOTSTRAP_URL = 'https://data.iana.org/rdap/dns.json';
const DAY_MS = 24 * 60 * 60 * 1000;
const RDAP_TIMEOUT_MS = 6000;
const DOWNLOAD_TIMEOUT_MS = 8000;
/** Suggestions are a convenience: whatever has not answered by then is "unknown". */
const SUGGESTION_BUDGET_MS = 2500;

type TldSource = () => Promise<Set<string> | null>;
type RdapSource = () => Promise<Map<string, string> | null>;
type Lookup = { status: 'available' | 'registered' | 'unknown'; source?: 'rdap' | 'dns' };
/** `thorough` confirms an apparently free name with the registry; otherwise DNS alone. */
type RegistrationLookup = (domain: string, thorough: boolean) => Promise<Lookup>;

async function fetchText(url: string): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`${url} answered ${res.status}`);
      return await res.text();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

const defaultTldSource: TldSource = async () => {
  const text = await fetchText(IANA_TLDS_URL);
  const tlds = text.split('\n').map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#'));
  return tlds.length > 500 ? new Set(tlds) : null; // a truncated download is not trusted
};

const defaultRdapSource: RdapSource = async () => {
  const body = JSON.parse(await fetchText(RDAP_BOOTSTRAP_URL)) as { services?: [string[], string[]][] };
  const map = new Map<string, string>();
  for (const [tlds, urls] of body.services ?? []) {
    const url = urls.find((u) => u.startsWith('https://')) ?? urls[0];
    if (url) for (const tld of tlds) map.set(tld.toLowerCase(), url.endsWith('/') ? url : `${url}/`);
  }
  return map.size ? map : null;
};

const SNAPSHOT = new Set(IANA_TLDS_SNAPSHOT);

// Tests never reach the network: no list means every well-formed TLD passes.
let tldSource: TldSource = env.isTest ? async () => null : defaultTldSource;
let tldFallback: Set<string> | null = env.isTest ? null : SNAPSHOT;
let rdapSource: RdapSource = env.isTest ? async () => null : defaultRdapSource;
let tldCache: { at: number; value: Set<string> | null } | null = null;
let rdapCache: { at: number; value: Map<string, string> | null } | null = null;

async function cached<T>(entry: { at: number; value: T | null } | null, load: () => Promise<T | null>, label: string): Promise<{ at: number; value: T | null }> {
  // Retry a failed download after a minute; refresh a good one daily.
  const ttl = entry?.value ? DAY_MS : 60 * 1000;
  if (entry && Date.now() - entry.at < ttl) return entry;
  try {
    const value = await load();
    return { at: Date.now(), value: value ?? entry?.value ?? null };
  } catch (err) {
    logger.warn({ err: (err as Error).message }, `Could not load ${label}; keeping previous copy`);
    return { at: Date.now(), value: entry?.value ?? null };
  }
}

async function knownTlds(): Promise<Set<string> | null> {
  tldCache = await cached(tldCache, tldSource, 'IANA TLD list');
  return tldCache.value ?? tldFallback;
}

async function rdapServers(): Promise<Map<string, string> | null> {
  rdapCache = await cached(rdapCache, rdapSource, 'RDAP bootstrap');
  return rdapCache.value;
}

/** Splits a hostname into its registrable name and extension: shop.acme.com.ng → acme.com.ng / com.ng. */
export function splitDomain(ascii: string): { registrable: string; extension: string; label: string } {
  const labels = ascii.split('.');
  const lastTwo = labels.slice(-2).join('.');
  const extension = labels.length >= 3 && SECOND_LEVEL.has(lastTwo) ? lastTwo : labels[labels.length - 1];
  const extLabels = extension.split('.').length;
  const label = labels[labels.length - extLabels - 1] ?? '';
  return { registrable: [label, extension].filter(Boolean).join('.'), extension, label };
}

export type ExtensionVerdict = 'ok' | 'invalid' | 'restricted' | 'unknown';

/** Is this extension real and open to the public? 'unknown' when the IANA list is unreachable. */
export async function checkExtension(extension: string): Promise<ExtensionVerdict> {
  const tld = extension.split('.').pop() ?? '';
  if (SPECIAL_USE.has(tld)) return 'invalid';
  if (RESTRICTED.has(extension)) return 'restricted';
  const tlds = await knownTlds();
  if (!tlds) return 'unknown';
  return tlds.has(tld) ? 'ok' : 'invalid';
}

// ── Registration lookups ─────────────────────────────────────────

const resultCache = new Map<string, { at: number; value: Lookup }>();
const RESULT_TTL_MS = 10 * 60 * 1000;
const UNKNOWN_TTL_MS = 60 * 1000;
const RESULT_CACHE_MAX = 5000;

async function rdapLookup(domain: string, base: string): Promise<Lookup['status']> {
  const res = await fetch(`${base}domain/${encodeURIComponent(domain)}`, {
    headers: { Accept: 'application/rdap+json, application/json' },
    redirect: 'follow',
    signal: AbortSignal.timeout(RDAP_TIMEOUT_MS),
  });
  if (res.status === 200) return 'registered';
  if (res.status === 404) return 'available';
  return 'unknown'; // 429 rate limits, 5xx, 403 policy refusals
}

async function dnsLookup(domain: string): Promise<Lookup['status']> {
  const resolver = new dnsPromises.Resolver({ timeout: 2000, tries: 2 });
  try {
    const ns = await resolver.resolveNs(domain);
    return ns.length ? 'registered' : 'unknown';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // NXDOMAIN: nothing is delegated, which nearly always means unregistered.
    if (code === 'ENOTFOUND') return 'available';
    // The name exists in DNS but has no NS set of its own (rare for a registered apex).
    if (code === 'ENODATA') return 'registered';
    return 'unknown';
  }
}

const defaultRegistrationLookup: RegistrationLookup = async (domain, thorough) => {
  const viaDns = await dnsLookup(domain);
  if (viaDns === 'registered' || !thorough) return { status: viaDns, source: viaDns === 'unknown' ? undefined : 'dns' };
  // Not delegated (or DNS failed): ask the registry, which also knows names held without nameservers.
  const base = (await rdapServers())?.get(splitDomain(domain).extension.split('.').pop()!);
  if (base) {
    try {
      const status = await rdapLookup(domain, base);
      if (status !== 'unknown') return { status, source: 'rdap' };
    } catch (err) {
      logger.debug({ err: (err as Error).message, domain }, 'RDAP lookup failed; using the DNS answer');
    }
  }
  return { status: viaDns, source: viaDns === 'unknown' ? undefined : 'dns' };
};

let registrationLookup: RegistrationLookup = env.isTest ? async () => ({ status: 'unknown' }) : defaultRegistrationLookup;

async function lookupRegistration(domain: string, thorough = true): Promise<Lookup> {
  const fresh = (key: string): Lookup | null => {
    const hit = resultCache.get(key);
    return hit && Date.now() - hit.at < (hit.value.status === 'unknown' ? UNKNOWN_TTL_MS : RESULT_TTL_MS) ? hit.value : null;
  };
  // A thorough answer also serves quick lookups, never the other way round.
  const hit = fresh(`full:${domain}`) ?? (thorough ? null : fresh(`quick:${domain}`));
  if (hit) return hit;
  let value: Lookup;
  try {
    value = await registrationLookup(domain, thorough);
  } catch {
    value = { status: 'unknown' };
  }
  if (resultCache.size >= RESULT_CACHE_MAX) resultCache.delete(resultCache.keys().next().value as string);
  resultCache.set(`${thorough ? 'full' : 'quick'}:${domain}`, { at: Date.now(), value });
  return value;
}

// ── Suggestions ──────────────────────────────────────────────────

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/** Likely intended extensions (.con → .com), matched only against well-known ones. */
async function typoCorrections(extension: string): Promise<string[]> {
  const tlds = await knownTlds();
  const real = (e: string): boolean => !tlds || tlds.has(e.split('.').pop()!);
  const maxDistance = extension.length <= 3 ? 1 : 2;
  return COMMON_EXTENSIONS
    .filter((e) => e !== extension && !RESTRICTED.has(e) && real(e))
    .map((e) => ({ e, d: editDistance(e, extension), rank: COMMON_EXTENSIONS.indexOf(e) }))
    .filter(({ d }) => d > 0 && d <= maxDistance)
    .sort((x, y) => x.d - y.d || x.rank - y.rank)
    .map(({ e }) => e)
    .slice(0, 3);
}

/** Extensions to offer instead of `extension`: typo corrections first, then popular ones. */
export async function alternativeExtensions(extension: string, limit = 6, opts: { typos?: boolean } = {}): Promise<string[]> {
  const typos = opts.typos === false ? [] : await typoCorrections(extension);
  return [...new Set([...typos, ...POPULAR_EXTENSIONS.filter((e) => e !== extension)])].slice(0, limit);
}

/** Checks `label` on each extension. The first `keepFirst` keep their place (likely typo fixes); the rest list available names first. */
async function suggest(label: string, extensions: string[], keepFirst = 0): Promise<DomainSuggestion[]> {
  if (!label) return [];
  const checked = await Promise.all(extensions.map(async (ext): Promise<DomainSuggestion> => {
    const domain = `${label}.${ext}`;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<Lookup>((resolve) => { timer = setTimeout(() => resolve({ status: 'unknown' }), SUGGESTION_BUDGET_MS); });
    const { status } = await Promise.race([lookupRegistration(domain, false), timeout]);
    clearTimeout(timer);
    return { domain, status };
  }));
  // Available names first; a registered one is no use to someone who does not own it.
  const rank = { available: 0, unknown: 1, registered: 2 } as const;
  return [...checked.slice(0, keepFirst), ...checked.slice(keepFirst).sort((a, b) => rank[a.status] - rank[b.status])];
}

// ── Public entry point ───────────────────────────────────────────

const MESSAGES: Record<AvailabilityStatus, (d: string, ext: string) => string> = {
  available: (d) => `${d} is available — it isn't registered yet. Register it with a domain registrar first, then connect it here.`,
  registered: (d) => `${d} is already registered. If it's your domain, you can connect it. If not, try one of the alternatives.`,
  connected: (d) => `${d} is already connected to an Aora account.`,
  invalid: () => 'Enter a valid domain name, for example yourcompany.com.',
  invalid_extension: (_d, ext) => `.${ext} is not an available domain extension.`,
  restricted_extension: (_d, ext) => `.${ext} is not available — it's reserved for official institutions and can't be registered by the public.`,
  reserved: () => 'This domain cannot be used.',
  unknown: (d) => `We couldn't confirm whether ${d} is registered right now. You can still connect it if you own it.`,
};

function result(base: Omit<DomainCheckResult, 'message' | 'canConnect'>): DomainCheckResult {
  const canConnect = base.status === 'registered' || base.status === 'unknown';
  return { ...base, canConnect, message: MESSAGES[base.status](base.registrableDomain || base.domain, base.extension) };
}

export async function checkDomain(input: string): Promise<DomainCheckResult> {
  const domain = normaliseDomain(input.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/.*$/, ''));
  const { registrable, extension, label } = splitDomain(domain);
  const base = { domain, registrableDomain: registrable, extension, suggestions: [] as DomainSuggestion[] };

  const tld = domain.split('.').pop() ?? '';
  const wellFormed = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(domain) && domain.length <= 253;
  if (!wellFormed || !label) {
    // "acme" with no extension: suggest acme.com, acme.ng, …
    const bare = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain) ? domain : '';
    return result({ ...base, registrableDomain: domain, extension: '', status: 'invalid', suggestions: await suggest(bare, POPULAR_EXTENSIONS.slice(0, 6)) });
  }

  const verdict = await checkExtension(extension);
  if (verdict === 'invalid' || verdict === 'restricted' || SPECIAL_USE.has(tld)) {
    // A restricted extension is deliberate, not a typo: offer popular ones only.
    const restricted = verdict === 'restricted';
    const typos = restricted ? [] : await typoCorrections(extension);
    const alternatives = await alternativeExtensions(extension, 6, { typos: !restricted });
    return result({
      ...base,
      status: restricted ? 'restricted_extension' : 'invalid_extension',
      suggestions: await suggest(label, alternatives, typos.length),
    });
  }
  if (!isValidDomain(domain)) return result({ ...base, status: 'invalid' });
  if (isReservedDomain(domain)) return result({ ...base, status: 'reserved' });

  const onAora = await prisma.domain.findUnique({ where: { name: domain } });
  if (onAora?.ownershipVerifiedAt) return result({ ...base, status: 'connected' });

  const { status, source } = await lookupRegistration(registrable);
  const suggestions = status === 'registered' ? await suggest(label, POPULAR_EXTENSIONS.filter((e) => e !== extension).slice(0, 5)) : [];
  return result({ ...base, status, source, suggestions });
}

// ── Test seams ───────────────────────────────────────────────────

export function __setDomainCheckSources(sources: { tlds?: TldSource; rdap?: RdapSource; lookup?: RegistrationLookup }): void {
  if (sources.tlds) { tldSource = sources.tlds; tldCache = null; tldFallback = null; }
  if (sources.rdap) { rdapSource = sources.rdap; rdapCache = null; }
  if (sources.lookup) registrationLookup = sources.lookup;
  resultCache.clear();
}
