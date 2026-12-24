import crypto from 'crypto';
import { domainToASCII } from 'url';
import type { Domain, DnsRecord, DnsRecordType, DnsStatus, ProvisioningJob } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { env } from '../../config/env';
import { AppError, conflict, notFound } from '../../common/errors/app-error';
import { logger } from '../../common/logging/logger';
import { getEmailProvider } from '../../providers/email/provider-registry';
import { describeFailure, toCustomerError } from '../../providers/email/provider-errors';
import { createAuditLog } from '../audit/audit.service';
import { domainLimitsFor, getServiceState, canCreateDomain } from '../plans/plans.service';
import { DOMAIN_ADDON_CENTS_PER_YEAR, formatUsdCents } from '../subscriptions/plan-changes';
import { JobInProgressError, registerRetryHandler, runJob } from '../provisioning/provisioning.service';
import { alternativeExtensions, checkExtension, splitDomain } from './domain-availability';
import {
  type DnsResolver,
  type ExpectedRecord,
  type RecordCheck,
  type RecordKey,
  OWNERSHIP_HOST,
  checkMailRecords,
  checkOwnership,
  createPublicResolver,
  mailRecords,
  ownershipRecord,
} from '../dns/mail-dns';

/** Unverified claims older than this can be taken over by another account. */
const STALE_CLAIM_MS = 72 * 60 * 60 * 1000;

let resolver: DnsResolver = createPublicResolver();
export function setDnsResolver(r: DnsResolver): void { resolver = r; }

export function orgTag(organizationId: string): string {
  return `aora-org-${organizationId}`;
}

// ── Validation ───────────────────────────────────────────────────

export function normaliseDomain(input: string): string {
  const ascii = domainToASCII(input.trim().toLowerCase().replace(/\.$/, ''));
  return ascii || input.trim().toLowerCase();
}

export function isValidDomain(ascii: string): boolean {
  if (ascii.length < 3 || ascii.length > 253) return false;
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(ascii)) return false;
  const tld = ascii.split('.').pop() ?? '';
  return !['example', 'test', 'invalid', 'localhost', 'local', 'internal'].includes(tld);
}

/** The platform's own domains (and their subdomains) can never be claimed by customers. */
export function isReservedDomain(ascii: string): boolean {
  const reserved = [...env.RESERVED_DOMAINS, env.MAILCOW_HOST.toLowerCase()];
  return reserved.some((r) => ascii === r || ascii.endsWith(`.${r}`));
}

// ── Mapping ──────────────────────────────────────────────────────

type NextStep = 'verify_ownership' | 'choose_plan' | 'provisioning' | 'configure_dns' | 'active' | 'suspended' | 'error';

function nextStep(d: Domain, canProvision: boolean): NextStep {
  if (d.status === 'suspended') return 'suspended';
  if (d.status === 'active') return 'active';
  if (d.status === 'provisioning') return 'provisioning';
  if (!d.ownershipVerifiedAt) return 'verify_ownership';
  if (!d.providerDomainId) return canProvision ? (d.status === 'error' ? 'error' : 'provisioning') : 'choose_plan';
  return 'configure_dns';
}

export function toPublicDomain(d: Domain, canProvision = true): Record<string, unknown> {
  return {
    id: d.id,
    name: d.name,
    status: d.status === 'dns_pending' ? 'dns_incomplete' : d.status,
    organizationId: d.organizationId,
    createdAt: d.createdAt.toISOString(),
    verifiedAt: d.verifiedAt?.toISOString(),
    ownershipVerified: Boolean(d.ownershipVerifiedAt),
    provisioned: Boolean(d.providerDomainId),
    nextStep: nextStep(d, canProvision),
    lastDnsCheckAt: d.lastDnsCheckAt?.toISOString(),
    suspendedAt: d.suspendedAt?.toISOString(),
    // Customer-safe description only; internal reasons stay in ProvisioningJob.error.
    problem: d.status === 'error' ? (d.lastError ?? 'Setup could not be completed. Try again or contact support.') : undefined,
  };
}

