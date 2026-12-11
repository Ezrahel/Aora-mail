import { prisma } from '../../lib/prisma';
import { INTERVAL_MONTHS, isBillingInterval, priceForInterval } from '../payments/bachs.service';

export async function getMetrics(): Promise<unknown> {
  const [
    orgCount,
    payingOrgs,
    mailboxCount,
    domainCount,
    failedPayments,
    failedJobs,
    totalStorage,
    verifiedDomains,
    usersCount,
    invoicesPaid,
    subsCancelled,
  ] = await Promise.all([
    prisma.organization.count(),
    prisma.subscription.count({ where: { status: 'active' } }),
    prisma.mailbox.count(),
    prisma.domain.count(),
    prisma.payment.count({ where: { status: 'failed' } }),
    prisma.provisioningJob.count({ where: { status: 'failed' } }),
    prisma.mailbox.aggregate({ _sum: { usedBytes: true, quotaBytes: true } }),
    prisma.domain.count({ where: { status: { in: ['verified', 'active'] } } }),
    prisma.user.count(),
    prisma.invoice.count({ where: { status: 'paid' } }),
    prisma.subscription.count({ where: { status: 'cancelled' } }),
  ]);

  // Revenue in USD only: invoices paid in NGN (or before USD pricing) are not mixed in.
  const totalRevenueCents = await prisma.invoice.aggregate({ where: { status: 'paid', currency: 'USD' }, _sum: { amount: true } });
  const mrrCents = await prisma.subscription.findMany({ where: { status: 'active' }, include: { plan: true } }).then((subs) => subs.reduce((sum, s) => {
    const interval = isBillingInterval(s.billingInterval) ? s.billingInterval : 'yearly';
    const cents = priceForInterval(s.plan, interval);
    return sum + (cents ? cents / INTERVAL_MONTHS[interval] : s.plan.annualPrice / 12);
  }, 0));

  const storageUsed = Number(totalStorage._sum.usedBytes ?? 0);
  const verificationRate = domainCount ? Number(((verifiedDomains / domainCount) * 100).toFixed(1)) : 0;
  const payingRate = orgCount ? Number(((payingOrgs / orgCount) * 100).toFixed(1)) : 0;
  const orgsWithMailbox = await prisma.organization.count({ where: { mailboxes: { some: {} } } });
  const paymentToMailboxConversion = payingOrgs ? Number(((orgsWithMailbox / payingOrgs) * 100).toFixed(1)) : 0;
  const avgRevenuePerOrg = orgCount ? Number((((totalRevenueCents._sum.amount ?? 0) / 100 / orgCount).toFixed(2))) : 0;

  return {
    registeredOrganizations: orgCount,
    payingOrganizations: payingOrgs,
    currency: 'USD',
    mrrCents: Math.round(mrrCents),
    mrrUsd: Number((mrrCents / 100).toFixed(2)),
    arrUsd: Number(((mrrCents * 12) / 100).toFixed(2)),
    totalRevenueUsd: (totalRevenueCents._sum.amount ?? 0) / 100,
    averageRevenuePerOrganization: avgRevenuePerOrg,
    mailboxCount,
    domainCount,
    averageMailboxesPerOrg: orgCount ? Number((mailboxCount / orgCount).toFixed(2)) : 0,
    storageUsedBytes: storageUsed,
    storageUsedGb: Number((storageUsed / 1024 / 1024 / 1024).toFixed(2)),
    verificationCompletionRate: verificationRate,
    signupToPaymentConversion: payingRate,
    paymentToMailboxConversion,
    failedPayments,
    failedProvisioningJobs: failedJobs,
    totalUsers: usersCount,
    paidInvoices: invoicesPaid,
    churnedSubscriptions: subsCancelled,
    churnRate: orgCount ? Number(((subsCancelled / orgCount) * 100).toFixed(1)) : 0,
  };
}

export async function listOrganizations(opts: { page: number; limit: number }): Promise<{ data: unknown[]; total: number }> {
  const [data, total] = await Promise.all([
    prisma.organization.findMany({ include: { domains: true, mailboxes: true, subscriptions: { include: { plan: true } }, members: { select: { role: true, user: { select: { id: true, email: true, name: true } } } } }, skip: (opts.page - 1) * opts.limit, take: opts.limit, orderBy: { createdAt: 'desc' } }),
    prisma.organization.count(),
  ]);
  return { data, total };
}

export async function listProvisioningJobs(opts: { page: number; limit: number; status?: string }): Promise<{ data: unknown[]; total: number }> {
  const where = opts.status ? { status: opts.status as unknown as import('@prisma/client').ProvisioningJobStatus } : {};
  const [data, total] = await Promise.all([
    prisma.provisioningJob.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (opts.page - 1) * opts.limit, take: opts.limit }),
    prisma.provisioningJob.count({ where }),
  ]);
  return { data, total };
}

