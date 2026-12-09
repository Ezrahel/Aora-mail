import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authMiddleware, loadUserMiddleware, requireAuth, writesRequireManager } from '../../common/middleware/auth';
import { idParamSchema } from '../../common/validation/schemas';
import * as forwardersService from './forwarders.service';

export const forwardersRouter = Router();
forwardersRouter.use(authMiddleware, loadUserMiddleware, requireAuth, writesRequireManager);

/** Accepts `destinations: string[]` or the legacy comma-separated `destination`. */
const destinationsField = z.union([z.array(z.string()), z.string()]).transform((v) => (Array.isArray(v) ? v : v.split(/[,;\s]+/)).map((s) => s.trim()).filter(Boolean));

forwardersRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const domainId = req.query.domainId !== undefined ? idParamSchema.parse(req.query.domainId) : undefined;
    const data = await forwardersService.listForwarders(req.organizationId!, domainId);
    res.json({ data, meta: {} });
  } catch (err) { next(err); }
});

forwardersRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = z.object({
      domainId: idParamSchema,
      source: z.string().min(1).max(64),
      destinations: destinationsField.optional(),
      destination: destinationsField.optional(),
      keepCopy: z.boolean().optional(),
    }).parse(req.body);
    const destinations = body.destinations ?? body.destination ?? [];
    const fwd = await forwardersService.createForwarder(req.organizationId!, req.user!.id, { domainId: body.domainId, source: body.source, destinations, keepCopy: body.keepCopy });
    res.status(201).json({ data: fwd, message: 'Address created.', meta: {} });
  } catch (err) { next(err); }
});

forwardersRouter.patch('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { destinations } = z.object({ destinations: destinationsField }).parse(req.body);
    const fwd = await forwardersService.updateForwarder(idParamSchema.parse(req.params.id), req.organizationId!, req.user!.id, destinations);
    res.json({ data: fwd, message: 'Destinations updated.', meta: {} });
  } catch (err) { next(err); }
});

forwardersRouter.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await forwardersService.deleteForwarder(idParamSchema.parse(req.params.id), req.organizationId!, req.user!.id);
    res.json({ data: { success: true }, message: 'Address removed.', meta: {} });
  } catch (err) { next(err); }
});