function recordKey(r: Pick<DnsRecord, 'type' | 'host'>): RecordKey | null {
  if (r.type === 'TXT' && r.host === OWNERSHIP_HOST) return 'ownership';
  if (r.type === 'MX') return 'mx';
  if (r.type === 'TXT' && r.host === '@') return 'spf';
  if (r.type === 'TXT' && r.host.endsWith('._domainkey')) return 'dkim';
  if (r.type === 'TXT' && r.host === '_dmarc') return 'dmarc';
  if (r.type === 'CNAME' && r.host === 'autodiscover') return 'autodiscover';
  if (r.type === 'CNAME' && r.host === 'autoconfig') return 'autoconfig';
  return null;
}

const toDnsStatus = (s: RecordCheck['status']): DnsStatus => (s === 'verified' ? 'verified' : s === 'error' ? 'error' : s === 'missing' ? 'missing' : 'pending');

async function upsertExpectedRecords(domainId: string, records: ExpectedRecord[]): Promise<void> {
  const existing = await prisma.dnsRecord.findMany({ where: { domainId } });
  for (const rec of records) {
    const match = existing.find((e) => recordKey(e) === rec.key);
    const data = { type: rec.type as DnsRecordType, host: rec.host, value: rec.value, priority: rec.priority ?? null, purpose: rec.purpose, required: rec.required, ttl: 3600 };
    if (!match) {
      await prisma.dnsRecord.create({ data: { domainId, ...data, status: 'pending' } });
    } else if (match.value !== rec.value || match.host !== rec.host || match.required !== rec.required) {
      await prisma.dnsRecord.update({ where: { id: match.id }, data: { ...data, status: 'pending', observedValue: null } });
    }
  }
}

async function saveChecks(domainId: string, checks: RecordCheck[]): Promise<void> {
  const rows = await prisma.dnsRecord.findMany({ where: { domainId } });
  const now = new Date();
  for (const check of checks) {
    const row = rows.find((r) => recordKey(r) === check.key);
    if (!row) continue;
    await prisma.dnsRecord.update({
      where: { id: row.id },
      data: { status: toDnsStatus(check.status), observedValue: check.problem ? `${check.problem}${check.observed ? ` Found: ${check.observed}` : ''}`.slice(0, 1000) : (check.observed ?? null)?.slice(0, 1000) ?? null, lastCheckedAt: now },
    });
  }
}

// ── Queries ──────────────────────────────────────────────────────

async function findOwned(domainId: string, organizationId: string): Promise<Domain> {
  // Every lookup is scoped by organization: an id from another tenant is "not found".
  const domain = await prisma.domain.findFirst({ where: { id: domainId, organizationId } });
  if (!domain) throw notFound('Domain not found.');
  return domain;
}

export async function listDomains(organizationId: string): Promise<unknown[]> {
  const [domains, state] = await Promise.all([
    prisma.domain.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' } }),
    getServiceState(organizationId),
  ]);
  return domains.map((d) => toPublicDomain(d, state.canProvision));
}

export async function listDomainsPaginated(organizationId: string, opts: { page: number; limit: number }): Promise<{ data: unknown[]; total: number }> {
  const [data, total, state] = await Promise.all([
    prisma.domain.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, skip: (opts.page - 1) * opts.limit, take: opts.limit }),
    prisma.domain.count({ where: { organizationId } }),
    getServiceState(organizationId),
  ]);
  return { data: data.map((d) => toPublicDomain(d, state.canProvision)), total };
}

export async function getDomain(domainId: string, organizationId: string): Promise<unknown> {
  const [domain, state] = await Promise.all([findOwned(domainId, organizationId), getServiceState(organizationId)]);
  return toPublicDomain(domain, state.canProvision);
}

