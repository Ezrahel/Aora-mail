import type { BillingInterval, Currency, Plan } from "@/types";

/**
 * Plan pricing for public pages, in US dollars, cheapest first. Mirrors
 * server/prisma/seed.ts; signed-in pages use live plan data from the API.
 */
export const PLANS: Plan[] = [
  {
    id: "plan_starter",
    name: "Starter",
    slug: "starter",
    priceYearlyUsd: 5.99,
    priceMonthlyUsd: 0.7,
    priceSemiannualUsd: 3.49,
    mailboxLimit: 1,
    domainLimit: 1,
    storageGbPerMailbox: 5,
    features: [
      "1 mailbox",
      "5 GB total storage",
      "1 custom domain",
      "Webmail",
      "IMAP/SMTP",
      "DNS setup guidance",
    ],
  },
  {
    id: "plan_business",
    name: "Business",
    slug: "business",
    priceYearlyUsd: 12.99,
    priceMonthlyUsd: 1.2,
    priceSemiannualUsd: 6.99,
    mailboxLimit: 5,
    domainLimit: 2,
    storageGbPerMailbox: 10,
    features: [
      "Up to 5 mailboxes",
      "50 GB total storage",
      "Up to 2 custom domains",
      "Aliases",
      "Forwarding",
      "DNS assistance",
      "Priority support",
    ],
    highlighted: true,
  },
  {
    id: "plan_pro",
    name: "Pro",
    slug: "pro",
    priceYearlyUsd: 19.99,
    priceMonthlyUsd: 1.99,
    priceSemiannualUsd: 10.99,
    mailboxLimit: 10,
    domainLimit: 5,
    storageGbPerMailbox: 15,
    features: [
      "Up to 10 mailboxes",
      "150 GB total storage",
      "Up to 5 custom domains",
      "Migration assistance",
      "Priority support",
      "Advanced management",
    ],
  },
];

export function getPlanById(id: string): Plan | undefined {
  return PLANS.find((plan) => plan.id === id);
}

export function getPlanBySlug(slug: Plan["slug"]): Plan | undefined {
  return PLANS.find((plan) => plan.slug === slug);
}

export const BILLING_INTERVALS: readonly BillingInterval[] = ["monthly", "semiannual", "yearly"];

export const INTERVAL_MONTHS: Record<BillingInterval, number> = { monthly: 1, semiannual: 6, yearly: 12 };

/** "/month", "/6 months", "/year" */
export const INTERVAL_UNIT: Record<BillingInterval, string> = { monthly: "month", semiannual: "6 months", yearly: "year" };

/** Toggle and button wording. */
export const INTERVAL_NAME: Record<BillingInterval, string> = { monthly: "Monthly", semiannual: "6 months", yearly: "Yearly" };

export function isBillingInterval(value: unknown): value is BillingInterval {
  return typeof value === "string" && (BILLING_INTERVALS as readonly string[]).includes(value);
}

/** The plan's price for an interval, or null when that interval is not offered. */
export function intervalPrice(plan: Plan, interval: BillingInterval, currency: Currency = "USD"): number | null {
  if (currency === "NGN") {
    return (interval === "monthly" ? plan.priceMonthlyNgn : interval === "semiannual" ? plan.priceSemiannualNgn : plan.priceYearlyNgn) ?? null;
  }
  return interval === "monthly" ? plan.priceMonthlyUsd : interval === "semiannual" ? plan.priceSemiannualUsd : plan.priceYearlyUsd;
}

/** Whether a plan can be bought on this interval. */
export function offersInterval(plan: Plan, interval: BillingInterval): boolean {
  return intervalPrice(plan, interval) != null;
}

/** Price for an interval, falling back to yearly when that interval is not offered. */
export function planPrice(plan: Plan, interval: BillingInterval, currency: Currency = "USD"): number {
  return intervalPrice(plan, interval, currency) ?? intervalPrice(plan, "yearly", currency) ?? 0;
}

/** Whole-percent saving of an interval compared with paying monthly for the same time. */
export function savingPercent(plan: Plan, interval: BillingInterval): number | null {
  const monthly = plan.priceMonthlyUsd;
  const price = intervalPrice(plan, interval);
  if (!monthly || price == null || interval === "monthly") return null;
  const atMonthlyRate = monthly * INTERVAL_MONTHS[interval];
  const saving = Math.round(((atMonthlyRate - price) / atMonthlyRate) * 100);
  return saving > 0 ? saving : null;
}

/** Best saving per interval across plans, for the toggle badges. */
export function bestSavings(plans: Plan[]): Partial<Record<BillingInterval, number>> {
  const out: Partial<Record<BillingInterval, number>> = {};
  for (const interval of BILLING_INTERVALS) {
    const best = Math.max(0, ...plans.map((p) => savingPercent(p, interval) ?? 0));
    if (best > 0) out[interval] = best;
  }
  return out;
}
