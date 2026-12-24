import { prisma } from '../../lib/prisma';
import { env } from '../../config/env';
import { logger } from '../../common/logging/logger';
import { getEmailProvider } from '../../providers/email/provider-registry';
import { describeFailure } from '../../providers/email/provider-errors';
import { createAuditLog } from '../audit/audit.service';
import { restoreBillingSuspensions, suspendOrganizationMailboxes } from '../mailboxes/mailboxes.service';
import { applyPlanLimits, provisionDomain } from '../domains/domains.service';
import { retryDueJobs } from '../provisioning/provisioning.service';
import { applyScheduledChanges } from './plan-changes';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Subscription lifecycle, run on a schedule (and on demand by admins):
 *
 *   active ──period ends──▶ past_due (grace: mail keeps working, nothing new can be created)
 *   past_due ──grace ends──▶ suspended (sign-in disabled, incoming mail still accepted)
 *   cancelled ──period ends──▶ suspended
 *   suspended ──retention ends──▶ flagged for an administrator
 *                                 (deleted only if RETENTION_AUTO_DELETE=true)
 *   any ──verified payment──▶ active (billing suspensions lifted automatically)
 *   prepaid downgrade ──its start date──▶ new plan and limits applied
 *
 * Customer email is never deleted at expiry.
 */
export async function runLifecycle(now = new Date()): Promise<Record<string, number>> {
  const summary = { planChanges: 0, pastDue: 0, suspended: 0, retentionExpired: 0, purged: 0, retried: 0 };

  // 0. Prepaid downgrades whose start date has come.
  for (const organizationId of await applyScheduledChanges(now)) {
    summary.planChanges++;
    await createAuditLog({ action: 'PLAN_CHANGED', organizationId, metadata: { reason: 'scheduled_change' } });
    try {
      await applyPlanLimits(organizationId);
    } catch (err) {
      logger.error({ organizationId, reason: describeFailure(err) }, 'Applying limits after a scheduled plan change failed; will be retried');
    }
  }

  // 1. Renewal date passed → grace period.
  const lapsed = await prisma.subscription.findMany({ where: { status: 'active', currentPeriodEnd: { lt: now } } });
  for (const sub of lapsed) {
    const graceEnd = new Date((sub.currentPeriodEnd ?? now).getTime() + env.SUBSCRIPTION_GRACE_PERIOD_DAYS * DAY);
    await prisma.subscription.update({ where: { id: sub.id }, data: { status: 'past_due', gracePeriodEndsAt: graceEnd } });
    summary.pastDue++;
  }

  // 2. Grace over, or a cancelled plan reached its end → suspend.
  const toSuspend = await prisma.subscription.findMany({
    where: {
      suspendedAt: null,
      OR: [
        { status: 'past_due', gracePeriodEndsAt: { lt: now } },
        { status: 'cancelled', currentPeriodEnd: { lt: now } },
      ],
    },
  });
  for (const sub of toSuspend) {
    // Skip if the organization has since bought a newer active plan.
    const newer = await prisma.subscription.findFirst({ where: { organizationId: sub.organizationId, status: { in: ['active', 'trialing'] }, id: { not: sub.id } } });
    if (newer) continue;
    const retentionEndsAt = new Date(now.getTime() + env.DATA_RETENTION_DAYS * DAY);
    const result = await suspendOrganizationMailboxes(sub.organizationId);
    await prisma.subscription.update({ where: { id: sub.id }, data: { status: 'suspended', suspendedAt: now, retentionEndsAt } });
    await createAuditLog({ action: 'SUBSCRIPTION_SUSPENDED', organizationId: sub.organizationId, resourceType: 'Subscription', resourceId: sub.id, metadata: { ...result, retentionEndsAt: retentionEndsAt.toISOString() } });
    summary.suspended++;
  }

  // 3. Retention window over.
  const expired = await prisma.subscription.findMany({ where: { status: 'suspended', retentionEndsAt: { lt: now }, retentionProcessedAt: null } });
  for (const sub of expired) {
    const newer = await prisma.subscription.findFirst({ where: { organizationId: sub.organizationId, status: { in: ['active', 'trialing', 'past_due'] } } });
    if (newer) { await prisma.subscription.update({ where: { id: sub.id }, data: { retentionProcessedAt: now } }); continue; }
    summary.retentionExpired++;
    if (env.RETENTION_AUTO_DELETE) {
      const purged = await purgeOrganizationMail(sub.organizationId);
      summary.purged += purged;
      await createAuditLog({ action: 'RETENTION_EXPIRED', organizationId: sub.organizationId, resourceType: 'Subscription', resourceId: sub.id, metadata: { action: 'purged', mailboxes: purged } });
    } else {
      logger.warn({ organizationId: sub.organizationId }, 'Retention period ended; data flagged for administrator review (auto-delete disabled)');
      await createAuditLog({ action: 'RETENTION_EXPIRED', organizationId: sub.organizationId, resourceType: 'Subscription', resourceId: sub.id, metadata: { action: 'flagged_for_review' } });
    }
    await prisma.subscription.update({ where: { id: sub.id }, data: { retentionProcessedAt: now } });
  }

  // 4. Controlled retries of failed provisioning.
  summary.retried = await retryDueJobs();
  return summary;
}

/** Deletes an organization's mailboxes, aliases and domains from Mailcow. Only used when auto-delete is enabled. */
async function purgeOrganizationMail(organizationId: string): Promise<number> {
  const provider = getEmailProvider();
  const mailboxes = await prisma.mailbox.findMany({ where: { organizationId } });
  let purged = 0;
  for (const m of mailboxes) {
    try {
      if (await provider.getMailbox(m.email)) await provider.deleteMailbox(m.email);
      await prisma.mailbox.delete({ where: { id: m.id } });
      purged++;
    } catch (err) {
      logger.error({ mailboxId: m.id, reason: describeFailure(err) }, 'Retention purge failed for mailbox');
    }
  }
  const domains = await prisma.domain.findMany({ where: { organizationId }, include: { _count: { select: { mailboxes: true } } } });
  for (const d of domains) {
    if (d._count.mailboxes > 0) continue;
    try {
      if (d.providerDomainId && (await provider.getDomain(d.name))) await provider.deleteDomain(d.name);
      await prisma.domain.delete({ where: { id: d.id } });
    } catch (err) {
      logger.error({ domainId: d.id, reason: describeFailure(err) }, 'Retention purge failed for domain');
    }
  }
  return purged;
}

/**
 * Called after a verified payment: lifts billing suspensions, applies the
 * (possibly upgraded) plan limits and provisions domains that were waiting
 * for a plan. Failures are recorded as provisioning jobs and retried.
 */
export async function onSubscriptionActivated(organizationId: string): Promise<void> {
  try {
    const restored = await restoreBillingSuspensions(organizationId);
    const limits = await applyPlanLimits(organizationId);
    const waiting = await prisma.domain.findMany({ where: { organizationId, ownershipVerifiedAt: { not: null }, providerDomainId: null, status: { not: 'suspended' } } });
    for (const d of waiting) await provisionDomain(d.id);
    if (restored.restored > 0) {
      await createAuditLog({ action: 'SUBSCRIPTION_REACTIVATED', organizationId, metadata: { ...restored, limitsUpdated: limits.updated, provisionedDomains: waiting.length } });
    }
  } catch (err) {
    logger.error({ organizationId, reason: describeFailure(err) }, 'Post-payment activation step failed; will be retried');
  }
}