export async function getDnsRecords(domainId: string, organizationId: string): Promise<DnsRecord[]> {
  const domain = await findOwned(domainId, organizationId);
  if (!domain.ownershipToken) {
    // Domains created before ownership verification existed get a token lazily.
    const token = crypto.randomBytes(18).toString('base64url');
    await prisma.domain.update({ where: { id: domain.id }, data: { ownershipToken: token } });
    await upsertExpectedRecords(domain.id, [ownershipRecord(token)]);
  }
  const order: RecordKey[] = ['ownership', 'mx', 'spf', 'dkim', 'dmarc', 'autodiscover', 'autoconfig'];
  const rows = await prisma.dnsRecord.findMany({ where: { domainId } });
  return rows.sort((a, b) => order.indexOf(recordKey(a) ?? 'autoconfig') - order.indexOf(recordKey(b) ?? 'autoconfig'));
}

// ── Commands ─────────────────────────────────────────────────────

export async function createDomain(organizationId: string, userId: string, name: string, requestId?: string): Promise<unknown> {
  const normalized = normaliseDomain(name);
  if (!isValidDomain(normalized)) throw new AppError(422, 'VALIDATION_ERROR', 'Please enter a valid domain name.', { name: 'Invalid domain' });
  if (isReservedDomain(normalized)) throw new AppError(422, 'VALIDATION_ERROR', 'This domain cannot be used.', { name: 'Reserved domain' });
  const { extension } = splitDomain(normalized);
  const extensionVerdict = await checkExtension(extension);
  if (extensionVerdict === 'invalid' || extensionVerdict === 'restricted') {
    const alternatives = (await alternativeExtensions(extension, 4)).map((e) => `.${e}`).join(', ');
    const reason = extensionVerdict === 'restricted' ? `.${extension} is reserved for official institutions and is not available.` : `.${extension} is not an available domain extension.`;
    throw new AppError(422, 'DOMAIN_EXTENSION_UNAVAILABLE', `${reason} Try ${alternatives}.`, { name: 'Extension not available' });
  }

  const existing = await prisma.domain.findUnique({ where: { name: normalized } });
  if (existing) {
    if (existing.organizationId === organizationId) throw conflict('CONFLICT', 'This domain is already connected to your account.', { name: 'Already added' });
    const stale = !existing.ownershipVerifiedAt && Date.now() - existing.createdAt.getTime() > STALE_CLAIM_MS;
    if (!stale) {
      throw conflict('CONFLICT', 'This domain is connected to another account. If you own it, contact support.', { name: 'Domain in use' });
    }
    // An abandoned, never-verified claim must not block the real owner.
    await prisma.domain.delete({ where: { id: existing.id } });
    logger.info({ domain: normalized }, 'Released stale unverified domain claim');
  }

  const state = await getServiceState(organizationId);
  const count = await prisma.domain.count({ where: { organizationId } });
  if (state.entitlements) {
    if (!canCreateDomain(state.entitlements, count)) {
      const max = state.entitlements.maxDomains;
      if (state.domainAddonAvailable) {
        throw new AppError(403, 'DOMAIN_LIMIT_EXCEEDED', `You've used all ${max} domains on your plan. Add more for ${formatUsdCents(DOMAIN_ADDON_CENTS_PER_YEAR)} a year each on the Subscription page.`);
      }
      const next = await prisma.plan.findFirst({ where: { isActive: true, maxDomains: { gt: max } }, orderBy: { annualPrice: 'asc' } });
      throw new AppError(403, 'DOMAIN_LIMIT_EXCEEDED', next
        ? `Your plan allows ${max} domain${max === 1 ? '' : 's'}. Upgrade to ${next.name} for up to ${next.maxDomains} domains. You only pay the difference for the time left on your plan.`
        : `Your plan allows ${max} domain${max === 1 ? '' : 's'}. Contact support to add more.`);
    }
  } else if (count >= 1) {
    throw new AppError(403, 'SUBSCRIPTION_REQUIRED', 'Choose a plan before adding more domains.');
  }

  const token = crypto.randomBytes(18).toString('base64url');
  const domain = await prisma.domain.create({
    data: { name: normalized, organizationId, status: 'pending', provider: 'mailcow', ownershipToken: token },
  });
  await upsertExpectedRecords(domain.id, [ownershipRecord(token)]);
  await createAuditLog({ action: 'DOMAIN_ADDED', actorId: userId, organizationId, resourceType: 'Domain', resourceId: domain.id, metadata: { name: normalized }, requestId });
  return toPublicDomain(domain, state.canProvision);
}

