import { prisma } from '../../lib/prisma';
import { logger } from '../../common/logging/logger';
import { AppError } from '../../common/errors/app-error';
import { createAuditLog } from '../audit/audit.service';
import { INTERVAL_LABEL, INTERVAL_MONTHS, isBillingInterval, priceForInterval, type BillingInterval } from '../payments/bachs.service';

/**
 * Plan changes and the extra-domain add-on, following common SaaS practice:
 *
 *   - Upgrade while a plan is running: the new limits apply as soon as payment
 *     is confirmed, and the customer pays only the price difference for the
 *     days left. The renewal date and billing interval stay the same.
 *   - Downgrade while a plan is running: the customer prepays the next period
 *     on the lower plan, which starts when the current period ends. Nothing
 *     they already paid for is taken away.
 *   - Extra domains (Pro only): $1.50 a year each, charged pro rata up to the
 *     renewal date, then renewed with the plan for the domains still in use.
 *   - A scheduled downgrade can be cancelled before it starts. What was paid
 *     for it becomes account credit, spent automatically on the next purchase.
 *
 * All amounts are US cents.
 */

const DAY_MS = 86_400_000;

/** Smallest amount we charge, so tiny prorations stay above provider minimums. */
export const MIN_CHARGE_CENTS = 100;
export const DOMAIN_ADDON_CENTS_PER_YEAR = 150;
/** Plans that can buy extra domains. Lower plans upgrade instead. */
export const DOMAIN_ADDON_PLAN_SLUGS: readonly string[] = ['pro'];
export const MAX_DOMAIN_ADDON_QUANTITY = 20;

const DAYS_PER_INTERVAL: Record<BillingInterval, number> = { monthly: 365 / 12, semiannual: 365 / 2, yearly: 365 };
const RUNNING_STATUSES = ['active', 'trialing'];

export type ChangeKind = 'new' | 'renew' | 'upgrade' | 'downgrade';
export type CheckoutKind = ChangeKind | 'domain_addon';

export interface PlanLike {
  id: string;
  name: string;
  slug: string;
  annualPrice: number;
  monthlyPrice: number | null;
  semiannualPrice?: number | null;
  maxDomains: number;
  maxMailboxes: number;
}

export interface SubLike {
  planId: string;
  status: string;
  billingInterval?: string | null;
  currentPeriodEnd: Date | null;
  extraDomains?: number | null;
  pendingPlanId?: string | null;
  pendingChangeAt?: Date | null;
  plan: PlanLike;
}

export interface PlanQuote {
  planId: string;
  kind: ChangeKind;
  /** What the customer pays now. */
  amountCents: number;
  /** Billing interval after this checkout (upgrades keep the current one). */
  interval: BillingInterval;
  /** When the plan's limits apply. */
  effectiveAt: Date;
  /** Renewal date after this checkout. */
  periodEnd: Date;
  /** Extra domains included in this charge and kept after it. */
  extraDomains: number;
  blockedReason?: string;
  warnings: string[];
}

