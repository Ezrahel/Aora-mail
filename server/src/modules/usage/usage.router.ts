import { Router, Request, Response, NextFunction } from 'express';
import { authMiddleware, loadUserMiddleware, requireAuth } from '../../common/middleware/auth';
import { createRateLimiter } from '../../common/middleware/rate-limit';

import * as usageService from './usage.service';

// Each sync reads every mailbox of the org from the mail server.
const syncLimiter = createRateLimiter({ windowMs: 60_000, max: 3, message: 'Usage was refreshed recently. Please wait a minute.' });

export const usageRouter = Router();
usageRouter.use(authMiddleware, loadUserMiddleware, requireAuth);

usageRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const usage = await usageService.getUsage(req.organizationId!);
    res.json({ data: usage, meta: {} });
  } catch (err) { next(err); }
});

usageRouter.post('/sync', syncLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await usageService.syncUsage(req.organizationId!);
    res.json({ data: result, meta: {} });
  } catch (err) { next(err); }
});