/**
 * One customer-facing "Verify" action that advances the domain as far as it can:
 * ownership → provisioning on Mailcow (needs an active plan) → mail DNS checks.
 */
export async function verifyDomain(domainId: string, organizationId: string, userId: string): Promise<{ domain: unknown; message: string }> {
  let domain = await findOwned(domainId, organizationId);
  if (domain.status === 'suspended') throw new AppError(409, 'CONFLICT', 'This domain is suspended. Contact support or renew your plan.');
  const state = await getServiceState(organizationId);

  // 1. Ownership
  if (!domain.ownershipVerifiedAt) {
    if (!domain.ownershipToken) {
      await getDnsRecords(domain.id, organizationId);
      domain = await prisma.domain.findUniqueOrThrow({ where: { id: domain.id } });
    }
    const token = domain.ownershipToken!;
    const check = await checkOwnership(domain.name, token, resolver);
    await saveChecks(domain.id, [check]);
    if (check.status !== 'verified') {
      return {
        domain: toPublicDomain(domain, state.canProvision),
        message: check.status === 'pending' ? 'DNS lookup timed out. Please try again in a minute.' : 'We could not find your verification TXT record yet. DNS changes can take up to an hour to appear.',
      };
    }
    domain = await prisma.domain.update({ where: { id: domain.id }, data: { ownershipVerifiedAt: new Date(), lastError: null } });
    await createAuditLog({ action: 'DOMAIN_OWNERSHIP_VERIFIED', actorId: userId, organizationId, resourceType: 'Domain', resourceId: domain.id, metadata: { name: domain.name } });
  }

  // 2. Provisioning on the mail server
  if (!domain.providerDomainId) {
    if (!state.canProvision || !state.entitlements) {
      return { domain: toPublicDomain(domain, false), message: 'Domain ownership confirmed. Choose a plan to activate email for this domain.' };
    }
    await provisionDomain(domain.id);
    domain = await prisma.domain.findUniqueOrThrow({ where: { id: domain.id } });
    if (!domain.providerDomainId) {
      return { domain: toPublicDomain(domain, state.canProvision), message: 'We could not set up your domain on the mail server yet. We will retry automatically.' };
    }
  }

  // 3. Mail DNS
  return checkDomainDns(domain, state.canProvision);
}

async function checkDomainDns(domain: Domain, canProvision: boolean): Promise<{ domain: unknown; message: string }> {
  // Refresh DKIM from the mail server in case the key was rotated.
  const provider = getEmailProvider();
  try {
    const dkim = await provider.getDkim(domain.name);
    if (dkim) await upsertExpectedRecords(domain.id, mailRecords(domain.name, dkim));
  } catch (err) {
    logger.warn({ domain: domain.name, reason: describeFailure(err) }, 'Could not refresh DKIM; using stored value');
  }
  const rows = await prisma.dnsRecord.findMany({ where: { domainId: domain.id } });
  const dkimRow = rows.find((r) => recordKey(r) === 'dkim');
  const expected = mailRecords(domain.name, dkimRow ? { host: dkimRow.host, value: dkimRow.value } : null);
  const checks = await checkMailRecords(domain.name, expected, resolver);
  await saveChecks(domain.id, checks);

  // DKIM is required: without a stored key the dkim check is absent and the domain stays pending.
  const requiredKeys: RecordKey[] = ['mx', 'spf', 'dkim'];
  const allOk = requiredKeys.every((k) => checks.find((c) => c.key === k)?.status === 'verified');
  const updated = await prisma.domain.update({
    where: { id: domain.id },
    data: allOk
      ? { status: 'active', verifiedAt: domain.verifiedAt ?? new Date(), lastDnsCheckAt: new Date(), lastError: null }
      : { status: domain.status === 'active' ? 'active' : 'dns_pending', lastDnsCheckAt: new Date() },
  });
  if (allOk && domain.status !== 'active') {
    await createAuditLog({ action: 'DOMAIN_VERIFIED', organizationId: domain.organizationId, resourceType: 'Domain', resourceId: domain.id, metadata: { name: domain.name } });
  }
  const failing = checks.filter((c) => requiredKeys.includes(c.key) && c.status !== 'verified').map((c) => c.key.toUpperCase());
  return {
    domain: toPublicDomain(updated, canProvision),
    message: allOk
      ? 'All required DNS records are in place. Your domain is active.'
      : domain.status === 'active'
        ? `Your domain is active, but these records now need attention: ${failing.join(', ')}.`
        : `Some DNS records still need attention: ${failing.join(', ')}.`,
  };
}

