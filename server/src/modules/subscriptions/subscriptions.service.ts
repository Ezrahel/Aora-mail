import { prisma } from '../../lib/prisma';
import { AppError, notFound } from '../../common/errors/app-error';
import { v4 as uuid } from 'uuid';
import { availableCurrencies, createCheckout, formatAmount, isBillingInterval, minorUnitsFor, priceForInterval, type BillingInterval, type SupportedCurrency } from '../payments/bachs.service';
import { MAX_DOMAIN_ADDON_QUANTITY, addBillingPeriod, applyCredit, applyPaidCheckout, cancelScheduledChange as cancelChange, domainAddonAvailable, domainAddonPrice, isRunning, quoteDomainAddon, quotePlan, recordPaidCheckout, type CheckoutMeta, type PlanQuote } from './plan-changes';
import { onSubscriptionActivated } from './lifecycle.service';

export async function getSubscription(organizationId: string): Promise<unknown | null> {
  const sub = await prisma.subscription.findFirst({ where: { organizationId }, include: { plan: true }, orderBy: { createdAt: 'desc' } });
  if (!sub) return null;
  const [pendingPlan, org] = await Promise.all([
    sub.pendingPlanId ? prisma.plan.findUnique({ where: { id: sub.pendingPlanId } }) : null,
    prisma.organization.findUnique({ where: { id: organizationId } }),
  ]);
  return { ...(toPublicSubscription(sub, pendingPlan?.name) as object), creditUsd: (org?.billingCreditCents ?? 0) / 100 };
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

interface BillingContext {
  sub: (Awaited<ReturnType<typeof prisma.subscription.findFirst>> & { plan: import('@prisma/client').Plan }) | null;
  usage: { domains: number; mailboxes: number };
  pendingPlanName?: string;
  /** Account credit, US cents. */
  creditCents: number;
}

async function loadBillingContext(organizationId: string): Promise<BillingContext> {
  const [sub, domains, mailboxes, org] = await Promise.all([
    prisma.subscription.findFirst({ where: { organizationId }, include: { plan: true }, orderBy: { createdAt: 'desc' } }),
    prisma.domain.count({ where: { organizationId } }),
    prisma.mailbox.count({ where: { organizationId } }),
    prisma.organization.findUnique({ where: { id: organizationId } }),
  ]);
  const pendingPlan = sub?.pendingPlanId ? await prisma.plan.findUnique({ where: { id: sub.pendingPlanId } }) : null;
  return { sub: sub as BillingContext['sub'], usage: { domains, mailboxes }, pendingPlanName: pendingPlan?.name, creditCents: org?.billingCreditCents ?? 0 };
}

function publicPlanQuote(q: PlanQuote, creditCents: number): unknown {
  const { creditAppliedCents, dueCents } = applyCredit(q.amountCents, creditCents);
  return {
    planId: q.planId,
    kind: q.kind,
    /** What the customer pays now, after account credit. */
    amountUsd: dueCents / 100,
    grossUsd: q.amountCents / 100,
    creditAppliedUsd: creditAppliedCents / 100,
    interval: q.interval,
    effectiveAt: q.effectiveAt.toISOString(),
    periodEnd: q.periodEnd.toISOString(),
    extraDomains: q.extraDomains,
    blockedReason: q.blockedReason ?? null,
    warnings: q.warnings,
  };
}

/** What each plan costs this organization right now (renewal, prorated upgrade or scheduled downgrade), plus the domain add-on. */
export async function getQuotes(organizationId: string, interval: BillingInterval, domainQuantity = 1): Promise<unknown> {
  const ctx = await loadBillingContext(organizationId);
  const plans = await prisma.plan.findMany({ where: { isActive: true }, orderBy: { annualPrice: 'asc' } });
  const now = new Date();
  const addonPlan = ctx.sub && isRunning(ctx.sub, now) && domainAddonAvailable(ctx.sub.plan);
  const addon = addonPlan ? quoteDomainAddon(ctx.sub, domainQuantity, now, ctx.pendingPlanName) : null;
  return {
    creditUsd: ctx.creditCents / 100,
    plans: plans.map((plan) => publicPlanQuote(quotePlan({ plan, interval, sub: ctx.sub, now, usage: ctx.usage, pendingPlanName: ctx.pendingPlanName }), ctx.creditCents)),
    domainAddon: addon
      ? {
        quantity: addon.quantity,
        amountUsd: applyCredit(addon.amountCents, ctx.creditCents).dueCents / 100,
        creditAppliedUsd: applyCredit(addon.amountCents, ctx.creditCents).creditAppliedCents / 100,
        pricePerYearUsd: addon.perYearCents / 100,
        periodEnd: addon.periodEnd?.toISOString() ?? null,
        includedDomains: ctx.sub!.plan.maxDomains,
        extraDomains: ctx.sub!.extraDomains,
        domainsInUse: ctx.usage.domains,
        maxQuantity: MAX_DOMAIN_ADDON_QUANTITY,
        blockedReason: addon.blockedReason ?? null,
      }
      : null,
  };
}

/** Creates a Bachs checkout for `usdCents` and records the pending payment the webhook will apply. */
async function startCheckout(organizationId: string, userId: string, usdCents: number, currency: SupportedCurrency, meta: CheckoutMeta & { interval?: BillingInterval }): Promise<{ checkoutUrl: string; reference: string; currency: SupportedCurrency; amount: string }> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw notFound('User not found.');

  const reference = `aora_${organizationId.slice(0,8)}_${Date.now()}_${uuid().slice(0,6)}`;
  const amountMinor = minorUnitsFor(usdCents, currency);
  const amount = formatAmount(amountMinor);

  // Let the customer switch currency on the checkout page: offer every
  // currency we can price (USD always, NGN when a rate is configured).
  const currencyOptions = Object.fromEntries(
    availableCurrencies().filter((c) => c !== currency).map((c) => [c, formatAmount(minorUnitsFor(usdCents, c))]),
  ) as Partial<Record<SupportedCurrency, string>>;

  const bachsMeta: Record<string, string> = { organizationId, userId };
  for (const [key, value] of Object.entries(meta)) if (value !== undefined && value !== null) bachsMeta[key] = String(value);

  const result = await createCheckout({ email: user.email, name: user.name, amount, currency, reference, currencyOptions,
    metadata: bachsMeta, idempotencyKey: `checkout:${reference}` });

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
      metadata: { ...meta, usdCents, currencyOptions } as unknown as object,
    },
  });
  return { checkoutUrl: result.checkoutUrl, reference, currency, amount };
}

