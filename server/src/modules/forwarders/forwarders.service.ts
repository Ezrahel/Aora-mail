import type { Forwarder } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { env } from '../../config/env';
import { AppError, notFound } from '../../common/errors/app-error';
import { getEmailProvider } from '../../providers/email/provider-registry';
import { toCustomerError } from '../../providers/email/provider-errors';
import { createAuditLog } from '../audit/audit.service';
import { getServiceState } from '../plans/plans.service';
import { runJob } from '../provisioning/provisioning.service';
import { localPartSchema, emailListSchema } from '../../common/validation/schemas';

function toPublic(f: Forwarder & { domain?: { name: string } | null }): Record<string, unknown> {
  const destinations = f.destination.split(',').map((d) => d.trim()).filter(Boolean);
  return {
    id: f.id,
    domainId: f.domainId,
    source: f.source,
    address: f.domain ? `${f.source}@${f.domain.name}` : f.source,
    destination: destinations.join(', '),
    destinations,
    kind: f.kind,
    createdAt: f.createdAt.toISOString(),
  };
}

export async function listForwarders(organizationId: string, domainId?: string): Promise<unknown[]> {
  const rows = await prisma.forwarder.findMany({
    where: { organizationId, ...(domainId ? { domainId } : {}) },
    include: { domain: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(toPublic);
}

/**
 * Classifies destinations. Internal destinations must be mailboxes this
 * organization owns — an alias cannot be pointed into another tenant's mailbox.
 */
async function classify(organizationId: string, destinations: string[]): Promise<'alias' | 'forward'> {
  const orgDomains = new Set((await prisma.domain.findMany({ where: { organizationId }, select: { name: true } })).map((d) => d.name));
  let external = false;
  for (const dest of destinations) {
    const domain = dest.split('@')[1];
    if (orgDomains.has(domain)) {
      const exists = await prisma.mailbox.findFirst({ where: { organizationId, email: dest } });
      if (!exists) throw new AppError(422, 'VALIDATION_ERROR', `${dest} is not a mailbox in your account.`, { destinations: 'Unknown mailbox' });
    } else {
      external = true;
    }
  }
  return external ? 'forward' : 'alias';
}

export async function createForwarder(
  organizationId: string,
  userId: string,
  input: { domainId: string; source: string; destinations: string[]; keepCopy?: boolean },
): Promise<unknown> {
  const source = localPartSchema.parse(input.source);
  const destinations = Array.from(new Set(emailListSchema.parse(input.destinations)));

  const domain = await prisma.domain.findFirst({ where: { id: input.domainId, organizationId } });
  if (!domain) throw notFound('Domain not found.');
  if (!domain.providerDomainId || domain.status === 'suspended' || domain.status === 'error') {
    throw new AppError(409, 'DOMAIN_NOT_VERIFIED', 'Finish setting up this domain first.');
  }
  const state = await getServiceState(organizationId);
  if (!state.entitlements || !state.canProvision) throw new AppError(403, 'SUBSCRIPTION_REQUIRED', 'An active plan is required.');

  const address = `${source}@${domain.name}`;
  if (destinations.includes(address)) throw new AppError(422, 'VALIDATION_ERROR', 'An address cannot forward to itself.', { destinations: 'Loop' });
  if (await prisma.forwarder.findFirst({ where: { domainId: domain.id, source } })) {
    throw new AppError(409, 'CONFLICT', 'This address already has forwarding configured.', { source: 'Already exists' });
  }
  const ownMailbox = await prisma.mailbox.findFirst({ where: { organizationId, email: address } });
  // Forwarding an existing mailbox: optionally keep a copy in it.
  const finalDestinations = ownMailbox && input.keepCopy ? Array.from(new Set([address, ...destinations])) : destinations;

  const kind = await classify(organizationId, destinations);
  if (kind === 'alias' && !state.entitlements.aliasesAllowed) throw new AppError(403, 'ENTITLEMENT_DENIED', 'Aliases are not included in your plan. Upgrade to add them.');
  if (kind === 'forward' && !state.entitlements.forwardingAllowed) throw new AppError(403, 'ENTITLEMENT_DENIED', 'Forwarding to external addresses is not included in your plan. Upgrade to enable it.');
  const count = await prisma.forwarder.count({ where: { domainId: domain.id } });
  if (count >= env.MAILCOW_DOMAIN_ALIAS_LIMIT) throw new AppError(403, 'ENTITLEMENT_DENIED', 'The alias limit for this domain has been reached.');

  const provider = getEmailProvider();
  let providerId: string;
  try {
    const { result } = await runJob({ organizationId, type: 'create_forwarder', idempotencyKey: `forwarder:create:${domain.id}:${source}:${Date.now()}`, domainId: domain.id, payload: { address, destinations: finalDestinations }, maxAttempts: 1 }, async () => {
      // Reconcile an alias left behind by an earlier unconfirmed attempt.
      const existing = (await provider.listAliases(domain.name)).find((a) => a.address.toLowerCase() === address);
      if (existing) {
        await provider.updateAlias(existing.id, { destinations: finalDestinations, active: true });
        return existing.id;
      }
      return (await provider.createAlias({ address, destinations: finalDestinations, comment: `aora:${organizationId}` })).id;
    });
    providerId = result!;
  } catch (err) {
    throw toCustomerError(err, 'The address could not be created. Please try again.');
  }

  const row = await prisma.forwarder.create({
    data: { organizationId, domainId: domain.id, source, destination: finalDestinations.join(','), kind, providerForwarderId: providerId },
    include: { domain: { select: { name: true } } },
  });
  await createAuditLog({ action: 'FORWARDER_CREATED', actorId: userId, organizationId, resourceType: 'Forwarder', resourceId: row.id, metadata: { address, kind, destinationCount: finalDestinations.length } });
  return toPublic(row);
}

export async function updateForwarder(id: string, organizationId: string, userId: string, rawDestinations: string[]): Promise<unknown> {
  const fwd = await prisma.forwarder.findFirst({ where: { id, organizationId }, include: { domain: true } });
  if (!fwd) throw notFound('Forwarding address not found.');
  const destinations = Array.from(new Set(emailListSchema.parse(rawDestinations)));
  const address = `${fwd.source}@${fwd.domain.name}`;
  if (destinations.includes(address) && destinations.length === 1) throw new AppError(422, 'VALIDATION_ERROR', 'Add at least one other destination.', { destinations: 'Loop' });
  const state = await getServiceState(organizationId);
  if (!state.entitlements) throw new AppError(403, 'SUBSCRIPTION_REQUIRED', 'An active plan is required.');
  const kind = await classify(organizationId, destinations.filter((d) => d !== address));
  if (kind === 'forward' && !state.entitlements.forwardingAllowed) throw new AppError(403, 'ENTITLEMENT_DENIED', 'Forwarding to external addresses is not included in your plan.');
  if (kind === 'alias' && !state.entitlements.aliasesAllowed) throw new AppError(403, 'ENTITLEMENT_DENIED', 'Aliases are not included in your plan.');
  if (!fwd.providerForwarderId) throw new AppError(409, 'CONFLICT', 'This address is not active on the mail server. Delete and recreate it.');
  try {
    await getEmailProvider().updateAlias(fwd.providerForwarderId, { destinations });
  } catch (err) {
    throw toCustomerError(err, 'The address could not be updated. Please try again.');
  }
  const row = await prisma.forwarder.update({ where: { id }, data: { destination: destinations.join(','), kind }, include: { domain: { select: { name: true } } } });
  await createAuditLog({ action: 'FORWARDER_CREATED', actorId: userId, organizationId, resourceType: 'Forwarder', resourceId: id, metadata: { updated: true, kind, destinationCount: destinations.length } });
  return toPublic(row);
}

export async function deleteForwarder(id: string, organizationId: string, userId: string): Promise<void> {
  const fwd = await prisma.forwarder.findFirst({ where: { id, organizationId }, include: { domain: true } });
  if (!fwd) throw notFound('Forwarding address not found.');
  if (fwd.providerForwarderId) {
    const provider = getEmailProvider();
    try {
      await runJob({ organizationId, type: 'delete_forwarder', idempotencyKey: `forwarder:delete:${id}`, domainId: fwd.domainId, payload: { address: `${fwd.source}@${fwd.domain.name}` }, maxAttempts: 3 }, async () => {
        const live = (await provider.listAliases(fwd.domain.name)).some((a) => a.id === fwd.providerForwarderId);
        if (live) await provider.deleteAlias(fwd.providerForwarderId!);
      });
    } catch (err) {
      throw toCustomerError(err, 'The address could not be removed. Please try again.');
    }
  }
  await prisma.forwarder.delete({ where: { id } });
  await createAuditLog({ action: 'FORWARDER_DELETED', actorId: userId, organizationId, resourceType: 'Forwarder', resourceId: id, metadata: { address: `${fwd.source}@${fwd.domain.name}` } });
}
