jest.mock('../../src/lib/prisma', () => {
  const { fakePrisma } = jest.requireActual('../helpers/fake-prisma');
  return { prisma: fakePrisma, default: fakePrisma };
});
jest.mock('../../src/modules/subscriptions/lifecycle.service', () => ({ onSubscriptionActivated: jest.fn(async () => undefined) }));

import crypto from 'crypto';
import request from 'supertest';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { fakePrisma } from '../helpers/fake-prisma';
import { getEntitlements } from '../../src/modules/plans/plans.service';
import { applyCredit, applyPaidCheckout, applyScheduledChanges, cancelScheduledChange, domainAddonPrice, quoteDomainAddon, quotePlan, recordPaidCheckout, type SubLike } from '../../src/modules/subscriptions/plan-changes';
import { initiateBachsCheckout, toPublicSubscription } from '../../src/modules/subscriptions/subscriptions.service';

const BASE = { mailboxQuotaGb: 5, aliasesAllowed: true, forwardingAllowed: true, migrationIncluded: false, sendLimitPerHour: 100, isActive: true };
const STARTER = { ...BASE, id: 'plan_starter', name: 'Starter', slug: 'starter', annualPrice: 599, monthlyPrice: 70, semiannualPrice: 349, maxMailboxes: 1, maxDomains: 1 };
const BUSINESS = { ...BASE, id: 'plan_business', name: 'Business', slug: 'business', annualPrice: 1299, monthlyPrice: 120, semiannualPrice: 699, maxMailboxes: 5, maxDomains: 2 };
const PRO = { ...BASE, id: 'plan_pro', name: 'Pro', slug: 'pro', annualPrice: 1999, monthlyPrice: 199, semiannualPrice: 1099, maxMailboxes: 10, maxDomains: 5 };

const NOW = new Date('2026-06-01T00:00:00Z');
const daysFromNow = (days: number): Date => new Date(NOW.getTime() + days * 86_400_000);

function sub(plan: typeof STARTER, overrides: Partial<SubLike> = {}): SubLike {
  return { planId: plan.id, plan, status: 'active', billingInterval: 'yearly', currentPeriodEnd: daysFromNow(243), extraDomains: 0, pendingPlanId: null, pendingChangeAt: null, ...overrides };
}
const usage = { domains: 1, mailboxes: 1 };

describe('upgrading a running plan', () => {
  it('charges only the daily price difference for the days left and keeps the renewal date', () => {
    const current = sub(STARTER);
    const q = quotePlan({ plan: BUSINESS, interval: 'monthly', sub: current, now: NOW, usage });
    // ($12.99 − $5.99) × 243/365 = $4.66. The requested monthly interval is ignored: the plan stays yearly.
    expect(q).toMatchObject({ kind: 'upgrade', amountCents: 466, interval: 'yearly', effectiveAt: NOW, periodEnd: current.currentPeriodEnd });
  });

  it('never charges less than the $1 minimum', () => {
    const q = quotePlan({ plan: BUSINESS, interval: 'yearly', sub: sub(STARTER, { currentPeriodEnd: daysFromNow(3) }), now: NOW, usage });
    expect(q.amountCents).toBe(100);
  });

  it('cannot be gamed by picking a cheap interval (the old loophole)', () => {
    // Starter yearly with 11 months left buying Pro monthly used to cost $1.99 for ~12 months of Pro.
    const q = quotePlan({ plan: PRO, interval: 'monthly', sub: sub(STARTER, { currentPeriodEnd: daysFromNow(335) }), now: NOW, usage });
    expect(q.amountCents).toBe(Math.round(((1999 - 599) * 335) / 365)); // $12.85
  });
});

