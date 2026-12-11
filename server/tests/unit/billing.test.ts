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
import { formatAmount, minorUnitsFor } from '../../src/modules/payments/bachs.service';
import { paidInFull } from '../../src/modules/webhooks/webhooks.router';
import { toPublicPlan } from '../../src/modules/plans/plans.service';
import { addBillingPeriod, toPublicSubscription } from '../../src/modules/subscriptions/subscriptions.service';

const STARTER = { id: 'plan_starter', name: 'Starter', slug: 'starter', annualPrice: 599, monthlyPrice: 70, semiannualPrice: 349, maxMailboxes: 1, mailboxQuotaGb: 5, maxDomains: 1, aliasesAllowed: false, forwardingAllowed: false, migrationIncluded: false, sendLimitPerHour: 100, isActive: true };

describe('prices', () => {
  it('are charged in USD cents as listed', () => {
    expect(formatAmount(minorUnitsFor(599, 'USD'))).toBe('5.99');
    expect(formatAmount(minorUnitsFor(70, 'USD'))).toBe('0.70');
    expect(formatAmount(minorUnitsFor(199, 'USD'))).toBe('1.99');
  });

  it('refuse NGN when no exchange rate is configured, and convert to whole naira when one is', () => {
    const before = env.USD_NGN_RATE;
    env.USD_NGN_RATE = 0;
    expect(() => minorUnitsFor(599, 'NGN')).toThrow(/not available/);
    env.USD_NGN_RATE = 1550;
    expect(minorUnitsFor(599, 'NGN')).toBe(928_500); // ₦9,284.50 → ₦9,285
    env.USD_NGN_RATE = before;
  });

  it('are published per interval in USD', () => {
    expect(toPublicPlan(STARTER)).toMatchObject({ currency: 'USD', priceYearlyUsd: 5.99, priceSemiannualUsd: 3.49, priceMonthlyUsd: 0.7 });
  });
});

describe('billing periods', () => {
  it('adds a month or a year, clamping month ends', () => {
    expect(addBillingPeriod(new Date('2026-01-31T10:00:00Z'), 'monthly').toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(addBillingPeriod(new Date('2026-03-15T10:00:00Z'), 'monthly').toISOString()).toBe('2026-04-15T10:00:00.000Z');
    expect(addBillingPeriod(new Date('2026-12-10T10:00:00Z'), 'monthly').toISOString()).toBe('2027-01-10T10:00:00.000Z');
    expect(addBillingPeriod(new Date('2026-12-10T10:00:00Z'), 'yearly').toISOString()).toBe('2027-12-10T10:00:00.000Z');
    expect(addBillingPeriod(new Date('2026-12-10T10:00:00Z'), 'semiannual').toISOString()).toBe('2027-06-10T10:00:00.000Z');
    expect(addBillingPeriod(new Date('2026-08-31T10:00:00Z'), 'semiannual').toISOString()).toBe('2027-02-28T10:00:00.000Z');
    expect(addBillingPeriod(new Date('2028-02-29T10:00:00Z'), 'yearly').toISOString()).toBe('2029-02-28T10:00:00.000Z');
  });

  it('shows the monthly price for a monthly subscription', () => {
    const sub = toPublicSubscription({ id: 's1', planId: STARTER.id, status: 'active', billingInterval: 'monthly', currentPeriodStart: null, currentPeriodEnd: null, plan: STARTER });
    expect(sub).toMatchObject({ billingInterval: 'monthly', priceUsd: 0.7, currency: 'USD' });
  });
});

describe('paidInFull', () => {
  const charge = { amount: 599, currency: 'USD' };
  it('accepts the customer amount when they paid in our currency', () => {
    expect(paidInFull({ amount: '5.99', currency: 'USD' }, charge)).toBe(true);
  });
  it('accepts the settlement amount when the customer switched currency at checkout', () => {
    expect(paidInFull({ amount: '9285.00', currency: 'NGN', settlement_amount: '5.99', settlement_currency: 'USD' }, charge)).toBe(true);
  });
  it('accepts a currency the customer switched to, at the price we offered', () => {
    const offered = { ...charge, metadata: { currencyOptions: { NGN: '9285.00' } } };
    expect(paidInFull({ amount: '9285.00', currency: 'NGN' }, offered)).toBe(true);
    expect(paidInFull({ amount: '9000.00', currency: 'NGN' }, offered)).toBe(false);
  });
  it('rejects short payments, other currencies and missing amounts', () => {
    expect(paidInFull({ amount: '5.98', currency: 'USD' }, charge)).toBe(false);
    expect(paidInFull({ amount: '9285.00', currency: 'NGN' }, charge)).toBe(false);
    expect(paidInFull({ currency: 'USD' }, charge)).toBe(false);
    expect(paidInFull({ amount: '9285.00', currency: 'NGN', settlement_amount: '5.50', settlement_currency: 'USD' }, charge)).toBe(false);
  });
});

describe('createCheckout request', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; env.BACHS_API_KEY = ''; });

  it('refuses early with a clear message when the return address is localhost', async () => {
    env.BACHS_API_KEY = 'sk_sandbox_test';
    const before = env.PAYMENT_RETURN_URL;
    env.PAYMENT_RETURN_URL = 'http://localhost:3000';
    const { createCheckout } = await import('../../src/modules/payments/bachs.service');
    await expect(createCheckout({ email: 'a@b.co', name: 'Ada', amount: '5.99', currency: 'USD', reference: 'r', metadata: {}, idempotencyKey: 'k' }))
      .rejects.toThrow(/PAYMENT_RETURN_URL/);
    env.PAYMENT_RETURN_URL = before;
  });

  it('posts a raw-amount checkout session as documented by Bachs', async () => {
    env.BACHS_API_KEY = 'sk_sandbox_test';
    env.PAYMENT_RETURN_URL = 'https://joinaoramail.com';
    const calls: Array<{ url: string; init: RequestInit }> = [];
    global.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ checkout_id: 'chk_1', checkout_url: 'https://sandbox-checkout.bachs.io/c/x', status: 'open' }), { status: 201 });
    }) as unknown as typeof fetch;
    const { createCheckout } = await import('../../src/modules/payments/bachs.service');
    const res = await createCheckout({ email: 'a@b.co', name: 'Ada', amount: '5.99', currency: 'USD', reference: 'ref1', metadata: { planId: 'p' }, idempotencyKey: 'k1', currencyOptions: { NGN: '9285.00' } });

    expect(res).toEqual({ checkoutUrl: 'https://sandbox-checkout.bachs.io/c/x', checkoutId: 'chk_1' });
    expect(calls[0].url).toBe('https://sandbox-api.bachs.io/v1/checkout-sessions');
    expect((calls[0].init.headers as Record<string, string>)['Idempotency-Key']).toBe('k1');
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({
      pricing: { price_type: 'fixed', currency: 'USD', amount: '5.99', currency_options: { NGN: '9285.00' } },
      customer: { email: 'a@b.co', name: 'Ada' },
      reference: 'ref1',
      metadata: { planId: 'p' },
    });
  });
});

