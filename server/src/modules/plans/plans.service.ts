import { prisma } from '../../lib/prisma';
import { getRedis } from '../../lib/redis';
import { logger } from '../../common/logging/logger';
import { env } from '../../config/env';
import { availableCurrencies, minorUnitsFor } from '../payments/bachs.service';
import { domainAddonAvailable } from '../subscriptions/plan-changes';

export interface PlanEntitlements {
  maxMailboxes: number;
  maxDomains: number;
  mailboxQuotaGb: number;
  aliasesAllowed: boolean;
  forwardingAllowed: boolean;
  migrationIncluded: boolean;
  sendLimitPerHour: number;
}

const CACHE_KEY = `plans:all:v3:${env.USD_NGN_RATE}`;
const CACHE_TTL = 300; // 5 min

export async function listPlans(): Promise<unknown[]> {
  const redis = getRedis();
  if (redis) {
    try {
      const cached = await redis.get(CACHE_KEY);
      if (cached) return JSON.parse(cached) as unknown[];
    } catch (err) {
      logger.warn({ err }, 'Redis get failed');
    }
  }
  const plans = await prisma.plan.findMany({ where: { isActive: true }, orderBy: { annualPrice: 'asc' } });
  const mapped = plans.map(toPublicPlan);
  if (redis) {
    redis.setex(CACHE_KEY, CACHE_TTL, JSON.stringify(mapped)).catch(() => {});
  }
  return mapped;
}

export async function getPlanById(id: string): Promise<unknown | null> {
  const plan = await prisma.plan.findUnique({ where: { id } });
  return plan ? toPublicPlan(plan) : null;
}

export async function getPlanBySlug(slug: string): Promise<unknown | null> {
  const plan = await prisma.plan.findUnique({ where: { slug } });
  return plan ? toPublicPlan(plan) : null;
}

export function toPublicPlan(plan: { id: string; name: string; slug: string; description?: string | null; annualPrice: number; monthlyPrice: number | null; semiannualPrice?: number | null; maxMailboxes: number; mailboxQuotaGb: number; maxDomains: number; aliasesAllowed: boolean; forwardingAllowed: boolean; migrationIncluded: boolean; sendLimitPerHour?: number }): unknown {
  const ngn = (cents: number | null): number | null => (cents && env.USD_NGN_RATE > 0 ? minorUnitsFor(cents, 'NGN') / 100 : null);
  return {
    id: plan.id,
    name: plan.name,
    slug: plan.slug,
    description: plan.description ?? null,
    currency: 'USD',
    // Prices are stored in US cents.
    priceYearlyUsd: plan.annualPrice / 100,
    priceMonthlyUsd: plan.monthlyPrice ? plan.monthlyPrice / 100 : null,
    priceSemiannualUsd: plan.semiannualPrice ? plan.semiannualPrice / 100 : null,
    // Present only when NGN checkout is enabled (USD_NGN_RATE).
    priceYearlyNgn: ngn(plan.annualPrice),
    priceMonthlyNgn: ngn(plan.monthlyPrice),
    priceSemiannualNgn: ngn(plan.semiannualPrice ?? null),
    currencies: availableCurrencies(),
    annualPrice: plan.annualPrice,
    monthlyPrice: plan.monthlyPrice,
    semiannualPrice: plan.semiannualPrice ?? null,
    maxMailboxes: plan.maxMailboxes,
    mailboxQuotaGb: plan.mailboxQuotaGb,
    maxDomains: plan.maxDomains,
    mailboxLimit: plan.maxMailboxes,
    domainLimit: plan.maxDomains,
    storageGbPerMailbox: plan.mailboxQuotaGb,
    aliasesAllowed: plan.aliasesAllowed,
    forwardingAllowed: plan.forwardingAllowed,
    migrationIncluded: plan.migrationIncluded,
    sendLimitPerHour: plan.sendLimitPerHour ?? 100,
    features: buildFeatures(plan),
  };
}

