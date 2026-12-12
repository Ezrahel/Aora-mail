import { Router } from 'express';
import { getStatus } from './status.service';

export const statusRouter = Router();

statusRouter.get('/', async (_req, res) => {
  const status = await getStatus();
  res.set('Cache-Control', 'public, max-age=30');
  res.json(status);
});
