import crypto from 'crypto';
import type { Mailbox, Domain } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { env } from '../../config/env';
import { AppError, notFound } from '../../common/errors/app-error';
import { logger } from '../../common/logging/logger';
import { getEmailProvider } from '../../providers/email/provider-registry';
import { MailcowError } from '../../providers/email/mailcow/mailcow.client';
import { describeFailure, toCustomerError } from '../../providers/email/provider-errors';
import { createAuditLog } from '../audit/audit.service';
import { calculateQuotaBytes, getServiceState, type PlanEntitlements } from '../plans/plans.service';
import { JobInProgressError, runJob } from '../provisioning/provisioning.service';
import { localPartSchema, mailboxPasswordSchema } from '../../common/validation/schemas';
import { orgTag } from '../domains/domains.service';

const MIB = 1024 * 1024;
const MIN_QUOTA_BYTES = 512 * MIB;

type MailboxWithDomain = Mailbox & { domain?: Pick<Domain, 'name'> | null };

export function toPublicMailbox(m: MailboxWithDomain, plan?: PlanEntitlements | null): Record<string, unknown> {
  return {
    id: m.id,
    email: m.email,
    localPart: m.localPart,
    displayName: m.displayName ?? '',
    domainId: m.domainId,
    domainName: m.domain?.name ?? m.email.split('@')[1] ?? '',
    quotaBytes: Number(m.quotaBytes),
    usedBytes: Number(m.usedBytes),
    status: m.status,
    suspensionReason: m.suspensionReason ?? undefined,
    sendLimitPerHour: m.sendLimitPerHour ?? plan?.sendLimitPerHour ?? null,
    maxSendLimitPerHour: plan?.sendLimitPerHour ?? null,
    maxQuotaBytes: plan ? calculateQuotaBytes(plan) : null,
    lastUsageSyncAt: m.lastUsageSyncAt?.toISOString(),
    problem: m.status === 'error' ? (m.lastError ?? 'Setup did not complete.') : undefined,
    createdAt: m.createdAt.toISOString(),
  };
}

/** Cryptographically secure password that satisfies Mailcow's default policy. */
export function generateSecurePassword(length = 20): string {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#%^*-_=+'];
  const all = sets.join('');
  const chars = sets.map((set) => set[crypto.randomInt(set.length)]);
  while (chars.length < length) chars.push(all[crypto.randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

async function findOwned(id: string, organizationId: string): Promise<Mailbox & { domain: Domain }> {
  const mailbox = await prisma.mailbox.findFirst({ where: { id, organizationId }, include: { domain: true } });
  if (!mailbox) throw notFound('Mailbox not found.');
  return mailbox;
}

function isAmbiguous(err: unknown): boolean {
  // The write may have been applied even though we got no confirmation.
  return err instanceof MailcowError && (err.kind === 'timeout' || err.kind === 'network' || err.kind === 'http_error' || err.kind === 'invalid_response');
}

// ── Queries ──────────────────────────────────────────────────────

export async function listMailboxes(organizationId: string, opts: { page: number; limit: number }): Promise<{ data: unknown[]; total: number }> {
  const [data, total, state] = await Promise.all([
    prisma.mailbox.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, skip: (opts.page - 1) * opts.limit, take: opts.limit, include: { domain: true } }),
    prisma.mailbox.count({ where: { organizationId } }),
    getServiceState(organizationId),
  ]);
  return { data: data.map((m) => toPublicMailbox(m, state.entitlements)), total };
}

export async function listMailboxesUnpaginated(organizationId: string): Promise<unknown[]> {
  const [data, state] = await Promise.all([
    prisma.mailbox.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, include: { domain: true } }),
    getServiceState(organizationId),
  ]);
  return data.map((m) => toPublicMailbox(m, state.entitlements));
}

export async function getMailbox(id: string, organizationId: string): Promise<unknown> {
  const [mailbox, state] = await Promise.all([findOwned(id, organizationId), getServiceState(organizationId)]);
  return toPublicMailbox(mailbox, state.entitlements);
}