function buildFeatures(plan: { maxMailboxes: number; maxDomains: number; mailboxQuotaGb: number; aliasesAllowed: boolean; forwardingAllowed: boolean; migrationIncluded: boolean }): string[] {
  const f: string[] = [];
  f.push(`${plan.maxMailboxes} mailbox${plan.maxMailboxes === 1 ? '' : 'es'}`);
  const totalGb = plan.maxMailboxes * plan.mailboxQuotaGb;
  f.push(`${totalGb} GB total storage`);
  f.push(plan.maxDomains === 1 ? '1 custom domain' : `Up to ${plan.maxDomains} custom domains`);
  f.push('Webmail');
  f.push('IMAP/SMTP');
  if (plan.aliasesAllowed) f.push('Aliases');
  if (plan.forwardingAllowed) f.push('Forwarding');
  if (plan.migrationIncluded) f.push('Migration assistance');
  return f;
}

/** The plan's limits, plus any extra domains bought on top of it. */
export function getEntitlements(plan: { maxMailboxes: number; maxDomains: number; mailboxQuotaGb: number; aliasesAllowed: boolean; forwardingAllowed: boolean; migrationIncluded: boolean; sendLimitPerHour?: number }, extraDomains = 0): PlanEntitlements {
  return {
    sendLimitPerHour: plan.sendLimitPerHour ?? 100,
    maxMailboxes: plan.maxMailboxes,
    maxDomains: plan.maxDomains + Math.max(0, extraDomains),
    mailboxQuotaGb: plan.mailboxQuotaGb,
    aliasesAllowed: plan.aliasesAllowed,
    forwardingAllowed: plan.forwardingAllowed,
    migrationIncluded: plan.migrationIncluded,
  };
}

export async function getOrganizationEntitlements(organizationId: string): Promise<PlanEntitlements | null> {
  const sub = await prisma.subscription.findFirst({
    where: { organizationId, status: { in: ['active', 'trialing'] } },
    include: { plan: true },
    orderBy: { createdAt: 'desc' },
  });
  if (!sub) return null;
  return getEntitlements(sub.plan, sub.extraDomains);
}

export async function checkEntitlement(organizationId: string, check: (e: PlanEntitlements) => boolean): Promise<boolean> {
  const ent = await getOrganizationEntitlements(organizationId);
  if (!ent) return false;
  return check(ent);
}

// Unit-testable pure functions
export function canCreateMailbox(ent: PlanEntitlements, currentCount: number): boolean {
  return currentCount < ent.maxMailboxes;
}

export function canCreateDomain(ent: PlanEntitlements, currentCount: number): boolean {
  return currentCount < ent.maxDomains;
}

export function calculateQuotaBytes(ent: PlanEntitlements): number {
  return ent.mailboxQuotaGb * 1024 * 1024 * 1024;
}

/**
 * Subscription statuses that keep existing mail flowing. `past_due` is the
 * grace period: service continues but nothing new can be provisioned.
 */
const SERVICE_STATUSES = ['active', 'trialing', 'past_due'] as const;
const PROVISIONING_STATUSES = ['active', 'trialing'];

export interface ServiceState {
  entitlements: PlanEntitlements | null;
  status: string | null;
  /** True only for paid/trialing subscriptions — required to create resources. */
  canProvision: boolean;
  /** True when the current plan can buy extra domains. */
  domainAddonAvailable?: boolean;
}

export async function getServiceState(organizationId: string): Promise<ServiceState> {
  const sub = await prisma.subscription.findFirst({
    where: { organizationId, status: { in: [...SERVICE_STATUSES] } },
    include: { plan: true },
    orderBy: { createdAt: 'desc' },
  });
  if (!sub) return { entitlements: null, status: null, canProvision: false };
  return { entitlements: getEntitlements(sub.plan, sub.extraDomains), status: sub.status, canProvision: PROVISIONING_STATUSES.includes(sub.status), domainAddonAvailable: domainAddonAvailable(sub.plan) };
}

/** Mailcow domain limits derived from the plan — never from client input. */
export function domainLimitsFor(ent: PlanEntitlements, aliasLimit: number): import('../../providers/email/email-provider.interface').DomainLimits {
  const perMailbox = calculateQuotaBytes(ent);
  return {
    maxMailboxes: ent.maxMailboxes,
    maxMailboxQuotaBytes: perMailbox,
    totalQuotaBytes: perMailbox * ent.maxMailboxes,
    maxAliases: ent.aliasesAllowed || ent.forwardingAllowed ? aliasLimit : 0,
    sendLimitPerHour: ent.sendLimitPerHour * ent.maxMailboxes,
  };
}
