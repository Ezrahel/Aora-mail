import { prisma } from '../../lib/prisma';
import { AppError, notFound } from '../../common/errors/app-error';
import { createAuditLog } from '../audit/audit.service';
import { v4 as uuid } from 'uuid';
import { INTERVAL_LABEL, INTERVAL_MONTHS, availableCurrencies, createCheckout, formatAmount, isBillingInterval, minorUnitsFor, priceForInterval, type BillingInterval, type SupportedCurrency } from '../payments/bachs.service';

export async function getSubscription(organizationId: string): Promise<unknown | null> {
  const sub = await prisma.subscription.findFirst({ where: { organizationId }, include: { plan: true }, orderBy: { createdAt: 'desc' } });
  if (!sub) return null;
  return toPublicSubscription(sub);
}

export async function listInvoices(organizationId: string, opts: { page: number; limit: number }): Promise<{ data: unknown[]; total: number }> {
  const [data, total] = await Promise.all([
    prisma.invoice.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, skip: (opts.page - 1) * opts.limit, take: opts.limit }),
    prisma.invoice.count({ where: { organizationId } }),
  ]);
  return { data: data.map(toPublicInvoice), total };
}

export async function selectPlan(organizationId: string, userId: string, planId: string): Promise<never> {
  const plan = await prisma.plan.findUnique({ where: { id: planId } });
  if (!plan) throw notFound('Plan not found.');

  void organizationId; void userId; void plan;
  throw new AppError(409, 'PAYMENT_FAILED', 'Use checkout to activate or change a plan.');
}

export async function initiateBachsCheckout(organizationId: string, userId: string, planId: string, currency: SupportedCurrency, interval: BillingInterval = 'yearly'): Promise<{ checkoutUrl: string; reference: string; currency: SupportedCurrency; amount: string; interval: BillingInterval }> {
  const plan = await prisma.plan.findUnique({ where: { id: planId } });
  if (!plan || !plan.isActive) throw notFound('Plan not found.');
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw notFound('User not found.');

  const usdCents = priceForInterval(plan, interval);
  if (!usdCents) throw new AppError(422, 'VALIDATION_ERROR', `The ${plan.name} plan is not available with ${INTERVAL_LABEL[interval]} billing.`);

  const reference = `aora_${organizationId.slice(0,8)}_${Date.now()}_${uuid().slice(0,6)}`;
  const amountMinor = minorUnitsFor(usdCents, currency);
  const amount = formatAmount(amountMinor);

  // Let the customer switch currency on the checkout page: offer every
  // currency we can price (USD always, NGN when a rate is configured).
  const currencyOptions = Object.fromEntries(
    availableCurrencies().filter((c) => c !== currency).map((c) => [c, formatAmount(minorUnitsFor(usdCents, c))]),
  ) as Partial<Record<SupportedCurrency, string>>;

  const result = await createCheckout({ email: user.email, name: user.name, amount, currency, reference, currencyOptions,
    metadata: { organizationId, planId: plan.id, userId, interval }, idempotencyKey: `checkout:${reference}` });

  // Only persist a pending payment after Bachs has accepted the checkout.
  // This prevents abandoned records when credentials are absent or Bachs is
  // temporarily unavailable.
  await prisma.payment.create({
    data: {
      organizationId,
      amount: amountMinor,
      currency,
      status: 'pending',
      provider: 'bachs',
      providerReference: reference,
      paystackReference: reference,
      idempotencyKey: reference,
      // currencyOptions: the other prices offered, accepted by the webhook too.
      metadata: { planId: plan.id, interval, usdCents, currencyOptions } as unknown as object,
    },
  });
  return { checkoutUrl: result.checkoutUrl, reference, currency, amount, interval };
}

/** Adds one billing period to `start`. Month ends clamp (31 Aug + 6 months → 28/29 Feb). */
export function addBillingPeriod(start: Date, interval: BillingInterval): Date {
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + INTERVAL_MONTHS[interval]);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end;
}

export function parseBillingInterval(value: unknown): BillingInterval | null {
  if (value === undefined || value === null || value === '') return 'yearly';
  return isBillingInterval(value) ? value : null;
}

export async function cancelSubscription(organizationId: string, userId: string, immediate = false): Promise<unknown> {
  const sub = await prisma.subscription.findFirst({ where: { organizationId, status: { in: ['active', 'trialing', 'past_due'] } } });
  if (!sub) throw notFound('No active subscription to cancel.');
  if (immediate) {
    const updated = await prisma.subscription.update({ where: { id: sub.id }, data: { status: 'cancelled', cancelledAt: new Date() } });
    await createAuditLog({ action: 'SUBSCRIPTION_CANCELLED', actorId: userId, organizationId, resourceType: 'Subscription', resourceId: sub.id });
    return updated;
  }
  // End-of-period cancellation
  const graceEnd = sub.currentPeriodEnd ?? new Date(Date.now() + Number(process.env.SUBSCRIPTION_GRACE_PERIOD_DAYS ?? 7) * 24 * 60 * 60 * 1000);
  const updated = await prisma.subscription.update({ where: { id: sub.id }, data: { status: 'cancelled', cancelledAt: new Date(), currentPeriodEnd: graceEnd } });
  await createAuditLog({ action: 'SUBSCRIPTION_CANCELLED', actorId: userId, organizationId, resourceType: 'Subscription', resourceId: sub.id, metadata: { endOfPeriod: graceEnd.toISOString() } });
  return updated;
}

type SubscriptionWithPlan = { id: string; planId: string; status: string; billingInterval?: string | null; currentPeriodEnd: Date | null; currentPeriodStart: Date | null; gracePeriodEndsAt?: Date | null; suspendedAt?: Date | null; plan: { name: string; annualPrice: number; monthlyPrice: number | null; semiannualPrice?: number | null } };

export function toPublicSubscription(sub: SubscriptionWithPlan): unknown {
  const interval: BillingInterval = isBillingInterval(sub.billingInterval) ? sub.billingInterval : 'yearly';
  const cents = priceForInterval(sub.plan, interval) ?? sub.plan.annualPrice;
  return {
    id: sub.id,
    planId: sub.planId,
    planName: sub.plan.name,
    status: sub.status,
    billingInterval: interval,
    /** Current list price of the plan for this interval, in USD. */
    priceUsd: cents / 100,
    currency: 'USD',
    renewalDate: sub.currentPeriodEnd?.toISOString() ?? addBillingPeriod(new Date(), interval).toISOString(),
    paymentStatus: sub.status === 'active' ? 'paid' as const : 'pending' as const,
    currentPeriodStart: sub.currentPeriodStart?.toISOString(),
    currentPeriodEnd: sub.currentPeriodEnd?.toISOString(),
    gracePeriodEndsAt: sub.gracePeriodEndsAt?.toISOString(),
    suspendedAt: sub.suspendedAt?.toISOString(),
  };
}

export function toPublicInvoice(inv: { id: string; number: string; amount: number; currency: string; status: string; createdAt: Date; paidAt: Date | null; description: string | null }): unknown {
  return {
    id: inv.id,
    number: inv.number,
    /** Major units of `currency` (e.g. 5.99 USD). */
    amount: inv.amount / 100,
    currency: inv.currency,
    status: inv.status === 'paid' ? 'paid' : inv.status === 'pending' ? 'pending' : 'failed',
    issuedAt: inv.createdAt.toISOString(),
    paidAt: inv.paidAt?.toISOString(),
    description: inv.description ?? '',
  };
}