export async function getConnectionDetails(id: string, organizationId: string): Promise<unknown> {
  const mailbox = await findOwned(id, organizationId);
  return {
    webmailUrl: env.WEBMAIL_URL,
    username: mailbox.email,
    imap: { host: env.IMAP_HOST, port: env.IMAP_PORT, encryption: 'SSL/TLS' },
    smtp: { host: env.SMTP_HOST, port: env.SMTP_PORT, encryption: env.SMTP_PORT === 465 ? 'SSL/TLS' : 'STARTTLS' },
    smtpAlternatives: [{ port: 465, encryption: 'SSL/TLS' }],
    pop3: { host: env.IMAP_HOST, port: 995, encryption: 'SSL/TLS' },
    authentication: 'Normal password; username is the full email address',
  };
}

// ── Create / retry ───────────────────────────────────────────────

export interface CreateMailboxInput {
  localPart: string;
  domainId: string;
  password: string;
  displayName?: string;
}

export async function createMailbox(organizationId: string, userId: string, input: CreateMailboxInput, requestId?: string): Promise<unknown> {
  const localPart = localPartSchema.parse(input.localPart);
  const password = mailboxPasswordSchema.parse(input.password);
  const displayName = input.displayName?.trim().slice(0, 100) || undefined;

  const domain = await prisma.domain.findFirst({ where: { id: input.domainId, organizationId } });
  if (!domain) throw notFound('Domain not found.');
  if (!domain.providerDomainId || domain.status === 'suspended' || domain.status === 'error' || domain.status === 'pending') {
    throw new AppError(409, 'DOMAIN_NOT_VERIFIED', 'Finish setting up this domain before creating mailboxes.', { domainId: 'Domain not ready' });
  }

  const state = await getServiceState(organizationId);
  if (!state.entitlements || !state.canProvision) throw new AppError(403, 'SUBSCRIPTION_REQUIRED', 'An active plan is required to create mailboxes.');
  const count = await prisma.mailbox.count({ where: { organizationId } });
  if (count >= state.entitlements.maxMailboxes) {
    throw new AppError(403, 'MAILBOX_LIMIT_EXCEEDED', `Your plan includes ${state.entitlements.maxMailboxes} mailbox${state.entitlements.maxMailboxes === 1 ? '' : 'es'}. Upgrade to add more.`);
  }

  const email = `${localPart}@${domain.name}`;
  if (await prisma.mailbox.findUnique({ where: { email } })) {
    throw new AppError(409, 'CONFLICT', 'This address already exists.', { localPart: 'Address already taken' });
  }
  if (await prisma.forwarder.findFirst({ where: { domainId: domain.id, source: localPart } })) {
    throw new AppError(409, 'CONFLICT', 'This address is already used as an alias or forwarding address.', { localPart: 'Address already taken' });
  }

  // Quota comes from the plan, never from the browser.
  const quotaBytes = calculateQuotaBytes(state.entitlements);
  let mailbox: Mailbox;
  try {
    mailbox = await prisma.mailbox.create({
      data: { organizationId, domainId: domain.id, email, localPart, displayName, provider: 'mailcow', quotaBytes: BigInt(quotaBytes), allocatedQuotaBytes: BigInt(quotaBytes), usedBytes: BigInt(0), status: 'pending' },
    });
  } catch {
    // Unique constraint: a concurrent request for the same address won.
    throw new AppError(409, 'CONFLICT', 'This address already exists.', { localPart: 'Address already taken' });
  }

  const result = await provisionMailbox(mailbox, domain, password, quotaBytes, state.entitlements, { deleteOnRejection: true });
  await createAuditLog({ action: 'MAILBOX_CREATED', actorId: userId, organizationId, resourceType: 'Mailbox', resourceId: mailbox.id, metadata: { email }, requestId });
  return toPublicMailbox({ ...result, domain }, state.entitlements);
}

/** Re-attempts a mailbox left in "error" after an ambiguous failure, with a new password. */
export async function retryMailbox(id: string, organizationId: string, userId: string, rawPassword: string): Promise<unknown> {
  const password = mailboxPasswordSchema.parse(rawPassword);
  const mailbox = await findOwned(id, organizationId);
  if (mailbox.status !== 'error' && mailbox.status !== 'pending') throw new AppError(409, 'CONFLICT', 'This mailbox does not need to be retried.');
  const state = await getServiceState(organizationId);
  if (!state.entitlements || !state.canProvision) throw new AppError(403, 'SUBSCRIPTION_REQUIRED', 'An active plan is required.');
  const result = await provisionMailbox(mailbox, mailbox.domain, password, Number(mailbox.quotaBytes), state.entitlements, { deleteOnRejection: false });
  await createAuditLog({ action: 'PROVISIONING_RETRIED', actorId: userId, organizationId, resourceType: 'Mailbox', resourceId: id });
  return toPublicMailbox({ ...result, domain: mailbox.domain }, state.entitlements);
}

