import dotenv from 'dotenv';
dotenv.config();

const NODE_ENV = process.env.NODE_ENV ?? 'development';
const isProduction = NODE_ENV === 'production';

function requireEnv(name: string, devFallback?: string): string {
  const value = process.env[name];
  if (value) return value;
  // Development fallbacks are never acceptable in production: a forgotten
  // secret must stop the process instead of silently using a known value.
  if (!isProduction && devFallback !== undefined) return devFallback;
  throw new Error(`Missing required env var: ${name}`);
}

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) throw new Error(`Env var ${name} must be an integer`);
  return parsed;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw === 'true' || raw === '1';
}

function stripSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

const APP_URL = stripSlash(process.env.APP_URL ?? process.env.CLIENT_URL ?? 'http://localhost:3000');
const MAILCOW_HOST = process.env.MAILCOW_HOST ?? 'mail.joinaoramail.com';

export const env = {
  NODE_ENV,
  PORT: int('PORT', 4000),
  API_PREFIX: process.env.API_PREFIX ?? '/api',
  DATABASE_URL: requireEnv('DATABASE_URL', 'postgresql://root@127.0.0.1:26257/aora?sslmode=disable'),
  REDIS_URL: process.env.REDIS_URL ?? '',
  SESSION_SECRET: requireEnv('SESSION_SECRET', 'dev-only-session-secret-change-me-32chars'),
  JWT_SECRET: requireEnv('JWT_SECRET', 'dev-only-jwt-secret-change-me-32chars-min'),
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN ?? '7d',
  COOKIE_DOMAIN: process.env.COOKIE_DOMAIN || undefined,

  /** Public origin of the customer-facing site; used in every link we email. */
  APP_URL,
  /** Kept for backwards compatibility with existing deployments. */
  CLIENT_URL: APP_URL,
  // Explicit allow-list. Never reflect arbitrary origins.
  CORS_ORIGIN: process.env.CORS_ORIGIN ?? (isProduction ? `${APP_URL},https://www.joinaoramail.com` : 'http://localhost:3000,http://127.0.0.1:3000'),
  /**
   * Number of reverse proxies in front of Express (Mailcow nginx = 1, plus
   * Vercel's rewrite proxy = 2). Used for client IP in rate limits and audit logs.
   */
  TRUST_PROXY_HOPS: int('TRUST_PROXY_HOPS', 0),

  BACHS_API_KEY: process.env.BACHS_API_KEY ?? '',
  BACHS_WEBHOOK_SECRET: process.env.BACHS_WEBHOOK_SECRET ?? '',
  BACHS_API_URL: process.env.BACHS_API_URL ?? '',
  /**
   * Naira per US dollar, used only when a customer chooses to pay in NGN.
   * Prices are set in USD; leave empty to offer USD checkout only.
   */
  USD_NGN_RATE: Number(process.env.USD_NGN_RATE ?? '') || 0,
  /**
   * Public site Bachs sends customers back to after checkout. Bachs refuses
   * localhost, so local development sets this to a public URL (for example
   * the live site). Defaults to APP_URL.
   */
  PAYMENT_RETURN_URL: stripSlash(process.env.PAYMENT_RETURN_URL || APP_URL),

  // ── Mailcow (server-side only; never exposed to the browser) ──
  MAILCOW_API_URL: stripSlash(process.env.MAILCOW_API_URL ?? `https://${MAILCOW_HOST}/api/v1`),
  MAILCOW_API_KEY: process.env.MAILCOW_API_KEY ?? '',
  MAILCOW_HOST,
  MAILCOW_TIMEOUT_MS: int('MAILCOW_TIMEOUT_MS', 20_000),
  MAILCOW_DKIM_SELECTOR: process.env.MAILCOW_DKIM_SELECTOR ?? 'dkim',
  MAILCOW_DKIM_KEY_SIZE: int('MAILCOW_DKIM_KEY_SIZE', 2048),
  MAILCOW_DOMAIN_ALIAS_LIMIT: int('MAILCOW_DOMAIN_ALIAS_LIMIT', 100),
  /** SOGo only sees a new domain after a restart; webmail users get a short reconnect. */
  MAILCOW_RESTART_SOGO_ON_DOMAIN_ADD: bool('MAILCOW_RESTART_SOGO_ON_DOMAIN_ADD', true),
  /** Public IPv4 of the mail server, accepted as an SPF mechanism. */
  MAIL_SERVER_IPV4: process.env.MAIL_SERVER_IPV4 ?? '15.235.63.181',
  WEBMAIL_URL: stripSlash(process.env.WEBMAIL_URL ?? `https://${MAILCOW_HOST}/SOGo`),
  SMTP_HOST: process.env.SMTP_HOST ?? MAILCOW_HOST,
  SMTP_PORT: int('SMTP_PORT', 587),
  IMAP_HOST: process.env.IMAP_HOST ?? MAILCOW_HOST,
  IMAP_PORT: int('IMAP_PORT', 993),
  /** Domains customers may never claim (the platform's own domains). */
  RESERVED_DOMAINS: (process.env.RESERVED_DOMAINS ?? 'joinaoramail.com')
    .split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),

  // ── Transactional email (verification / password reset) ──
  // Sent through our own Mailcow with an authenticated submission account.
  /**
   * Address to open the SMTP connection to, if different from SMTP_HOST (the
   * TLS certificate is still verified against SMTP_HOST). On the VPS the
   * container maps SMTP_HOST to nginx for API calls, so this is the host's IP.
   */
  TRANSACTIONAL_SMTP_CONNECT_HOST: process.env.TRANSACTIONAL_SMTP_CONNECT_HOST ?? '',
  TRANSACTIONAL_SMTP_USER: process.env.TRANSACTIONAL_SMTP_USER ?? '',
  TRANSACTIONAL_SMTP_PASSWORD: process.env.TRANSACTIONAL_SMTP_PASSWORD ?? '',
  TRANSACTIONAL_FROM: process.env.TRANSACTIONAL_FROM ?? 'Aora Mail <no-reply@joinaoramail.com>',

  // ── Deployment / egress diagnostics ──
  /** ovh-vps | vercel | other — informs whether the egress IP can be static. */
  DEPLOYMENT_PLATFORM: process.env.DEPLOYMENT_PLATFORM ?? (process.env.VERCEL ? 'vercel' : 'other'),
  /** The provider-assigned IPv4 of the host this backend runs on, if fixed. */
  STATIC_EGRESS_IP: process.env.STATIC_EGRESS_IP ?? '',

  CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN ?? '',
  CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID ?? '',
  LOG_LEVEL: process.env.LOG_LEVEL ?? 'info',

  // ── Subscription lifecycle ──
  SUBSCRIPTION_GRACE_PERIOD_DAYS: int('SUBSCRIPTION_GRACE_PERIOD_DAYS', 7),
  /** Days suspended data is kept before it becomes eligible for deletion. */
  DATA_RETENTION_DAYS: int('DATA_RETENTION_DAYS', 90),
  /** When false (default), expired data is flagged for an administrator, never auto-deleted. */
  RETENTION_AUTO_DELETE: bool('RETENTION_AUTO_DELETE', false),
  LIFECYCLE_INTERVAL_MINUTES: int('LIFECYCLE_INTERVAL_MINUTES', 60),
  USAGE_SYNC_INTERVAL_MINUTES: int('USAGE_SYNC_INTERVAL_MINUTES', 30),
  USAGE_WARNING_THRESHOLD: int('USAGE_WARNING_THRESHOLD', 70),
  USAGE_CRITICAL_THRESHOLD: int('USAGE_CRITICAL_THRESHOLD', 90),

  DNS_VERIFICATION_RETRIES: int('DNS_VERIFICATION_RETRIES', 2),
  isProduction,
  isDevelopment: NODE_ENV === 'development',
  isTest: NODE_ENV === 'test',
};

if (isProduction) {
  for (const [name, value] of [['JWT_SECRET', env.JWT_SECRET], ['SESSION_SECRET', env.SESSION_SECRET]] as const) {
    if (value.length < 32 || value.startsWith('change-me') || value.startsWith('dev-only')) {
      throw new Error(`${name} must be a random value of at least 32 characters in production`);
    }
  }
}
