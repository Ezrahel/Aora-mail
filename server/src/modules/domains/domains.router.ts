import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import * as domainsService from './domains.service';
import { authMiddleware, loadUserMiddleware, requireAuth, writesRequireManager } from '../../common/middleware/auth';
import { createDomainSchema, idParamSchema } from '../../common/validation/schemas';
import { recordKeyExplanation } from './dns-explanations';
import { checkDomain } from './domain-availability';

/** Public: the landing page and sign-up check names before an account exists. */
export const domainCheckRouter = Router();

domainCheckRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name } = z.object({ name: z.string().trim().min(1, 'Enter a domain').max(253) }).parse(req.query);
    const result = await checkDomain(name);
    res.set('Cache-Control', 'private, max-age=60');
    res.json({ data: result, meta: { requestId: req.requestId } });
  } catch (err) { next(err); }
});

export const domainsRouter = Router();
domainsRouter.use(authMiddleware, loadUserMiddleware, requireAuth, writesRequireManager);

domainsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
    if (hasPagination) {
      const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? '20'), 10) || 20));
      const { data, total } = await domainsService.listDomainsPaginated(req.organizationId!, { page, limit });
      res.json({ data, meta: { page, limit, total, totalPages: Math.ceil(total / limit), requestId: req.requestId } });
      return;
    }
    const domains = await domainsService.listDomains(req.organizationId!);
    res.json({ data: domains, meta: { requestId: req.requestId } });
  } catch (err) { next(err); }
});

domainsRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = createDomainSchema.parse(req.body);
    const domain = await domainsService.createDomain(req.organizationId!, req.user!.id, parsed.name, req.requestId);
    res.status(201).json({ data: domain, message: 'Domain added. Publish the verification record to prove you own it.', meta: { requestId: req.requestId } });
  } catch (err) { next(err); }
});

domainsRouter.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idParamSchema.parse(req.params.id);
    const domain = await domainsService.getDomain(id, req.organizationId!);
    res.json({ data: domain, meta: {} });
  } catch (err) { next(err); }
});

domainsRouter.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idParamSchema.parse(req.params.id);
    const { confirm } = z.object({ confirm: z.string().max(253).optional() }).parse(req.body ?? {});
    await domainsService.deleteDomain(id, req.organizationId!, req.user!.id, confirm, req.requestId);
    res.json({ data: { success: true }, message: 'Domain removed.', meta: {} });
  } catch (err) { next(err); }
});

domainsRouter.post('/:id/verify', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idParamSchema.parse(req.params.id);
    const { domain, message } = await domainsService.verifyDomain(id, req.organizationId!, req.user!.id);
    res.json({ data: domain, message, meta: {} });
  } catch (err) { next(err); }
});

domainsRouter.get('/:id/dns', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idParamSchema.parse(req.params.id);
    const records = await domainsService.getDnsRecords(id, req.organizationId!);
    const mapped = records.map((r) => ({
      id: r.id,
      domainId: r.domainId,
      type: r.type,
      name: r.host,
      value: r.value,
      priority: r.priority ?? undefined,
      ttl: r.ttl,
      // Optional records that are not yet present are "recommended", not failures.
      status: r.status === 'verified' ? 'verified' : !r.required ? 'optional' : r.status === 'configured' ? 'pending' : r.status,
      required: r.required,
      purpose: r.purpose ?? '',
      explanation: recordKeyExplanation(r.type, r.host),
      observed: r.observedValue ?? undefined,
      lastCheckedAt: r.lastCheckedAt?.toISOString(),
    }));
    res.json({ data: mapped, meta: {} });
  } catch (err) { next(err); }
});