export interface DomainAddonQuote {
  quantity: number;
  amountCents: number;
  perYearCents: number;
  periodEnd: Date | null;
  blockedReason?: string;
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

export function domainAddonAvailable(plan: { slug: string }): boolean {
  return DOMAIN_ADDON_PLAN_SLUGS.includes(plan.slug);
}

/** Renewal price of one extra domain for an interval ($1.50 a year → $0.75 for 6 months, $0.13 a month). */
export function domainAddonPrice(interval: BillingInterval): number {
  return Math.round((DOMAIN_ADDON_CENTS_PER_YEAR * INTERVAL_MONTHS[interval]) / 12);
}

export function formatUsdCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** A paid plan whose period has not ended yet. */
export function isRunning(sub: Pick<SubLike, 'status' | 'currentPeriodEnd'> | null | undefined, now: Date): boolean {
  return !!sub && RUNNING_STATUSES.includes(sub.status) && !!sub.currentPeriodEnd && sub.currentPeriodEnd > now;
}

function currentInterval(sub: Pick<SubLike, 'billingInterval'>): BillingInterval {
  return isBillingInterval(sub.billingInterval) ? sub.billingInterval : 'yearly';
}

function dailyCents(plan: PlanLike, interval: BillingInterval): number {
  const price = priceForInterval(plan, interval);
  return price != null ? price / DAYS_PER_INTERVAL[interval] : plan.annualPrice / 365;
}

function prorated(cents: number): number {
  return Math.max(MIN_CHARGE_CENTS, Math.round(cents));
}

/** Extra domains carried into a new period: only those still in use, never more than were bought. */
export function extrasToRenew(plan: PlanLike, sub: Pick<SubLike, 'extraDomains'> | null, domainCount: number): number {
  if (!sub || !domainAddonAvailable(plan)) return 0;
  return Math.min(sub.extraDomains ?? 0, Math.max(0, domainCount - plan.maxDomains));
}

function overLimitWarnings(plan: PlanLike, usage: { domains: number; mailboxes: number }): string[] {
  const out: string[] = [];
  if (usage.domains > plan.maxDomains) out.push(`You have ${usage.domains} domains; ${plan.name} includes ${plan.maxDomains}. Existing domains keep working, but you can't add more.`);
  if (usage.mailboxes > plan.maxMailboxes) out.push(`You have ${usage.mailboxes} mailboxes; ${plan.name} includes ${plan.maxMailboxes}. Existing mailboxes keep working, but you can't add more.`);
  return out;
}

function pendingBlock(sub: SubLike, pendingPlanName: string | undefined): string {
  return `Your switch to ${pendingPlanName ?? 'another plan'} is scheduled for ${day(sub.pendingChangeAt!)}. You can make other changes after it starts.`;
}

/** What buying `plan` on `interval` costs this customer right now, and what it does. */
export function quotePlan(input: {
  plan: PlanLike;
  interval: BillingInterval;
  sub: SubLike | null;
  now: Date;
  usage: { domains: number; mailboxes: number };
  pendingPlanName?: string;
}): PlanQuote {
  const { plan, sub, now, usage } = input;
  const running = sub && isRunning(sub, now) ? sub : null;

  if (!running || plan.id === running.planId) {
    const interval = input.interval;
    const kind: ChangeKind = running ? 'renew' : 'new';
    // A renewal is added after the current period; a new plan starts today.
    const periodStart = running ? running.currentPeriodEnd! : now;
    const extraDomains = extrasToRenew(plan, sub, usage.domains);
    const price = priceForInterval(plan, interval);
    const quote: PlanQuote = {
      planId: plan.id, kind, interval, extraDomains, warnings: [],
      amountCents: (price ?? 0) + extraDomains * domainAddonPrice(interval),
      effectiveAt: now,
      periodEnd: addBillingPeriod(periodStart, interval),
    };
    if (price == null) quote.blockedReason = `The ${plan.name} plan is not available with ${INTERVAL_LABEL[interval]} billing.`;
    else if (running?.pendingPlanId && running.pendingChangeAt) quote.blockedReason = pendingBlock(running, input.pendingPlanName);
    return quote;
  }

  if (plan.annualPrice > running.plan.annualPrice) {
    // Keep the renewal date and interval; pay the daily price difference for the days left.
    const interval = currentInterval(running);
    const periodEnd = running.currentPeriodEnd!;
    const daysLeft = (periodEnd.getTime() - now.getTime()) / DAY_MS;
    const quote: PlanQuote = {
      planId: plan.id, kind: 'upgrade', interval, effectiveAt: now, periodEnd, warnings: [],
      extraDomains: domainAddonAvailable(plan) ? running.extraDomains ?? 0 : 0,
      amountCents: prorated((dailyCents(plan, interval) - dailyCents(running.plan, interval)) * daysLeft),
    };
    if (running.pendingPlanId && running.pendingChangeAt) quote.blockedReason = pendingBlock(running, input.pendingPlanName);
    return quote;
  }

  // Downgrade (or a plan at the same price): prepay the next period; it starts at the renewal date.
  const interval = input.interval;
  const effectiveAt = running.currentPeriodEnd!;
  const price = priceForInterval(plan, interval);
  const extraDomains = extrasToRenew(plan, running, usage.domains);
  const quote: PlanQuote = {
    planId: plan.id, kind: 'downgrade', interval, effectiveAt, extraDomains,
    periodEnd: addBillingPeriod(effectiveAt, interval),
    amountCents: (price ?? 0) + extraDomains * domainAddonPrice(interval),
    warnings: overLimitWarnings(plan, usage),
  };
  if (price == null) quote.blockedReason = `The ${plan.name} plan is not available with ${INTERVAL_LABEL[interval]} billing.`;
  else if (running.pendingPlanId && running.pendingChangeAt) quote.blockedReason = pendingBlock(running, input.pendingPlanName);
  return quote;
}

/** Price of `quantity` extra domains, pro rata to the renewal date. */
export function quoteDomainAddon(sub: SubLike | null, quantity: number, now: Date, pendingPlanName?: string): DomainAddonQuote {
  const base = { quantity, perYearCents: DOMAIN_ADDON_CENTS_PER_YEAR, periodEnd: sub?.currentPeriodEnd ?? null, amountCents: 0 };
  if (!sub || !isRunning(sub, now)) return { ...base, blockedReason: 'You need an active plan to add extra domains.' };
  if (!domainAddonAvailable(sub.plan)) return { ...base, blockedReason: 'Extra domains are available on the Pro plan. Upgrade to add more domains.' };
  if (sub.pendingPlanId && sub.pendingChangeAt) return { ...base, blockedReason: pendingBlock(sub, pendingPlanName) };
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_DOMAIN_ADDON_QUANTITY) {
    return { ...base, blockedReason: `Choose between 1 and ${MAX_DOMAIN_ADDON_QUANTITY} extra domains.` };
  }
  const daysLeft = (sub.currentPeriodEnd!.getTime() - now.getTime()) / DAY_MS;
  return { ...base, amountCents: prorated((quantity * DOMAIN_ADDON_CENTS_PER_YEAR * daysLeft) / 365) };
}

