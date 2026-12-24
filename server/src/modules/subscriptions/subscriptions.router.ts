import { Router, Request, Response, NextFunction } from 'express';
import * as subsService from './subscriptions.service';
import { authMiddleware, loadUserMiddleware, requireAuth } from '../../common/middleware/auth';
import { paginationSchema } from '../../common/validation/schemas';
import { isSupportedCurrency } from '../payments/bachs.service';

export const subscriptionsRouter = Router();
subscriptionsRouter.use(authMiddleware, loadUserMiddleware, requireAuth);

subscriptionsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const sub = await subsService.getSubscription(req.organizationId!);
    res.json({ data: sub, meta: {} });
  } catch (err) { next(err); }
});

// Frontend also calls /subscription (singular) — support both mounted paths
subscriptionsRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { planId } = req.body as { planId: string };
    if (!planId) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'planId is required.' } });
      return;
    }
    const sub = await subsService.selectPlan(req.organizationId!, req.user!.id, planId);
    res.status(201).json({ data: sub, message: 'Subscription activated.', meta: {} });
  } catch (err) { next(err); }
});

subscriptionsRouter.post('/checkout', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { planId, currency = 'USD', interval: rawInterval } = req.body as { planId?: string; currency?: unknown; interval?: unknown };
    const interval = subsService.parseBillingInterval(rawInterval);
    if (!planId || !isSupportedCurrency(currency) || !interval) { res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Choose a plan, a USD or NGN currency, and monthly, 6-month or yearly billing.' } }); return; }
    const result = await subsService.initiateBachsCheckout(req.organizationId!, req.user!.id, planId, currency, interval);
    res.json({ data: result, meta: {} });
  } catch (err) { next(err); }
});

// Price of each plan for this organization right now: renewal, prorated upgrade
// or scheduled downgrade. Includes the extra-domain add-on on plans that offer it.
subscriptionsRouter.get('/quotes', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const interval = subsService.parseBillingInterval(req.query.interval);
    const domains = req.query.domains === undefined ? 1 : Number(req.query.domains);
    if (!interval || !Number.isInteger(domains)) { res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Choose monthly, 6-month or yearly billing and a whole number of domains.' } }); return; }
    res.json({ data: await subsService.getQuotes(req.organizationId!, interval, domains), meta: {} });
  } catch (err) { next(err); }
});

subscriptionsRouter.post('/addons/domains', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { quantity, currency = 'USD' } = req.body as { quantity?: unknown; currency?: unknown };
    if (!Number.isInteger(quantity) || !isSupportedCurrency(currency)) { res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Choose how many extra domains to add, paid in USD or NGN.' } }); return; }
    const result = await subsService.initiateDomainAddonCheckout(req.organizationId!, req.user!.id, quantity as number, currency);
    res.json({ data: result, meta: {} });
  } catch (err) { next(err); }
});

// Paid plans can't be cancelled; only a scheduled change that hasn't started can be, for account credit.
subscriptionsRouter.post('/scheduled-change/cancel', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await subsService.cancelScheduledChange(req.organizationId!, req.user!.id);
    res.json({ data: result, message: 'Scheduled plan change cancelled.', meta: {} });
  } catch (err) { next(err); }
});

export const invoicesRouter = Router();
invoicesRouter.use(authMiddleware, loadUserMiddleware, requireAuth);

invoicesRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query as any);
    const wantsPagination = req.query.page !== undefined;
    const { prisma } = await import('../../lib/prisma');
    if (!wantsPagination) {
      // For billing/invoices list expected by frontend: return array
      const invoices = await prisma.invoice.findMany({ where: { organizationId: req.organizationId! }, orderBy: { createdAt: 'desc' } });
      const mapped = invoices.map(subsService.toPublicInvoice);
      res.json({ data: mapped, meta: {} });
      return;
    }
    const { data, total } = await subsService.listInvoices(req.organizationId!, { page, limit });
    res.json({ data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) { next(err); }
});