async function provisionMailbox(mailbox: Mailbox, domain: Domain, password: string, quotaBytes: number, plan: PlanEntitlements, opts: { deleteOnRejection: boolean }): Promise<Mailbox> {
  const provider = getEmailProvider();
  try {
    const { result } = await runJob({
      organizationId: mailbox.organizationId,
      type: 'create_mailbox',
      // A fresh key per attempt: a retry must run again with the new password.
      idempotencyKey: `mailbox:create:${mailbox.id}:${Date.now()}`,
      domainId: domain.id,
      mailboxId: mailbox.id,
      payload: { email: mailbox.email, quotaBytes },
      maxAttempts: 1,
    }, async () => {
      const existing = await provider.getMailbox(mailbox.email);
      if (existing) {
        // Only reachable after an ambiguous earlier attempt: the domain is
        // ours on the mail server (verified at provisioning), so adopt the
        // mailbox and apply the password the customer just chose.
        await provider.updateMailbox(mailbox.email, { password, quotaBytes, displayName: mailbox.displayName ?? undefined, state: 'active' });
      } else {
        await provider.createMailbox({ domain: domain.name, localPart: mailbox.localPart, displayName: mailbox.displayName ?? undefined, password, quotaBytes, tags: ['aora', orgTag(mailbox.organizationId)] });
      }
      await provider.setMailboxSendLimit(mailbox.email, mailbox.sendLimitPerHour ?? plan.sendLimitPerHour);
      const confirmed = await provider.getMailbox(mailbox.email);
      if (!confirmed || confirmed.state !== 'active') throw new MailcowError('invalid_response', 'Mailbox not active after provisioning.', ['mailbox_not_active']);
      return confirmed;
    });
    return prisma.mailbox.update({
      where: { id: mailbox.id },
      data: { status: 'active', providerMailboxId: mailbox.email, usedBytes: BigInt(result?.usedBytes ?? 0), lastError: null, lastUsageSyncAt: new Date() },
    });
  } catch (err) {
    if (err instanceof JobInProgressError) throw err;
    if (!isAmbiguous(err) && opts.deleteOnRejection) {
      // Mailcow definitively refused (e.g. password policy): nothing exists
      // there, so drop the row and let the customer simply try again.
      await prisma.mailbox.delete({ where: { id: mailbox.id } }).catch(() => undefined);
    } else {
      await prisma.mailbox.update({ where: { id: mailbox.id }, data: { status: 'error', lastError: 'The mail server did not confirm this mailbox. Retry with a new password, or delete it.' } }).catch(() => undefined);
    }
    throw toCustomerError(err, 'The mailbox could not be created. Please try again.');
  }
}

// ── Update ───────────────────────────────────────────────────────

export interface UpdateMailboxInput {
  displayName?: string;
  quotaBytes?: number;
  sendLimitPerHour?: number;
}