type CheckoutResult = { checkoutUrl: string | null; reference: string | null; currency: SupportedCurrency; amount: string; paidWithCredit: boolean };

/**
 * Charges `grossCents`, spending account credit first. When credit covers it
 * all, the purchase is applied immediately with no payment page.
 */
async function checkoutWithCredit(organizationId: string, userId: string, grossCents: number, creditCents: number, currency: SupportedCurrency, meta: CheckoutMeta & { interval?: BillingInterval }): Promise<CheckoutResult> {
  const { creditAppliedCents, dueCents } = applyCredit(grossCents, creditCents);
  if (dueCents === 0) {
    const fullMeta: CheckoutMeta = { ...meta, usdCents: 0, creditCents: creditAppliedCents };
    const applied = await applyPaidCheckout(organizationId, fullMeta);
    if (!applied) throw new AppError(409, 'CONFLICT', 'We could not apply this purchase. Please try again.');
    await recordPaidCheckout(organizationId, applied, { amount: 0, currency: 'USD' }, fullMeta, `credit:${userId}:${Date.now()}`);
    void onSubscriptionActivated(organizationId);
    return { checkoutUrl: null, reference: null, currency: 'USD', amount: '0.00', paidWithCredit: true };
  }
  const result = await startCheckout(organizationId, userId, dueCents, currency, { ...meta, creditCents: creditAppliedCents });
  return { ...result, paidWithCredit: false };
}

