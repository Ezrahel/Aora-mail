import { Router, Request, Response, NextFunction } from 'express';
import { prisma } from '../../lib/prisma';
import { verifyWebhook } from '../payments/bachs.service';
import { createAuditLog } from '../audit/audit.service';
import { onSubscriptionActivated } from '../subscriptions/lifecycle.service';
import { applyPaidCheckout, recordPaidCheckout, type CheckoutMeta } from '../subscriptions/plan-changes';

export const webhooksRouter = Router();

/**
 * True when a collection.succeeded event paid exactly what we asked for.
 * Bachs reports amounts as decimal strings: `amount`/`currency` is what the
 * customer paid (they may switch currency on the checkout page) and
 * `settlement_amount`/`settlement_currency` is what we receive. Whichever pair
 * is in the currency we charged must equal the charge — or, when the customer
 * switched currency, the price we offered in that currency (currencyOptions).
 */
export function paidInFull(data: Record<string, unknown>, payment: { amount: number; currency: string; metadata?: unknown }): boolean {
  const expected = new Map<string, number>([[payment.currency.toUpperCase(), payment.amount]]);
  const offered = ((payment.metadata as Record<string, unknown> | null)?.currencyOptions ?? {}) as Record<string, unknown>;
  for (const [code, amount] of Object.entries(offered)) {
    if (typeof amount === 'string' && Number.isFinite(Number(amount))) expected.set(code.toUpperCase(), Math.round(Number(amount) * 100));
  }
  const pairs: Array<[unknown, unknown]> = [
    [data.amount, data.currency],
    [data.settlement_amount, data.settlement_currency],
  ];
  return pairs.some(([amount, currency]) =>
    typeof currency === 'string' && expected.has(currency.toUpperCase())
    && amount !== undefined && amount !== null && Math.round(Number(amount) * 100) === expected.get(currency.toUpperCase()));
}

/** Bachs webhooks are the only authority for activating paid service. */
webhooksRouter.post('/bachs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rawBody = (req as unknown as { rawBody?: string }).rawBody ?? '';
    const signature = req.header('x-bachs-signature-v2') ?? req.header('x-bachs-signature');
    if (!verifyWebhook(rawBody, req.header('x-bachs-timestamp'), signature)) {
      res.status(401).json({ error: { code: 'WEBHOOK_SIGNATURE_INVALID', message: 'Invalid webhook signature.' } }); return;
    }
    const event = req.body as { id?: string; type?: string; data?: Record<string, unknown> };
    if (!event.id || !event.type) { res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Malformed webhook.' } }); return; }
    const prior = await prisma.webhookEvent.findUnique({ where: { providerEventId: event.id } });
    if (prior?.processed) { res.status(200).json({ received: true, duplicate: true }); return; }
    await prisma.webhookEvent.upsert({ where: { providerEventId: event.id }, update: {}, create: { provider: 'bachs', providerEventId: event.id, eventType: event.type, payload: event as object } });
    const reference = String(event.data?.reference ?? event.data?.merchant_reference ?? '');
    const payment = reference ? await prisma.payment.findUnique({ where: { providerReference: reference } }) : null;
    if (event.type === 'collection.succeeded' && payment) {
      if (!paidInFull(event.data ?? {}, payment)) {
        await prisma.payment.update({ where: { id: payment.id }, data: { status: 'failed' } });
        await createAuditLog({ action: 'PAYMENT_FAILED', organizationId: payment.organizationId, metadata: { reference, reason: 'amount_or_currency_mismatch' } });
      } else if (payment.status !== 'success') {
        await prisma.payment.update({ where: { id: payment.id }, data: { status: 'success', verified: true } });
        const meta = (payment.metadata as CheckoutMeta | null) ?? {};
        // New plan, renewal, prorated upgrade, scheduled downgrade or extra domains.
        const applied = await applyPaidCheckout(payment.organizationId, meta);
        if (applied) {
          // Spends any account credit the purchase used, and writes the invoice and audit entry.
          await recordPaidCheckout(payment.organizationId, applied, payment, meta, reference);
          // Activation is driven only by this verified webhook, never by the browser's redirect.
          // It runs in the background (errors are recorded as retryable jobs) so the webhook answers promptly.
          void onSubscriptionActivated(payment.organizationId);
        }
      }
    } else if ((event.type === 'collection.failed' || event.type === 'collection.underpaid') && payment) {
      await prisma.payment.update({ where: { id: payment.id }, data: { status: 'failed' } });
      await createAuditLog({ action: 'PAYMENT_FAILED', organizationId: payment.organizationId, metadata: { reference, event: event.type } });
    }
    await prisma.webhookEvent.update({ where: { providerEventId: event.id }, data: { processed: true } });
    res.status(200).json({ received: true });
  } catch (error) { next(error); }
});