export async function updateMailbox(id: string, organizationId: string, userId: string, input: UpdateMailboxInput): Promise<unknown> {
  const mailbox = await findOwned(id, organizationId);
  if (mailbox.status !== 'active' && mailbox.status !== 'suspended') throw new AppError(409, 'CONFLICT', 'This mailbox is not ready to be changed.');
  const state = await getServiceState(organizationId);
  if (!state.entitlements) throw new AppError(403, 'SUBSCRIPTION_REQUIRED', 'An active plan is required.');
  const plan = state.entitlements;

  if (input.quotaBytes !== undefined) {
    const max = calculateQuotaBytes(plan);
    if (input.quotaBytes > max) throw new AppError(422, 'QUOTA_EXCEEDED', `Your plan allows up to ${Math.round(max / 1024 ** 3)} GB per mailbox.`, { quotaBytes: 'Above plan limit' });
    if (input.quotaBytes < MIN_QUOTA_BYTES) throw new AppError(422, 'VALIDATION_ERROR', 'Storage must be at least 512 MB.', { quotaBytes: 'Too small' });
    if (input.quotaBytes < Number(mailbox.usedBytes)) throw new AppError(422, 'VALIDATION_ERROR', 'Storage cannot be set below what this mailbox already uses.', { quotaBytes: 'Below current usage' });
  }
  if (input.sendLimitPerHour !== undefined && (input.sendLimitPerHour < 1 || input.sendLimitPerHour > plan.sendLimitPerHour)) {
    throw new AppError(422, 'VALIDATION_ERROR', `Sending limit must be between 1 and ${plan.sendLimitPerHour} messages per hour.`, { sendLimitPerHour: 'Out of range' });
  }

  const provider = getEmailProvider();
  try {
    await runJob({ organizationId, type: 'update_mailbox', idempotencyKey: `mailbox:update:${id}:${Date.now()}`, mailboxId: id, domainId: mailbox.domainId, payload: { email: mailbox.email, ...input }, maxAttempts: 1 }, async () => {
      await provider.updateMailbox(mailbox.email, { displayName: input.displayName, quotaBytes: input.quotaBytes });
      if (input.sendLimitPerHour !== undefined) await provider.setMailboxSendLimit(mailbox.email, input.sendLimitPerHour);
    });
  } catch (err) {
    throw toCustomerError(err, 'The mailbox could not be updated. Please try again.');
  }
  const updated = await prisma.mailbox.update({
    where: { id },
    data: {
      ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
      ...(input.quotaBytes !== undefined ? { quotaBytes: BigInt(input.quotaBytes), allocatedQuotaBytes: BigInt(input.quotaBytes) } : {}),
      ...(input.sendLimitPerHour !== undefined ? { sendLimitPerHour: input.sendLimitPerHour } : {}),
    },
    include: { domain: true },
  });
  await createAuditLog({ action: 'MAILBOX_UPDATED', actorId: userId, organizationId, resourceType: 'Mailbox', resourceId: id, metadata: { fields: Object.keys(input) } });
  return toPublicMailbox(updated, plan);
}

export async function resetMailboxPassword(id: string, organizationId: string, userId: string, newPassword?: string): Promise<{ temporaryPassword?: string }> {
  const mailbox = await findOwned(id, organizationId);
  if (mailbox.status !== 'active' && mailbox.status !== 'suspended') throw new AppError(409, 'CONFLICT', 'This mailbox is not ready.');
  const password = newPassword ? mailboxPasswordSchema.parse(newPassword) : generateSecurePassword();
  try {
    await getEmailProvider().updateMailbox(mailbox.email, { password });
  } catch (err) {
    throw toCustomerError(err, 'The password could not be changed. Please try again.');
  }
  await createAuditLog({ action: 'MAILBOX_PASSWORD_RESET', actorId: userId, organizationId, resourceType: 'Mailbox', resourceId: id, metadata: { generated: !newPassword } });
  // A generated password is returned exactly once and never stored.
  return newPassword ? {} : { temporaryPassword: password };
}

// ── Suspension ───────────────────────────────────────────────────

/**
 * Suspension = Mailcow "login disabled" (active=2): sign-in over IMAP/SMTP/
 * webmail stops but incoming mail is still accepted, so no messages bounce.
 */
export async function setMailboxSuspended(mailbox: Mailbox, suspended: boolean, reason: 'customer' | 'billing' | 'admin'): Promise<Mailbox> {
  const provider = getEmailProvider();
  await runJob({
    organizationId: mailbox.organizationId,
    type: suspended ? 'suspend_mailbox' : 'unsuspend_mailbox',
    idempotencyKey: `mailbox:${suspended ? 'suspend' : 'unsuspend'}:${mailbox.id}:${Date.now()}`,
    mailboxId: mailbox.id,
    domainId: mailbox.domainId,
    payload: { email: mailbox.email, reason },
    maxAttempts: 1,
  }, () => provider.updateMailbox(mailbox.email, { state: suspended ? 'login_disabled' : 'active' }));
  return prisma.mailbox.update({
    where: { id: mailbox.id },
    data: suspended ? { status: 'suspended', suspendedAt: new Date(), suspensionReason: reason } : { status: 'active', suspendedAt: null, suspensionReason: null },
  });
}