describe('downgrading a running plan', () => {
  it('prepays the next period on the lower plan, starting when the current one ends', () => {
    const current = sub(PRO);
    const q = quotePlan({ plan: STARTER, interval: 'monthly', sub: current, now: NOW, usage: { domains: 3, mailboxes: 2 } });
    expect(q).toMatchObject({ kind: 'downgrade', amountCents: 70, interval: 'monthly', effectiveAt: current.currentPeriodEnd });
    expect(q.warnings).toHaveLength(2);
  });
});

describe('renewing', () => {
  it('renews a Pro plan with the extra domains still in use, at the add-on price for the interval', () => {
    const current = sub(PRO, { extraDomains: 3 });
    const q = quotePlan({ plan: PRO, interval: 'yearly', sub: current, now: NOW, usage: { domains: 7, mailboxes: 1 } });
    // 7 domains in use, 5 included → 2 of the 3 extras are renewed.
    expect(q).toMatchObject({ kind: 'renew', extraDomains: 2, amountCents: 1999 + 2 * 150 });
    expect(domainAddonPrice('monthly')).toBe(13);
    expect(domainAddonPrice('semiannual')).toBe(75);
  });

  it('is blocked while a downgrade is scheduled', () => {
    const current = sub(PRO, { pendingPlanId: STARTER.id, pendingChangeAt: daysFromNow(243) });
    const q = quotePlan({ plan: PRO, interval: 'yearly', sub: current, now: NOW, usage, pendingPlanName: 'Starter' });
    expect(q.blockedReason).toMatch(/switch to Starter is scheduled/);
  });

  it('starts today when there is no running plan', () => {
    const q = quotePlan({ plan: STARTER, interval: 'yearly', sub: null, now: NOW, usage });
    expect(q).toMatchObject({ kind: 'new', amountCents: 599, effectiveAt: NOW });
  });
});

describe('extra domains', () => {
  it('cost $1.50 a year each, pro rata to the renewal date, on Pro only', () => {
    expect(quoteDomainAddon(sub(PRO, { currentPeriodEnd: daysFromNow(182.5) }), 2, NOW)).toMatchObject({ amountCents: 150 });
    expect(quoteDomainAddon(sub(PRO, { currentPeriodEnd: daysFromNow(10) }), 1, NOW).amountCents).toBe(100);
    expect(quoteDomainAddon(sub(BUSINESS), 1, NOW).blockedReason).toMatch(/Pro plan/);
    expect(quoteDomainAddon(null, 1, NOW).blockedReason).toMatch(/active plan/);
    expect(quoteDomainAddon(sub(PRO), 0, NOW).blockedReason).toMatch(/between 1 and/);
  });

  it('raise the domain limit', () => {
    expect(getEntitlements(PRO, 3).maxDomains).toBe(8);
    expect(getEntitlements(PRO).maxDomains).toBe(5);
  });

  it('are included in the renewal price shown to the customer', () => {
    const pub = toPublicSubscription({ id: 's', planId: PRO.id, status: 'active', billingInterval: 'yearly', currentPeriodStart: null, currentPeriodEnd: null, extraDomains: 2, plan: PRO }) as { priceUsd: number; extraDomains: number };
    expect(pub).toMatchObject({ priceUsd: 22.99, extraDomains: 2 });
  });
});