/**
 * Splits a charge into account credit used and what is left to pay. When
 * credit doesn't cover everything, the cash part stays at or above the minimum
 * charge (the rest of the credit is kept for later).
 */
export function applyCredit(grossCents: number, creditCents: number): { creditAppliedCents: number; dueCents: number } {
  const credit = Math.max(0, Math.floor(creditCents));
  if (credit >= grossCents) return { creditAppliedCents: grossCents, dueCents: 0 };
  const applied = Math.min(credit, Math.max(0, grossCents - MIN_CHARGE_CENTS));
  return { creditAppliedCents: applied, dueCents: grossCents - applied };
}

/** Metadata stored on a pending payment, read back by the webhook. */
export interface CheckoutMeta {
  kind?: CheckoutKind;
  planId?: string;
  interval?: unknown;
  extraDomains?: number;
  quantity?: number;
  fromPlanId?: string;
  /** Cash part of the charge, in US cents. */
  usdCents?: number;
  /** Account credit spent on this purchase, in US cents. */
  creditCents?: number;
}

export interface AppliedCheckout {
  subscriptionId: string;
  planId: string;
  interval: BillingInterval;
  description: string;
}

/**
 * Applies a verified payment to the organization's subscription. Payments made
 * before plan changes existed carry no `kind` and are treated as new/renewal.
 * Returns null when there is nothing to apply (unknown plan, no subscription).
 */
