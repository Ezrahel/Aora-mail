import { prisma } from '../../lib/prisma';
import { getEmailProvider } from '../../providers/email/provider-registry';
import { describeFailure, toCustomerError } from '../../providers/email/provider-errors';
import { logger } from '../../common/logging/logger';
import { env } from '../../config/env';
import { notFound } from '../../common/errors/app-error';
import { toPublicMailbox } from '../mailboxes/mailboxes.service';

/**
 * Storage usage comes from Mailcow (`quota_used` per mailbox), read only for
 * the organization's own provisioned domains, and cached on Mailbox rows so
 * dashboards do not hit the mail server on every page load.
 */
export async function syncUsage(organizationId: string): Promise<{ usedBytes: number; quotaBytes: number; mailboxCount: number; percent: number; failedDomains: string[] }> {
  const provider = getEmailProvider();
  const domains = await prisma.domain.findMany({ where: { organizationId, providerDomainId: { not: null } } });
  const local = await prisma.mailbox.findMany({ where: { organizationId } });
  const byEmail = new Map(local.map((m) => [m.email, m]));
  const failedDomains: string[] = [];
  const now = new Date();

  for (const d of domains) {
    try {
      const live = await provider.listMailboxes(d.name);
      for (const m of live) {
        const row = byEmail.get(m.email.toLowerCase());
        if (!row) continue; // never surface mailboxes we did not create for this org
        await prisma.mailbox.update({ where: { id: row.id }, data: { usedBytes: BigInt(m.usedBytes), lastUsageSyncAt: now } });
        row.usedBytes = BigInt(m.usedBytes);
      }
    } catch (err) {
      failedDomains.push(d.name);
      logger.warn({ organizationId, domain: d.name, reason: describeFailure(err) }, 'Usage sync failed for domain');
    }
  }

  const usedBytes = local.reduce((s, m) => s + Number(m.usedBytes), 0);
  const quotaBytes = local.reduce((s, m) => s + Number(m.quotaBytes), 0);
  await prisma.usageSnapshot.create({ data: { organizationId, usedBytes: BigInt(usedBytes), quotaBytes: BigInt(quotaBytes), mailboxCount: local.length } });

  const percent = quotaBytes > 0 ? (usedBytes / quotaBytes) * 100 : 0;
  if (percent >= env.USAGE_CRITICAL_THRESHOLD) logger.warn({ organizationId, percent: Math.round(percent) }, 'Storage usage critical');
  return { usedBytes, quotaBytes, mailboxCount: local.length, percent: Math.round(percent), failedDomains };
}

export async function refreshMailboxUsage(mailboxId: string, organizationId: string): Promise<unknown> {
  const mailbox = await prisma.mailbox.findFirst({ where: { id: mailboxId, organizationId }, include: { domain: true } });
  if (!mailbox) throw notFound('Mailbox not found.');
  try {
    const live = await getEmailProvider().getMailbox(mailbox.email);
    if (!live) return toPublicMailbox(mailbox);
    const updated = await prisma.mailbox.update({ where: { id: mailbox.id }, data: { usedBytes: BigInt(live.usedBytes), lastUsageSyncAt: new Date() }, include: { domain: true } });
    return toPublicMailbox(updated);
  } catch (err) {
    throw toCustomerError(err, 'Could not refresh storage usage right now.');
  }
}

export async function getUsage(organizationId: string): Promise<unknown> {
  const [latest, mailboxes] = await Promise.all([
    prisma.usageSnapshot.findFirst({ where: { organizationId }, orderBy: { createdAt: 'desc' } }),
    prisma.mailbox.findMany({ where: { organizationId } }),
  ]);
  const used = mailboxes.reduce((sum, m) => sum + Number(m.usedBytes), 0);
  const quota = mailboxes.reduce((sum, m) => sum + Number(m.quotaBytes), 0);
  return {
    usedBytes: used,
    quotaBytes: quota,
    mailboxCount: mailboxes.length,
    mailboxes: mailboxes.map((m) => ({ id: m.id, email: m.email, usedBytes: Number(m.usedBytes), quotaBytes: Number(m.quotaBytes), lastSyncedAt: m.lastUsageSyncAt?.toISOString() ?? null })),
    lastSyncedAt: latest?.createdAt.toISOString() ?? null,
  };
}

export async function syncAllUsage(): Promise<void> {
  const orgs = await prisma.organization.findMany({ where: { domains: { some: { providerDomainId: { not: null } } } }, select: { id: true } });
  for (const org of orgs) {
    await syncUsage(org.id).catch((err) => logger.warn({ organizationId: org.id, reason: describeFailure(err) }, 'Scheduled usage sync failed'));
  }
}