describe('applying paid checkouts', () => {
  beforeEach(() => {
    fakePrisma.reset();
    fakePrisma.tables.plan.push({ ...STARTER }, { ...BUSINESS }, { ...PRO });
  });

  function seedSub(plan: typeof STARTER, overrides: Record<string, unknown> = {}): Record<string, any> {
    const row = { id: 's1', organizationId: 'o1', planId: plan.id, status: 'active', billingInterval: 'yearly', currentPeriodStart: daysFromNow(-122), currentPeriodEnd: daysFromNow(243), extraDomains: 0, pendingPlanId: null, pendingBillingInterval: null, pendingChangeAt: null, createdAt: NOW, ...overrides };
    fakePrisma.tables.subscription.push(row);
    return row;
  }

  it('schedules a paid downgrade and starts it on the renewal date', async () => {
    const row = seedSub(PRO, { extraDomains: 2 });
    const end = row.currentPeriodEnd as Date;
    const applied = await applyPaidCheckout('o1', { kind: 'downgrade', planId: STARTER.id, interval: 'monthly' }, NOW);
    expect(applied?.description).toBe(`Starter plan — monthly, from ${end.toISOString().slice(0, 10)}`);
    expect(row).toMatchObject({ planId: PRO.id, pendingPlanId: STARTER.id, pendingBillingInterval: 'monthly', pendingChangeAt: end });
    expect((row.currentPeriodEnd as Date).getTime()).toBeGreaterThan(end.getTime());

    expect(await applyScheduledChanges(NOW)).toEqual([]);
    expect(await applyScheduledChanges(new Date(end.getTime() + 1000))).toEqual(['o1']);
    expect(row).toMatchObject({ planId: STARTER.id, billingInterval: 'monthly', extraDomains: 0, pendingPlanId: null, pendingChangeAt: null });
  });

  it('adds bought extra domains to the subscription', async () => {
    const row = seedSub(PRO, { extraDomains: 1 });
    const applied = await applyPaidCheckout('o1', { kind: 'domain_addon', quantity: 2, planId: PRO.id }, NOW);
    expect(row.extraDomains).toBe(3);
    expect(applied?.description).toMatch(/^2 extra domains, prorated to /);
  });

  it('upgrades through the verified Bachs webhook without moving the renewal date', async () => {
    const row = seedSub(STARTER);
    const end = (row.currentPeriodEnd as Date).getTime();
    fakePrisma.tables.payment.push({ id: 'p1', organizationId: 'o1', amount: 466, currency: 'USD', status: 'pending', providerReference: 'ref_up', metadata: { kind: 'upgrade', planId: BUSINESS.id, interval: 'yearly', fromPlanId: STARTER.id } });
    const raw = JSON.stringify({ id: 'evt_up', type: 'collection.succeeded', data: { reference: 'ref_up', amount: '4.66', currency: 'USD' } });
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = crypto.createHmac('sha256', env.BACHS_WEBHOOK_SECRET).update(`${ts}.${raw}`).digest('hex');
    const res = await request(createApp()).post('/api/webhooks/bachs').set('Content-Type', 'application/json').set('x-bachs-timestamp', ts).set('x-bachs-signature', sig).send(raw);
    expect(res.status).toBe(200);
    expect(row.planId).toBe(BUSINESS.id);
    expect((row.currentPeriodEnd as Date).getTime()).toBe(end);
    expect(fakePrisma.tables.invoice[0].description).toMatch(/^Upgrade to Business — prorated to /);
  });
});

describe('account credit', () => {
  it('pays first, keeping any cash part at or above the $1 minimum', () => {
    expect(applyCredit(466, 1000)).toEqual({ creditAppliedCents: 466, dueCents: 0 });
    expect(applyCredit(466, 400)).toEqual({ creditAppliedCents: 366, dueCents: 100 });
    expect(applyCredit(2000, 500)).toEqual({ creditAppliedCents: 500, dueCents: 1500 });
    expect(applyCredit(70, 50)).toEqual({ creditAppliedCents: 0, dueCents: 70 });
    expect(applyCredit(599, 0)).toEqual({ creditAppliedCents: 0, dueCents: 599 });
  });
});