export async function initiateBachsCheckout(organizationId: string, userId: string, planId: string, currency: SupportedCurrency, interval: BillingInterval = 'yearly'): Promise<CheckoutResult & { interval: BillingInterval; kind: string }> {
  const plan = await prisma.plan.findUnique({ where: { id: planId } });
  if (!plan || !plan.isActive) throw notFound('Plan not found.');
  const ctx = await loadBillingContext(organizationId);
  const quote = quotePlan({ plan, interval, sub: ctx.sub, now: new Date(), usage: ctx.usage, pendingPlanName: ctx.pendingPlanName });
  if (quote.blockedReason) throw new AppError(409, 'CONFLICT', quote.blockedReason);

  const result = await checkoutWithCredit(organizationId, userId, quote.amountCents, ctx.creditCents, currency, {
    kind: quote.kind, planId: plan.id, interval: quote.interval, extraDomains: quote.extraDomains, fromPlanId: ctx.sub?.planId,
  });
  return { ...result, interval: quote.interval, kind: quote.kind };
}

export async function initiateDomainAddonCheckout(organizationId: string, userId: string, quantity: number, currency: SupportedCurrency): Promise<CheckoutResult> {
  const ctx = await loadBillingContext(organizationId);
  const quote = quoteDomainAddon(ctx.sub, quantity, new Date(), ctx.pendingPlanName);
  if (quote.blockedReason) throw new AppError(409, 'CONFLICT', quote.blockedReason);
  return checkoutWithCredit(organizationId, userId, quote.amountCents, ctx.creditCents, currency, { kind: 'domain_addon', quantity, planId: ctx.sub!.planId });
}

/** Cancels a scheduled downgrade before it starts; what was paid for it becomes account credit. */
export async function cancelScheduledChange(organizationId: string, userId: string): Promise<{ creditUsd: number; balanceUsd: number; renewalDate: string }> {
  const r = await cancelChange(organizationId, userId);
  return { creditUsd: r.creditCents / 100, balanceUsd: r.balanceCents / 100, renewalDate: r.periodEnd.toISOString() };
}

export { addBillingPeriod };

export function parseBillingInterval(value: unknown): BillingInterval | null {
  if (value === undefined || value === null || value === '') return 'yearly';
  return isBillingInterval(value) ? value : null;
}

type SubscriptionWithPlan = { id: string; planId: string; status: string; billingInterval?: string | null; currentPeriodEnd: Date | null; currentPeriodStart: Date | null; gracePeriodEndsAt?: Date | null; suspendedAt?: Date | null; extraDomains?: number | null; pendingPlanId?: string | null; pendingBillingInterval?: string | null; pendingChangeAt?: Date | null; pendingAmountCents?: number | null; plan: { name: string; slug?: string; maxDomains?: number; annualPrice: number; monthlyPrice: number | null; semiannualPrice?: number | null } };

export function toPublicSubscription(sub: SubscriptionWithPlan, pendingPlanName?: string): unknown {
  const interval: BillingInterval = isBillingInterval(sub.billingInterval) ? sub.billingInterval : 'yearly';
  const extraDomains = sub.extraDomains ?? 0;
  // Renewal price includes the extra domains bought on top of the plan.
  const cents = (priceForInterval(sub.plan, interval) ?? sub.plan.annualPrice) + extraDomains * domainAddonPrice(interval);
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
    extraDomains,
    includedDomains: sub.plan.maxDomains,
    domainAddonAvailable: sub.plan.slug ? domainAddonAvailable({ slug: sub.plan.slug }) : false,
    pendingChange: sub.pendingPlanId && sub.pendingChangeAt
      ? { planId: sub.pendingPlanId, planName: pendingPlanName ?? null, interval: isBillingInterval(sub.pendingBillingInterval) ? sub.pendingBillingInterval : interval, effectiveAt: sub.pendingChangeAt.toISOString(), amountUsd: (sub.pendingAmountCents ?? 0) / 100 }
      : null,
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