export async function listDomains(opts: { page: number; limit: number }): Promise<{ data: unknown[]; total: number }> {
  const [data, total] = await Promise.all([
    prisma.domain.findMany({ include: { organization: true }, orderBy: { createdAt: 'desc' }, skip: (opts.page - 1) * opts.limit, take: opts.limit }),
    prisma.domain.count(),
  ]);
  return { data, total };
}

export async function listMailboxes(opts: { page: number; limit: number }): Promise<{ data: unknown[]; total: number }> {
  const [data, total] = await Promise.all([
    prisma.mailbox.findMany({ include: { domain: true, organization: true }, orderBy: { createdAt: 'desc' }, skip: (opts.page - 1) * opts.limit, take: opts.limit }),
    prisma.mailbox.count(),
  ]);
  return { data, total };
}

export async function listCustomers(opts: { page: number; limit: number }): Promise<{ data: unknown[]; total: number }> {
  const [data, total] = await Promise.all([
    // Explicit select: never return password hashes or reset/verification tokens.
    prisma.user.findMany({
      select: { id: true, email: true, name: true, emailVerified: true, isPlatformAdmin: true, createdAt: true, lockedUntil: true, memberships: { select: { organizationId: true, role: true } } },
      orderBy: { createdAt: 'desc' }, skip: (opts.page - 1) * opts.limit, take: opts.limit,
    }),
    prisma.user.count(),
  ]);
  return { data, total };
}

export async function listPayments(opts: { page: number; limit: number }): Promise<{ data: unknown[]; total: number }> {
  const [data, total] = await Promise.all([
    prisma.payment.findMany({ orderBy: { createdAt: 'desc' }, skip: (opts.page - 1) * opts.limit, take: opts.limit }),
    prisma.payment.count(),
  ]);
  return { data, total };
}

export async function listSubscriptions(opts: { page: number; limit: number }): Promise<{ data: unknown[]; total: number }> {
  const [data, total] = await Promise.all([
    prisma.subscription.findMany({ include: { plan: true, organization: true }, orderBy: { createdAt: 'desc' }, skip: (opts.page - 1) * opts.limit, take: opts.limit }),
    prisma.subscription.count(),
  ]);
  return { data, total };
}

export async function getProviderHealth(): Promise<unknown> {
  const { getEmailProvider } = await import('../../providers/email/provider-registry');
  const { checkMailcowAccess } = await import('../network/outbound-ip.service');
  const provider = getEmailProvider();
  const [access, status, recentFailures, failedJobs, retrying] = await Promise.all([
    checkMailcowAccess(),
    provider.getServerStatus().catch(() => null),
    prisma.provisioningJob.count({ where: { status: 'failed', updatedAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } } }),
    prisma.provisioningJob.count({ where: { status: 'failed' } }),
    prisma.provisioningJob.count({ where: { status: 'retrying' } }),
  ]);
  const containers = status?.containers ?? null;
  const notRunning = containers?.filter((c) => c.state !== 'running').map((c) => c.name) ?? [];
  return {
    mailcow: {
      api: access,
      version: status?.version ?? null,
      storage: status?.storage ?? null,
      containers: containers ? { total: containers.length, running: containers.length - notRunning.length, notRunning } : null,
    },
    provisioning: { failedLast24h: recentFailures, failedTotal: failedJobs, awaitingRetry: retrying },
  };
}

/** Compares what the database believes with what Mailcow actually hosts. */
export async function reconcileCounts(): Promise<unknown> {
  const { getEmailProvider } = await import('../../providers/email/provider-registry');
  const provider = getEmailProvider();
  const domains = await prisma.domain.findMany({ where: { providerDomainId: { not: null } }, include: { _count: { select: { mailboxes: true } } } });
  const drift: { domain: string; issue: string }[] = [];
  let liveMailboxes = 0; let liveBytes = 0;
  for (const d of domains) {
    try {
      const live = await provider.getDomain(d.name);
      if (!live) { drift.push({ domain: d.name, issue: 'missing on mail server' }); continue; }
      liveMailboxes += live.mailboxCount;
      liveBytes += live.usedBytes;
      if (live.mailboxCount !== d._count.mailboxes) drift.push({ domain: d.name, issue: `mailboxes: db=${d._count.mailboxes} mailcow=${live.mailboxCount}` });
    } catch {
      drift.push({ domain: d.name, issue: 'could not query mail server' });
    }
  }
  return {
    database: { provisionedDomains: domains.length, mailboxes: await prisma.mailbox.count() },
    mailcow: { mailboxesOnTrackedDomains: liveMailboxes, storageUsedBytes: liveBytes },
    drift,
    checkedAt: new Date().toISOString(),
  };
}