export async function suspendMailbox(id: string, organizationId: string, userId: string): Promise<unknown> {
  const mailbox = await findOwned(id, organizationId);
  if (mailbox.status !== 'active') throw new AppError(409, 'CONFLICT', 'Only active mailboxes can be suspended.');
  try {
    const updated = await setMailboxSuspended(mailbox, true, 'customer');
    await createAuditLog({ action: 'MAILBOX_SUSPENDED', actorId: userId, organizationId, resourceType: 'Mailbox', resourceId: id });
    return toPublicMailbox({ ...updated, domain: mailbox.domain });
  } catch (err) {
    throw toCustomerError(err, 'The mailbox could not be suspended. Please try again.');
  }
}

export async function unsuspendMailbox(id: string, organizationId: string, userId: string): Promise<unknown> {
  const mailbox = await findOwned(id, organizationId);
  if (mailbox.status !== 'suspended') throw new AppError(409, 'CONFLICT', 'This mailbox is not suspended.');
  if (mailbox.suspensionReason && mailbox.suspensionReason !== 'customer') {
    throw new AppError(403, 'FORBIDDEN', mailbox.suspensionReason === 'billing' ? 'This mailbox is suspended because the subscription lapsed. Renew your plan to restore it.' : 'This mailbox was suspended by Aora support. Contact support to restore it.');
  }
  try {
    const updated = await setMailboxSuspended(mailbox, false, 'customer');
    await createAuditLog({ action: 'MAILBOX_UNSUSPENDED', actorId: userId, organizationId, resourceType: 'Mailbox', resourceId: id });
    return toPublicMailbox({ ...updated, domain: mailbox.domain });
  } catch (err) {
    throw toCustomerError(err, 'The mailbox could not be reactivated. Please try again.');
  }
}

// ── Delete ───────────────────────────────────────────────────────

export async function deleteMailbox(id: string, organizationId: string, userId: string, confirm: string | undefined, requestId?: string): Promise<void> {
  const mailbox = await findOwned(id, organizationId);
  if (!confirm || confirm.trim().toLowerCase() !== mailbox.email) {
    throw new AppError(422, 'CONFIRMATION_REQUIRED', `Type ${mailbox.email} to confirm. All email in this mailbox will be permanently deleted.`, { confirm: 'Does not match' });
  }
  const provider = getEmailProvider();
  try {
    await runJob({ organizationId, type: 'delete_mailbox', idempotencyKey: `mailbox:delete:${id}`, mailboxId: id, domainId: mailbox.domainId, payload: { email: mailbox.email }, maxAttempts: 3 }, async () => {
      const live = await provider.getMailbox(mailbox.email);
      if (live) await provider.deleteMailbox(mailbox.email);
    });
  } catch (err) {
    throw toCustomerError(err, 'The mailbox could not be deleted. Please try again.');
  }
  await prisma.mailbox.delete({ where: { id } });
  await createAuditLog({ action: 'MAILBOX_DELETED', actorId: userId, organizationId, resourceType: 'Mailbox', resourceId: id, metadata: { email: mailbox.email }, requestId });

  // Mailcow removes aliases that pointed only to this mailbox; mirror that locally.
  try {
    const live = new Set((await provider.listAliases(mailbox.domain.name)).map((a) => a.id));
    await prisma.forwarder.deleteMany({ where: { domainId: mailbox.domainId, providerForwarderId: { not: null, notIn: Array.from(live) } } });
  } catch (err) {
    logger.warn({ reason: describeFailure(err) }, 'Alias reconciliation after mailbox deletion failed');
  }
}

// ── Billing lifecycle helpers ────────────────────────────────────

export async function suspendOrganizationMailboxes(organizationId: string): Promise<{ suspended: number; failed: number }> {
  const mailboxes = await prisma.mailbox.findMany({ where: { organizationId, status: 'active' } });
  let suspended = 0; let failed = 0;
  for (const m of mailboxes) {
    try { await setMailboxSuspended(m, true, 'billing'); suspended++; } catch { failed++; }
  }
  return { suspended, failed };
}

export async function restoreBillingSuspensions(organizationId: string): Promise<{ restored: number; failed: number }> {
  const mailboxes = await prisma.mailbox.findMany({ where: { organizationId, status: 'suspended', suspensionReason: 'billing' } });
  let restored = 0; let failed = 0;
  for (const m of mailboxes) {
    try { await setMailboxSuspended(m, false, 'billing'); restored++; } catch { failed++; }
  }
  return { restored, failed };
}