export async function applyPaidCheckout(organizationId: string, meta: CheckoutMeta, now = new Date()): Promise<AppliedCheckout | null> {
  const existing = await prisma.subscription.findFirst({ where: { organizationId }, include: { plan: true }, orderBy: { createdAt: 'desc' } });
  const running = existing && isRunning(existing, now) ? existing : null;

  if (meta.kind === 'domain_addon') {
    const quantity = Number(meta.quantity ?? 0);
    if (!existing || !(quantity > 0)) return null;
    const updated = await prisma.subscription.update({ where: { id: existing.id }, data: { extraDomains: (existing.extraDomains ?? 0) + quantity } });
    const until = existing.currentPeriodEnd ? `, prorated to ${day(existing.currentPeriodEnd)}` : '';
    return { subscriptionId: updated.id, planId: existing.planId, interval: currentInterval(existing), description: `${quantity} extra domain${quantity === 1 ? '' : 's'}${until}` };
  }

  const plan = meta.planId ? await prisma.plan.findUnique({ where: { id: meta.planId } }) : null;
  if (!plan) return null;
  const interval: BillingInterval = isBillingInterval(meta.interval) ? meta.interval : 'yearly';

  if (meta.kind === 'upgrade' && existing) {
    if (!running) logger.warn({ organizationId, planId: plan.id }, 'Upgrade paid after the period ended; applying the plan without changing dates');
    const updated = await prisma.subscription.update({
      where: { id: existing.id },
      data: { planId: plan.id, extraDomains: domainAddonAvailable(plan) ? existing.extraDomains ?? 0 : 0 },
    });
    const until = existing.currentPeriodEnd ? ` — prorated to ${day(existing.currentPeriodEnd)}` : '';
    return { subscriptionId: updated.id, planId: plan.id, interval: currentInterval(existing), description: `Upgrade to ${plan.name}${until}` };
  }

  if (meta.kind === 'downgrade' && running && !running.pendingPlanId) {
    const startsAt = running.currentPeriodEnd!;
    const updated = await prisma.subscription.update({
      where: { id: running.id },
      data: {
        pendingPlanId: plan.id, pendingBillingInterval: interval, pendingChangeAt: startsAt, currentPeriodEnd: addBillingPeriod(startsAt, interval),
        // Returned as credit if the customer cancels the change before it starts.
        pendingAmountCents: Math.max(0, Number(meta.usdCents ?? 0)) + Math.max(0, Number(meta.creditCents ?? 0)),
      },
    });
    return { subscriptionId: updated.id, planId: plan.id, interval, description: `${plan.name} plan — ${INTERVAL_LABEL[interval]}, from ${day(startsAt)}` };
  }

  // New subscription or renewal. Early renewal of a running plan extends from its end date, not from today.
  const start = running ? running.currentPeriodEnd! : now;
  const extraDomains = domainAddonAvailable(plan) ? Math.max(0, Number(meta.extraDomains ?? 0)) : 0;
  const renewal = {
    planId: plan.id, billingInterval: interval, status: 'active' as const, currentPeriodStart: start, currentPeriodEnd: addBillingPeriod(start, interval),
    extraDomains, pendingPlanId: null, pendingBillingInterval: null, pendingChangeAt: null, pendingAmountCents: 0,
    cancelledAt: null, gracePeriodEndsAt: null, suspendedAt: null, retentionEndsAt: null, retentionProcessedAt: null,
  };
  const subscription = existing
    ? await prisma.subscription.update({ where: { id: existing.id }, data: renewal })
    : await prisma.subscription.create({ data: { organizationId, ...renewal } });
  const extras = extraDomains ? ` + ${extraDomains} extra domain${extraDomains === 1 ? '' : 's'}` : '';
  return { subscriptionId: subscription.id, planId: plan.id, interval, description: `${plan.name} plan — ${INTERVAL_LABEL[interval]}${extras}` };
}

/** Starts prepaid downgrades whose date has come. Returns the organizations whose plan changed. */
export async function applyScheduledChanges(now = new Date()): Promise<string[]> {
  const due = await prisma.subscription.findMany({ where: { pendingChangeAt: { lt: now } } });
  const changed: string[] = [];
  for (const sub of due) {
    if (!sub.pendingPlanId) continue;
    const plan = await prisma.plan.findUnique({ where: { id: sub.pendingPlanId } });
    if (!plan) {
      logger.error({ subscriptionId: sub.id, planId: sub.pendingPlanId }, 'Scheduled plan no longer exists; keeping the current plan');
      await prisma.subscription.update({ where: { id: sub.id }, data: { pendingPlanId: null, pendingBillingInterval: null, pendingChangeAt: null, pendingAmountCents: 0 } });
      continue;
    }
    await prisma.subscription.update({
      where: { id: sub.id },
      data: {
        planId: plan.id,
        billingInterval: isBillingInterval(sub.pendingBillingInterval) ? sub.pendingBillingInterval : sub.billingInterval,
        currentPeriodStart: sub.pendingChangeAt,
        extraDomains: domainAddonAvailable(plan) ? sub.extraDomains : 0,
        pendingPlanId: null, pendingBillingInterval: null, pendingChangeAt: null, pendingAmountCents: 0,
      },
    });
    changed.push(sub.organizationId);
  }
  return changed;
}