describe('Bachs webhook', () => {
  const app = createApp();

  function signed(body: object): { raw: string; ts: string; sig: string } {
    const raw = JSON.stringify(body);
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = crypto.createHmac('sha256', env.BACHS_WEBHOOK_SECRET).update(`${ts}.${raw}`).digest('hex');
    return { raw, ts, sig };
  }

  beforeEach(() => {
    fakePrisma.reset();
    fakePrisma.tables.plan.push({ ...STARTER });
  });

  it.each([
    ['monthly', 70, '0.70', 'Starter plan — monthly'],
    ['semiannual', 349, '3.49', 'Starter plan — 6-month'],
    ['yearly', 599, '5.99', 'Starter plan — annual'],
  ])('activates a %s subscription for the matching period', async (interval, cents, amount, description) => {
    fakePrisma.tables.payment.push({ id: 'p1', organizationId: 'o1', amount: cents, currency: 'USD', status: 'pending', providerReference: 'ref1', metadata: { planId: STARTER.id, interval } });
    const { raw, ts, sig } = signed({ id: `evt_${interval}`, type: 'collection.succeeded', data: { reference: 'ref1', amount, currency: 'USD' } });
    const res = await request(app).post('/api/webhooks/bachs').set('Content-Type', 'application/json').set('x-bachs-timestamp', ts).set('x-bachs-signature', sig).send(raw);
    expect(res.status).toBe(200);

    const sub = fakePrisma.tables.subscription[0];
    expect(sub).toMatchObject({ status: 'active', billingInterval: interval, planId: STARTER.id });
    const days = (sub.currentPeriodEnd.getTime() - sub.currentPeriodStart.getTime()) / 86_400_000;
    const [min, max] = { monthly: [28, 31], semiannual: [181, 184], yearly: [365, 366] }[interval as 'monthly' | 'semiannual' | 'yearly'];
    expect(days).toBeGreaterThanOrEqual(min);
    expect(days).toBeLessThanOrEqual(max);
    expect(fakePrisma.tables.invoice[0]).toMatchObject({ amount: cents, currency: 'USD', description });
  });

  it('refuses a payment whose amount does not match the plan price', async () => {
    fakePrisma.tables.payment.push({ id: 'p1', organizationId: 'o1', amount: 70, currency: 'USD', status: 'pending', providerReference: 'ref1', metadata: { planId: STARTER.id, interval: 'monthly' } });
    const { raw, ts, sig } = signed({ id: 'evt_bad', type: 'collection.succeeded', data: { reference: 'ref1', amount: '0.01', currency: 'USD' } });
    await request(app).post('/api/webhooks/bachs').set('Content-Type', 'application/json').set('x-bachs-timestamp', ts).set('x-bachs-signature', sig).send(raw);
    expect(fakePrisma.tables.subscription).toHaveLength(0);
    expect(fakePrisma.tables.payment[0].status).toBe('failed');
  });
});