describe('cancelling a scheduled change', () => {
  const END = daysFromNow(243);

  beforeEach(() => {
    fakePrisma.reset();
    fakePrisma.tables.plan.push({ ...STARTER }, { ...BUSINESS }, { ...PRO });
    fakePrisma.tables.organization.push({ id: 'o1', name: 'Acme', slug: 'acme', ownerId: 'u1', billingCreditCents: 25 });
    fakePrisma.tables.user.push({ id: 'u1', email: 'owner@acme.test', name: 'Owner' });
  });

  it('records what the downgrade was paid with, cash plus credit', async () => {
    fakePrisma.tables.subscription.push({ id: 's1', organizationId: 'o1', planId: PRO.id, status: 'active', billingInterval: 'yearly', currentPeriodEnd: END, extraDomains: 0, createdAt: NOW });
    await applyPaidCheckout('o1', { kind: 'downgrade', planId: STARTER.id, interval: 'monthly', usdCents: 50, creditCents: 20 }, NOW);
    expect(fakePrisma.tables.subscription[0].pendingAmountCents).toBe(70);
  });

  it('keeps the current plan, restores the renewal date and turns the payment into credit', async () => {
    const row = { id: 's1', organizationId: 'o1', planId: PRO.id, status: 'active', billingInterval: 'yearly', currentPeriodEnd: addMonth(END), extraDomains: 0, pendingPlanId: STARTER.id, pendingBillingInterval: 'monthly', pendingChangeAt: END, pendingAmountCents: 70, createdAt: NOW };
    fakePrisma.tables.subscription.push(row);
    const result = await cancelScheduledChange('o1', 'u1', NOW);
    expect(result).toEqual({ creditCents: 70, balanceCents: 95, periodEnd: END });
    expect(row).toMatchObject({ planId: PRO.id, currentPeriodEnd: END, pendingPlanId: null, pendingChangeAt: null, pendingAmountCents: 0 });
    expect(fakePrisma.tables.organization[0].billingCreditCents).toBe(95);
    await expect(cancelScheduledChange('o1', 'u1', NOW)).rejects.toThrow(/no scheduled plan change/);
  });

  it('is refused once the change has started', async () => {
    fakePrisma.tables.subscription.push({ id: 's1', organizationId: 'o1', planId: PRO.id, status: 'active', currentPeriodEnd: addMonth(END), pendingPlanId: STARTER.id, pendingChangeAt: END, pendingAmountCents: 70, createdAt: NOW });
    await expect(cancelScheduledChange('o1', 'u1', new Date(END.getTime() + 1000))).rejects.toThrow(/already started/);
  });

  it('spends credit when a purchase is recorded', async () => {
    fakePrisma.tables.subscription.push({ id: 's1', organizationId: 'o1', planId: PRO.id, status: 'active', currentPeriodEnd: END, createdAt: NOW });
    await recordPaidCheckout('o1', { subscriptionId: 's1', planId: PRO.id, interval: 'yearly', description: '1 extra domain' }, { amount: 100, currency: 'USD' }, { kind: 'domain_addon', creditCents: 20 });
    expect(fakePrisma.tables.organization[0].billingCreditCents).toBe(5);
    expect(fakePrisma.tables.invoice[0].description).toBe('1 extra domain ($0.20 credit applied)');
  });

  it('applies a purchase immediately, with no payment page, when credit covers it', async () => {
    fakePrisma.tables.organization[0].billingCreditCents = 2000;
    const row = { id: 's1', organizationId: 'o1', planId: STARTER.id, status: 'active', billingInterval: 'yearly', currentPeriodEnd: new Date(Date.now() + 200 * 86_400_000), extraDomains: 0, createdAt: NOW };
    fakePrisma.tables.subscription.push(row);
    const result = await initiateBachsCheckout('o1', 'u1', BUSINESS.id, 'USD', 'yearly');
    expect(result).toMatchObject({ checkoutUrl: null, paidWithCredit: true, kind: 'upgrade' });
    expect(row.planId).toBe(BUSINESS.id);
    expect(fakePrisma.tables.organization[0].billingCreditCents).toBeLessThan(2000);
    expect(fakePrisma.tables.invoice[0]).toMatchObject({ amount: 0, currency: 'USD' });
    expect(fakePrisma.tables.payment).toHaveLength(0);
  });
});

function addMonth(d: Date): Date {
  return new Date(d.getTime() + 31 * 86_400_000);
}