/**
 * Records a completed purchase: spends the account credit it used, writes the
 * invoice and the audit entry. `payment` is the cash part (0 when credit paid
 * for everything).
 */
export async function recordPaidCheckout(organizationId: string, applied: AppliedCheckout, payment: { amount: number; currency: string }, meta: CheckoutMeta, reference?: string): Promise<void> {
  const now = new Date();
  const credit = Math.max(0, Number(meta.creditCents ?? 0));
  if (credit > 0) {
    const org = await prisma.organization.findUnique({ where: { id: organizationId } });
    const available = org?.billingCreditCents ?? 0;
    if (available < credit) logger.warn({ organizationId, credit, available }, 'Purchase used more credit than the account has left (two checkouts paid with the same credit)');
    await prisma.organization.update({ where: { id: organizationId }, data: { billingCreditCents: Math.max(0, available - credit) } });
  }
  const count = await prisma.invoice.count({ where: { organizationId } });
  const description = `${applied.description}${credit ? ` (${formatUsdCents(credit)} credit applied)` : ''}`;
  await prisma.invoice.create({ data: { organizationId, subscriptionId: applied.subscriptionId, number: `INV-${now.getFullYear()}-${String(count + 1).padStart(4, '0')}`, amount: payment.amount, currency: payment.currency, status: 'paid', description, paidAt: now } });
  await createAuditLog({ action: 'PAYMENT_COMPLETED', organizationId, metadata: { reference: reference ?? null, kind: meta.kind ?? 'new', planId: applied.planId, interval: applied.interval, currency: payment.currency, creditCents: credit } });
}

/**
 * Cancels a scheduled plan change before it starts: the customer stays on
 * their current plan, the renewal date goes back to the current period's end,
 * and what they paid for the change becomes account credit.
 */
export async function cancelScheduledChange(organizationId: string, userId: string | null, now = new Date()): Promise<{ creditCents: number; balanceCents: number; periodEnd: Date }> {
  const sub = await prisma.subscription.findFirst({ where: { organizationId }, orderBy: { createdAt: 'desc' } });
  if (!sub?.pendingPlanId || !sub.pendingChangeAt) throw new AppError(404, 'NOT_FOUND', 'There is no scheduled plan change to cancel.');
  if (sub.pendingChangeAt <= now) throw new AppError(409, 'CONFLICT', 'This plan change has already started and can no longer be cancelled.');

  const creditCents = Math.max(0, sub.pendingAmountCents ?? 0);
  const periodEnd = sub.pendingChangeAt;
  await prisma.subscription.update({
    where: { id: sub.id },
    data: { currentPeriodEnd: periodEnd, pendingPlanId: null, pendingBillingInterval: null, pendingChangeAt: null, pendingAmountCents: 0 },
  });
  const org = await prisma.organization.findUnique({ where: { id: organizationId } });
  const balanceCents = (org?.billingCreditCents ?? 0) + creditCents;
  await prisma.organization.update({ where: { id: organizationId }, data: { billingCreditCents: balanceCents } });
  await createAuditLog({ action: 'PLAN_CHANGED', actorId: userId ?? undefined, organizationId, resourceType: 'Subscription', resourceId: sub.id, metadata: { reason: 'scheduled_change_cancelled', cancelledPlanId: sub.pendingPlanId, creditCents, balanceCents } });
  return { creditCents, balanceCents, periodEnd };
}
