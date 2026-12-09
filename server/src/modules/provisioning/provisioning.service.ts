import type { ProvisioningJob, ProvisioningJobType, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { logger } from '../../common/logging/logger';
import { AppError, notFound } from '../../common/errors/app-error';
import { createAuditLog } from '../audit/audit.service';
import { describeFailure } from '../../providers/email/provider-errors';

/**
 * Durable ledger of every mail-server operation.
 *
 * - Idempotency: one row per idempotency key. A completed key is never re-run.
 * - Concurrency: a job is claimed with a conditional update, so two requests
 *   (double-click, retry storm) cannot execute the same operation at once.
 * - Secrets: payloads are scrubbed; mailbox passwords are never persisted.
 * - Retries: failures are recorded with a secret-free reason and retried with
 *   exponential backoff by the scheduler, up to maxAttempts.
 */

const SECRET_KEY = /pass(word)?|secret|token|key/i;

export function scrubPayload(payload: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!payload) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (SECRET_KEY.test(k)) continue;
    out[k] = v;
  }
  return out;
}

export interface JobSpec {
  organizationId: string;
  type: ProvisioningJobType;
  idempotencyKey: string;
  domainId?: string;
  mailboxId?: string;
  payload?: Record<string, unknown>;
  maxAttempts?: number;
}

export class JobInProgressError extends AppError {
  constructor() {
    super(409, 'CONFLICT', 'This change is already being applied. Please wait a moment.');
  }
}

/**
 * Executes `fn` under the job identified by spec.idempotencyKey.
 * Returns { skipped: true } when the key already completed.
 */
export async function runJob<T>(spec: JobSpec, fn: () => Promise<T>): Promise<{ skipped: boolean; result?: T; job: ProvisioningJob }> {
  const payload = scrubPayload(spec.payload) as Prisma.InputJsonValue | undefined;
  let job = await prisma.provisioningJob.findUnique({ where: { idempotencyKey: spec.idempotencyKey } });
  if (!job) {
    try {
      job = await prisma.provisioningJob.create({
        data: {
          organizationId: spec.organizationId,
          type: spec.type,
          idempotencyKey: spec.idempotencyKey,
          domainId: spec.domainId,
          mailboxId: spec.mailboxId,
          payload,
          status: 'queued',
          maxAttempts: spec.maxAttempts ?? 5,
        },
      });
    } catch {
      // Unique violation: a concurrent request created it first.
      job = await prisma.provisioningJob.findUnique({ where: { idempotencyKey: spec.idempotencyKey } });
      if (!job) throw new JobInProgressError();
    }
  }
  if (job.status === 'completed') return { skipped: true, job };

  // Atomic claim. A job stuck in "processing" for >10 minutes (crashed
  // process) may be reclaimed.
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000);
  const claimed = await prisma.provisioningJob.updateMany({
    where: {
      id: job.id,
      OR: [
        { status: { in: ['queued', 'retrying', 'failed'] } },
        { status: 'processing', lockedAt: { lt: staleBefore } },
      ],
    },
    data: { status: 'processing', lockedAt: new Date(), attempts: { increment: 1 }, ...(payload ? { payload } : {}) },
  });
  if (claimed.count === 0) throw new JobInProgressError();

  try {
    const result = await fn();
    const done = await prisma.provisioningJob.update({
      where: { id: job.id },
      data: { status: 'completed', error: null, lockedAt: null, result: { ok: true, at: new Date().toISOString() } },
    });
    return { skipped: false, result, job: done };
  } catch (err) {
    const fresh = await prisma.provisioningJob.findUnique({ where: { id: job.id } });
    const attempts = fresh?.attempts ?? job.attempts + 1;
    const exhausted = attempts >= (fresh?.maxAttempts ?? job.maxAttempts);
    const reason = describeFailure(err);
    await prisma.provisioningJob.update({
      where: { id: job.id },
      data: { status: exhausted ? 'failed' : 'retrying', error: reason, lockedAt: null },
    });
    logger.error({ jobId: job.id, type: spec.type, attempts, reason }, 'Provisioning operation failed');
    await createAuditLog({
      action: 'PROVISIONING_FAILED',
      organizationId: spec.organizationId,
      resourceType: spec.mailboxId ? 'Mailbox' : spec.domainId ? 'Domain' : 'Organization',
      resourceId: spec.mailboxId ?? spec.domainId ?? spec.organizationId,
      metadata: { jobId: job.id, type: spec.type, reason, attempts },
    });
    throw err;
  }
}

// ── Retry handlers ───────────────────────────────────────────────
// Modules register how to re-run a job type from its (secret-free) payload.
// create_mailbox is deliberately absent: it needs a password we never store,
// so the customer retries it from the dashboard with a new password.

type RetryHandler = (job: ProvisioningJob) => Promise<void>;
const handlers = new Map<ProvisioningJobType, RetryHandler>();

export function registerRetryHandler(type: ProvisioningJobType, handler: RetryHandler): void {
  handlers.set(type, handler);
}

export function isRetryable(type: ProvisioningJobType): boolean {
  return handlers.has(type);
}

/** Admin-triggered retry. Resets attempts so a fixed root cause can be retried. */
export async function retryJob(jobId: string, actorId: string): Promise<ProvisioningJob> {
  const job = await prisma.provisioningJob.findUnique({ where: { id: jobId } });
  if (!job) throw notFound('Job not found.');
  if (job.status === 'completed') throw new AppError(409, 'CONFLICT', 'This job already completed.');
  const handler = handlers.get(job.type);
  if (!handler) {
    throw new AppError(409, 'CONFLICT', job.type === 'create_mailbox'
      ? 'Mailbox creation must be retried by the customer with a new password.'
      : `Jobs of type ${job.type} cannot be retried automatically.`);
  }
  await prisma.provisioningJob.update({ where: { id: jobId }, data: { status: 'retrying', attempts: 0 } });
  await createAuditLog({ action: 'PROVISIONING_RETRIED', actorId, organizationId: job.organizationId, resourceType: 'ProvisioningJob', resourceId: jobId, metadata: { type: job.type } });
  try {
    await handler(job);
  } catch {
    // The failure is already recorded on the job by runJob.
  }
  return (await prisma.provisioningJob.findUnique({ where: { id: jobId } }))!;
}

/** Scheduler entry point: re-run due jobs with exponential backoff (1, 2, 4, 8… minutes). */
export async function retryDueJobs(): Promise<number> {
  const candidates = await prisma.provisioningJob.findMany({
    where: { status: 'retrying', type: { in: Array.from(handlers.keys()) } },
    orderBy: { updatedAt: 'asc' },
    take: 25,
  });
  let ran = 0;
  for (const job of candidates) {
    const backoffMs = Math.min(60, 2 ** Math.max(0, job.attempts - 1)) * 60_000;
    if (Date.now() - job.updatedAt.getTime() < backoffMs) continue;
    if (job.attempts >= job.maxAttempts) continue;
    ran++;
    await handlers.get(job.type)!(job).catch(() => undefined);
  }
  return ran;
}

export async function listJobs(organizationId: string, opts: { page: number; limit: number }): Promise<{ data: ProvisioningJob[]; total: number }> {
  const [data, total] = await Promise.all([
    prisma.provisioningJob.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, skip: (opts.page - 1) * opts.limit, take: opts.limit }),
    prisma.provisioningJob.count({ where: { organizationId } }),
  ]);
  return { data, total };
}
