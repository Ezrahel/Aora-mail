import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import * as mailboxesService from './mailboxes.service';
import { authMiddleware, loadUserMiddleware, requireAuth, writesRequireManager } from '../../common/middleware/auth';
import { idParamSchema, paginationSchema } from '../../common/validation/schemas';
import * as usageService from '../usage/usage.service';

export const mailboxesRouter = Router();
mailboxesRouter.use(authMiddleware, loadUserMiddleware, requireAuth, writesRequireManager);

mailboxesRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wantsPagination = req.query.page !== undefined || req.query.limit !== undefined;
    if (!wantsPagination) {
      const data = await mailboxesService.listMailboxesUnpaginated(req.organizationId!);
      res.json({ data, meta: {} });
      return;
    }
    const { page, limit } = paginationSchema.parse(req.query);
    const { data, total } = await mailboxesService.listMailboxes(req.organizationId!, { page, limit });
    res.json({ data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) { next(err); }
});

const createSchema = z.object({
  localPart: z.string().min(1).max(64),
  domainId: idParamSchema,
  password: z.string().min(1, 'Password is required').max(128),
  displayName: z.string().max(100).optional(),
  // Accepted for compatibility but ignored: quota always comes from the plan.
  quotaBytes: z.number().optional(),
});

mailboxesRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = createSchema.parse(req.body);
    const mailbox = await mailboxesService.createMailbox(req.organizationId!, req.user!.id, body, req.requestId);
    res.status(201).json({ data: mailbox, message: 'Mailbox created and ready to use.', meta: {} });
  } catch (err) { next(err); }
});

mailboxesRouter.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const mailbox = await mailboxesService.getMailbox(idParamSchema.parse(req.params.id), req.organizationId!);
    res.json({ data: mailbox, meta: {} });
  } catch (err) { next(err); }
});

mailboxesRouter.get('/:id/connection', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const details = await mailboxesService.getConnectionDetails(idParamSchema.parse(req.params.id), req.organizationId!);
    res.json({ data: details, meta: {} });
  } catch (err) { next(err); }
});

mailboxesRouter.patch('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = z.object({
      displayName: z.string().trim().max(100).optional(),
      quotaBytes: z.number().int().positive().optional(),
      sendLimitPerHour: z.number().int().optional(),
    }).strict().parse(req.body);
    const updated = await mailboxesService.updateMailbox(idParamSchema.parse(req.params.id), req.organizationId!, req.user!.id, body);
    res.json({ data: updated, message: 'Mailbox updated.', meta: {} });
  } catch (err) { next(err); }
});

mailboxesRouter.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { confirm } = z.object({ confirm: z.string().max(320).optional() }).parse(req.body ?? {});
    await mailboxesService.deleteMailbox(idParamSchema.parse(req.params.id), req.organizationId!, req.user!.id, confirm, req.requestId);
    res.json({ data: { success: true }, message: 'Mailbox deleted.', meta: {} });
  } catch (err) { next(err); }
});

mailboxesRouter.post('/:id/suspend', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const mailbox = await mailboxesService.suspendMailbox(idParamSchema.parse(req.params.id), req.organizationId!, req.user!.id);
    res.json({ data: mailbox, message: 'Sign-in disabled. Incoming email is still received.', meta: {} });
  } catch (err) { next(err); }
});

mailboxesRouter.post('/:id/unsuspend', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const mailbox = await mailboxesService.unsuspendMailbox(idParamSchema.parse(req.params.id), req.organizationId!, req.user!.id);
    res.json({ data: mailbox, message: 'Mailbox reactivated.', meta: {} });
  } catch (err) { next(err); }
});

mailboxesRouter.post('/:id/reset-password', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { password } = z.object({ password: z.string().max(128).optional() }).parse(req.body ?? {});
    const result = await mailboxesService.resetMailboxPassword(idParamSchema.parse(req.params.id), req.organizationId!, req.user!.id, password || undefined);
    res.json({ data: result, message: result.temporaryPassword ? 'Password reset. Copy it now — it will not be shown again.' : 'Password changed.', meta: {} });
  } catch (err) { next(err); }
});

mailboxesRouter.post('/:id/retry', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { password } = z.object({ password: z.string().min(1).max(128) }).parse(req.body ?? {});
    const mailbox = await mailboxesService.retryMailbox(idParamSchema.parse(req.params.id), req.organizationId!, req.user!.id, password);
    res.json({ data: mailbox, message: 'Mailbox created and ready to use.', meta: {} });
  } catch (err) { next(err); }
});

mailboxesRouter.post('/:id/refresh-usage', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const mailbox = await usageService.refreshMailboxUsage(idParamSchema.parse(req.params.id), req.organizationId!);
    res.json({ data: mailbox, meta: {} });
  } catch (err) { next(err); }
});