/**
 * Creates the domain on Mailcow with plan-derived limits, retrieves its DKIM
 * key and stores the DNS the customer must publish. Idempotent and safe to
 * retry; refuses to adopt a Mailcow domain that belongs to someone else.
 */
export async function provisionDomain(domainId: string): Promise<void> {
  const domain = await prisma.domain.findUnique({ where: { id: domainId } });
  if (!domain || domain.providerDomainId || !domain.ownershipVerifiedAt) return;
  const state = await getServiceState(domain.organizationId);
  if (!state.canProvision || !state.entitlements) return;
  const limits = domainLimitsFor(state.entitlements, env.MAILCOW_DOMAIN_ALIAS_LIMIT);
  const provider = getEmailProvider();

  await prisma.domain.update({ where: { id: domainId }, data: { status: 'provisioning' } });
  try {
    await runJob({
      organizationId: domain.organizationId,
      type: 'create_domain',
      idempotencyKey: `domain:create:${domain.id}`,
      domainId: domain.id,
      payload: { domain: domain.name, limits },
    }, async () => {
      const existing = await provider.getDomain(domain.name);
      if (existing) {
        if (!existing.tags.includes(orgTag(domain.organizationId))) {
          // Hosted on the server but not by this customer: never adopt it.
          throw new AppError(409, 'CONFLICT', 'This domain already exists on the mail server.');
        }
        await provider.updateDomainLimits(domain.name, limits);
      } else {
        await provider.createDomain({ domain: domain.name, limits, tags: ['aora', orgTag(domain.organizationId)] });
      }
      const dkim = await provider.ensureDkim(domain.name);
      await upsertExpectedRecords(domain.id, mailRecords(domain.name, dkim));
    });
    await prisma.domain.update({ where: { id: domainId }, data: { providerDomainId: domain.name, status: 'dns_pending', lastError: null } });
    await createAuditLog({ action: 'DOMAIN_PROVISIONED', organizationId: domain.organizationId, resourceType: 'Domain', resourceId: domain.id, metadata: { name: domain.name } });
  } catch (err) {
    if (err instanceof JobInProgressError) return; // another request/worker is provisioning it right now
    const customer = toCustomerError(err);
    await prisma.domain.update({
      where: { id: domainId },
      data: { status: 'error', lastError: customer.statusCode === 409 ? 'This domain is already hosted on our mail server by another account. Contact support.' : 'Setting up the domain failed. We will retry automatically.' },
    });
  }
}

