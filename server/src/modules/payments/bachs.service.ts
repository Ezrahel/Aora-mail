import crypto from 'crypto';
import { env } from '../../config/env';
import { AppError } from '../../common/errors/app-error';
import { logger } from '../../common/logging/logger';

/** USD is the billing currency; NGN is an optional, converted alternative. */
export type SupportedCurrency = 'USD' | 'NGN';

function baseUrl(): string {
  if (env.BACHS_API_URL) return env.BACHS_API_URL.replace(/\/$/, '');
  return env.BACHS_API_KEY.startsWith('sk_live_') ? 'https://api.bachs.io/v1' : 'https://sandbox-api.bachs.io/v1';
}

export type BillingInterval = 'monthly' | 'semiannual' | 'yearly';

export const BILLING_INTERVALS: readonly BillingInterval[] = ['monthly', 'semiannual', 'yearly'];

/** Length of each billing period in months. */
export const INTERVAL_MONTHS: Record<BillingInterval, number> = { monthly: 1, semiannual: 6, yearly: 12 };

/** Human wording for invoices and errors. */
export const INTERVAL_LABEL: Record<BillingInterval, string> = { monthly: 'monthly', semiannual: '6-month', yearly: 'annual' };

export function isBillingInterval(value: unknown): value is BillingInterval {
  return typeof value === 'string' && (BILLING_INTERVALS as readonly string[]).includes(value);
}

/** The plan's USD price (cents) for an interval, or null when that interval is not offered. */
export function priceForInterval(plan: { annualPrice: number; monthlyPrice: number | null; semiannualPrice?: number | null }, interval: BillingInterval): number | null {
  if (interval === 'monthly') return plan.monthlyPrice;
  if (interval === 'semiannual') return plan.semiannualPrice ?? null;
  return plan.annualPrice;
}

export function isSupportedCurrency(value: unknown): value is SupportedCurrency {
  return value === 'USD' || value === 'NGN';
}

/** Currencies a customer may pay in. USD always; NGN only when a rate is configured. */
export function availableCurrencies(): SupportedCurrency[] {
  return env.USD_NGN_RATE > 0 ? ['USD', 'NGN'] : ['USD'];
}

/**
 * Converts a USD price (cents) to minor units of the checkout currency.
 * Prices are set in USD; naira amounts use USD_NGN_RATE, rounded to whole naira.
 */
export function minorUnitsFor(usdCents: number, currency: SupportedCurrency): number {
  if (currency === 'USD') return usdCents;
  if (!(env.USD_NGN_RATE > 0)) throw new AppError(422, 'VALIDATION_ERROR', 'Payment in NGN is not available. Please pay in USD.');
  return Math.round((usdCents * env.USD_NGN_RATE) / 100) * 100;
}

/** "5.99" — the decimal amount Bachs expects. */
export function formatAmount(minor: number): string {
  return (minor / 100).toFixed(2);
}

/**
 * Creates a hosted checkout for a raw amount (no Bachs catalog products):
 * POST /v1/checkout-sessions with a `pricing` object. `currencyOptions` adds
 * prices in other currencies the customer may switch to on the checkout page.
 * See https://docs.bachs.io/api-reference/payments/create-checkout-session
 */
/** Bachs only redirects to public https/http hosts, never localhost or private addresses. */
export function isPublicUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return !(host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0' || host === '::1' || host === '[::1]'
      || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host));
  } catch {
    return false;
  }
}

export async function createCheckout(input: {
  email: string; name: string; amount: string; currency: SupportedCurrency; reference: string;
  metadata: Record<string, string>; idempotencyKey: string; currencyOptions?: Partial<Record<SupportedCurrency, string>>;
}): Promise<{ checkoutUrl: string; checkoutId?: string }> {
  if (!env.BACHS_API_KEY) throw new AppError(503, 'PAYMENT_NOT_CONFIGURED', 'Payments are not configured yet. Please contact support.');
  if (!isPublicUrl(env.PAYMENT_RETURN_URL)) {
    throw new AppError(503, 'PAYMENT_NOT_CONFIGURED', `Checkout needs a public return address, but it is ${env.PAYMENT_RETURN_URL}. Set PAYMENT_RETURN_URL to your public site (e.g. https://joinaoramail.com).`);
  }
  const options = Object.fromEntries(Object.entries(input.currencyOptions ?? {}).filter(([c]) => c !== input.currency));
  const response = await fetch(`${baseUrl()}/checkout-sessions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.BACHS_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': input.idempotencyKey },
    body: JSON.stringify({
      pricing: {
        price_type: 'fixed',
        currency: input.currency,
        amount: input.amount,
        ...(Object.keys(options).length ? { currency_options: options } : {}),
      },
      customer: { email: input.email, ...(input.name.trim() ? { name: input.name.trim() } : {}) },
      success_url: `${env.PAYMENT_RETURN_URL}/dashboard/billing?payment=success`,
      cancel_url: `${env.PAYMENT_RETURN_URL}/dashboard/subscription?payment=cancelled`,
      reference: input.reference,
      metadata: input.metadata,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    // Bachs errors look like {"detail": "...", "error_code": "FORBIDDEN"}.
    logger.error({ status: response.status, errorCode: body.error_code, detail: body.detail, reference: input.reference }, `Bachs refused checkout session: ${response.status} ${String(body.error_code ?? '')} ${typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail ?? '')}`.trim());
    throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'We could not start checkout. Please try again.');
  }
  const checkoutUrl = String(body.checkout_url ?? '');
  if (!checkoutUrl) throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'The payment provider returned an invalid checkout session.');
  return { checkoutUrl, checkoutId: typeof body.checkout_id === 'string' ? body.checkout_id : undefined };
}

function signatures(header: string): string[] {
  if (!header.includes('=')) return [header];
  return header.split(',').map((part) => part.trim()).filter((part) => part.startsWith('v1=')).map((part) => part.slice(3));
}

export function verifyWebhook(rawBody: string, timestamp: string | undefined, signature: string | undefined): boolean {
  if (!env.BACHS_WEBHOOK_SECRET || !timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = crypto.createHmac('sha256', env.BACHS_WEBHOOK_SECRET).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
  return signatures(signature).some((candidate) => candidate.length === expected.length && crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(expected)));
}
