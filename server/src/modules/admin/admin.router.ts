import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authMiddleware, loadUserMiddleware, requirePlatformAdmin } from '../../common/middleware/auth';
import { createRateLimiter } from '../../common/middleware/rate-limit';
import { idParamSchema, paginationSchema } from '../../common/validation/schemas';
import { prisma } from '../../lib/prisma';
import { createAuditLog } from '../audit/audit.service';
import * as adminService from './admin.service';
import { detectOutboundIp } from '../network/outbound-ip.service';
import { retryJob } from '../provisioning/provisioning.service';
import { applyPlanLimits, setDomainSuspended } from '../domains/domains.service';
import { runLifecycle } from '../subscriptions/lifecycle.service';

/**
 * Platform administration. Every route requires a signed-in user whose
 * User.isPlatformAdmin flag is set (granted only via scripts/grant-admin).
 * There is no token or environment bypass.
 */
export const adminRouter = Router();
adminRouter.use(authMiddleware, loadUserMiddleware, requirePlatformAdmin);

const diagnosticsLimiter = createRateLimiter({ windowMs: 60_000, max: 10, message: 'Too many diagnostic requests. Try again in a minute.' });

function paged(res: Response, result: { data: unknown[]; total: number }, page: number, limit: number): void {
  res.json({ data: result.data, meta: { page, limit, total: result.total, totalPages: Math.ceil(result.total / limit) } });
}

// ── Network diagnostics ─────────────────────────────────────────

adminRouter.get('/network/outbound-ip', diagnosticsLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const report = await detectOutboundIp();
    await createAuditLog({ action: 'ADMIN_ACTION', actorId: req.user!.id, resourceType: 'Network', metadata: { op: 'outbound-ip', ip: report.outbound_ip, mailcow: report.mailcow_api.status } });
    res.setHeader('Cache-Control', 'no-store');
    res.status(report.success ? 200 : 502).json(report);
  } catch (err) { next(err); }
});

// ── Health & monitoring ─────────────────────────────────────────

adminRouter.get('/mailcow/health', diagnosticsLimiter, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ data: await adminService.getProviderHealth(), meta: {} });
  } catch (err) { next(err); }
});
// Backwards-compatible alias.
adminRouter.get('/provider-health', diagnosticsLimiter, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ data: await adminService.getProviderHealth(), meta: {} });
  } catch (err) { next(err); }
});

adminRouter.get('/mailcow/reconcile', diagnosticsLimiter, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ data: await adminService.reconcileCounts(), meta: {} });
  } catch (err) { next(err); }
});

adminRouter.get('/metrics', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ data: await adminService.getMetrics(), meta: {} });
  } catch (err) { next(err); }
});

// ── Listings ────────────────────────────────────────────────────

adminRouter.get('/organizations', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query);
    paged(res, await adminService.listOrganizations({ page, limit }), page, limit);
  } catch (err) { next(err); }
});

adminRouter.get('/customers', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query);
    paged(res, await adminService.listCustomers({ page, limit }), page, limit);
  } catch (err) { next(err); }
});

adminRouter.get('/domains', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query);
    paged(res, await adminService.listDomains({ page, limit }), page, limit);
  } catch (err) { next(err); }
});

adminRouter.get('/mailboxes', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query);
    paged(res, await adminService.listMailboxes({ page, limit }), page, limit);
  } catch (err) { next(err); }
});

adminRouter.get('/payments', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query);
    paged(res, await adminService.listPayments({ page, limit }), page, limit);
  } catch (err) { next(err); }
});

adminRouter.get('/subscriptions', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query);
    paged(res, await adminService.listSubscriptions({ page, limit }), page, limit);
  } catch (err) { next(err); }
});

adminRouter.get('/usage', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const snapshots = await prisma.usageSnapshot.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
    res.json({ data: snapshots, meta: {} });
  } catch (err) { next(err); }
});

adminRouter.get('/support-tickets', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query);
    const [data, total] = await Promise.all([
      prisma.supportTicket.findMany({ orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
      prisma.supportTicket.count(),
    ]);
    paged(res, { data, total }, page, limit);
  } catch (err) { next(err); }
});

adminRouter.get('/audit-logs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query);
    const filters = z.object({
      organizationId: idParamSchema.optional(),
      action: z.string().regex(/^[A-Z_]+$/).optional(),
    }).parse({ organizationId: req.query.organizationId, action: req.query.action });
    const where = {
      ...(filters.organizationId ? { organizationId: filters.organizationId } : {}),
      ...(filters.action ? { action: filters.action as import('@prisma/client').AuditAction } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
      prisma.auditLog.count({ where }),
    ]);
    paged(res, { data, total }, page, limit);
  } catch (err) { next(err); }
});

// ── Provisioning ────────────────────────────────────────────────

adminRouter.get('/provisioning-jobs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query);
    const status = z.enum(['queued', 'processing', 'completed', 'failed', 'retrying', 'cancelled']).optional().parse(req.query.status);
    paged(res, await adminService.listProvisioningJobs({ page, limit, status }), page, limit);
  } catch (err) { next(err); }
});

adminRouter.post('/provisioning-jobs/:id/retry', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const job = await retryJob(idParamSchema.parse(req.params.id), req.user!.id);
    res.json({ data: job, meta: {} });
  } catch (err) { next(err); }
});

// ── Domain controls ─────────────────────────────────────────────

const reasonSchema = z.object({ reason: z.string().trim().min(3).max(300) });

adminRouter.post('/domains/:id/suspend', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { reason } = reasonSchema.parse(req.body);
    const domain = await setDomainSuspended(idParamSchema.parse(req.params.id), true, req.user!.id, `admin: ${reason}`);
    res.json({ data: domain, message: 'Domain suspended. Mail for it is now rejected.', meta: {} });
  } catch (err) { next(err); }
});

adminRouter.post('/domains/:id/unsuspend', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { reason } = reasonSchema.parse(req.body);
    const domain = await setDomainSuspended(idParamSchema.parse(req.params.id), false, req.user!.id, `admin: ${reason}`);
    res.json({ data: domain, message: 'Domain reactivated.', meta: {} });
  } catch (err) { next(err); }
});

adminRouter.post('/organizations/:id/apply-plan', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const organizationId = idParamSchema.parse(req.params.id);
    const result = await applyPlanLimits(organizationId);
    await createAuditLog({ action: 'ADMIN_ACTION', actorId: req.user!.id, organizationId, metadata: { op: 'apply-plan', ...result } });
    res.json({ data: result, meta: {} });
  } catch (err) { next(err); }
});

adminRouter.post('/lifecycle/run', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const summary = await runLifecycle();
    await createAuditLog({ action: 'ADMIN_ACTION', actorId: req.user!.id, metadata: { op: 'lifecycle-run', ...summary } });
    res.json({ data: summary, meta: {} });
  } catch (err) { next(err); }
});