export async function deleteDomain(domainId: string, organizationId: string, userId: string, confirmName: string | undefined, requestId?: string): Promise<void> {
  const domain = await findOwned(domainId, organizationId);
  if (!confirmName || normaliseDomain(confirmName) !== domain.name) {
    throw new AppError(422, 'CONFIRMATION_REQUIRED', `Type ${domain.name} to confirm deletion.`, { confirm: 'Does not match the domain name' });
  }
  const mailboxCount = await prisma.mailbox.count({ where: { domainId } });
  if (mailboxCount > 0) throw new AppError(409, 'CONFLICT', 'Delete the mailboxes on this domain before removing it.');

  if (domain.providerDomainId) {
    const provider = getEmailProvider();
    try {
      await runJob({ organizationId, type: 'delete_domain', idempotencyKey: `domain:delete:${domain.id}:${Date.now()}`, domainId: domain.id, payload: { domain: domain.name } }, async () => {
        const live = await provider.getDomain(domain.name);
        if (live && !live.tags.includes(orgTag(organizationId))) throw new AppError(409, 'CONFLICT', 'Domain ownership mismatch on mail server.');
        if (live) await provider.deleteDomain(domain.name);
      });
    } catch (err) {
      // Keep the local record: deleting it while the mail server still hosts
      // the domain would orphan the domain and block re-adding it.
      throw toCustomerError(err, 'The domain could not be removed from the mail server. Please try again.');
    }
  }
  await prisma.domain.delete({ where: { id: domainId } });
  await createAuditLog({ action: 'DOMAIN_DELETED', actorId: userId, organizationId, resourceType: 'Domain', resourceId: domainId, metadata: { name: domain.name }, requestId });
}

/** Admin / billing: suspend (Mailcow active=0 rejects mail for the domain) or reactivate. */
export async function setDomainSuspended(domainId: string, suspended: boolean, actorId: string | undefined, reason: string): Promise<Domain> {
  const domain = await prisma.domain.findUnique({ where: { id: domainId } });
  if (!domain) throw notFound('Domain not found.');
  if (domain.providerDomainId) {
    const provider = getEmailProvider();
    try {
      await runJob({ organizationId: domain.organizationId, type: suspended ? 'suspend_domain' : 'unsuspend_domain', idempotencyKey: `domain:${suspended ? 'suspend' : 'unsuspend'}:${domain.id}:${Date.now()}`, domainId: domain.id, payload: { domain: domain.name } }, () => provider.setDomainActive(domain.name, !suspended));
    } catch (err) {
      throw toCustomerError(err);
    }
  }
  const updated = await prisma.domain.update({
    where: { id: domainId },
    data: suspended
      ? { status: 'suspended', suspendedAt: new Date(), suspensionReason: reason }
      : { status: domain.providerDomainId ? (domain.verifiedAt ? 'active' : 'dns_pending') : 'pending', suspendedAt: null, suspensionReason: null },
  });
  await createAuditLog({ action: suspended ? 'DOMAIN_SUSPENDED' : 'DOMAIN_UNSUSPENDED', actorId, organizationId: domain.organizationId, resourceType: 'Domain', resourceId: domain.id, metadata: { reason } });
  return updated;
}

/** Re-applies plan limits (mailbox count, quotas, send limits) to every provisioned domain of an organization. */
export async function applyPlanLimits(organizationId: string): Promise<{ updated: number; failed: string[] }> {
  const state = await getServiceState(organizationId);
  if (!state.entitlements) return { updated: 0, failed: [] };
  const limits = domainLimitsFor(state.entitlements, env.MAILCOW_DOMAIN_ALIAS_LIMIT);
  const domains = await prisma.domain.findMany({ where: { organizationId, providerDomainId: { not: null } } });
  const provider = getEmailProvider();
  const failed: string[] = [];
  let updated = 0;
  for (const d of domains) {
    try {
      await runJob({ organizationId, type: 'apply_plan', idempotencyKey: `domain:limits:${d.id}:${Date.now()}`, domainId: d.id, payload: { domain: d.name, limits } }, () => provider.updateDomainLimits(d.name, limits));
      updated++;
    } catch {
      failed.push(d.name);
    }
  }
  return { updated, failed };
}

// Background retries for domain provisioning (no secrets needed).
registerRetryHandler('create_domain', async (job: ProvisioningJob) => {
  if (job.domainId) {
    await prisma.domain.updateMany({ where: { id: job.domainId, status: 'error' }, data: { status: 'pending' } });
    await provisionDomain(job.domainId);
  }
});
registerRetryHandler('apply_plan', async (job: ProvisioningJob) => {
  await applyPlanLimits(job.organizationId);
  await prisma.provisioningJob.update({ where: { id: job.id }, data: { status: 'completed' } });
});
