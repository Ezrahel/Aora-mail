jest.mock('../../src/lib/prisma', () => {
  const { fakePrisma } = jest.requireActual('../helpers/fake-prisma');
  return { prisma: fakePrisma, default: fakePrisma };
});

import { fakePrisma } from '../helpers/fake-prisma';
import { FakeMailProvider } from '../helpers/fake-provider';
import { setEmailProvider } from '../../src/providers/email/provider-registry';
import { MailcowError } from '../../src/providers/email/mailcow/mailcow.client';
import * as domains from '../../src/modules/domains/domains.service';
import * as mailboxes from '../../src/modules/mailboxes/mailboxes.service';
import * as forwarders from '../../src/modules/forwarders/forwarders.service';
import { ownershipValue, type DnsResolver } from '../../src/modules/dns/mail-dns';
import { AppError } from '../../src/common/errors/app-error';

const GIB = 1024 ** 3;
const dump = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
const HOST = 'mail.joinaoramail.com';

/** DNS as the customer has published it, keyed by name. */
let dns: { txt: Record<string, string[]>; mx: Record<string, { exchange: string; priority: number }[]> };
const resolver: DnsResolver = {
  txt: async (n) => dns.txt[n] ?? [],
  mx: async (n) => dns.mx[n] ?? [],
  cname: async () => [],
};

let provider: FakeMailProvider;

function seedOrg(id: string, opts: { plan?: 'starter' | 'business' | null } = {}): void {
  fakePrisma.tables.organization.push({ id, name: id, slug: id, ownerId: `u-${id}`, createdAt: new Date() });
  fakePrisma.tables.user.push({ id: `u-${id}`, email: `${id}@owner.test`, name: id, isPlatformAdmin: false });
  fakePrisma.tables.organizationMember.push({ id: `m-${id}`, organizationId: id, userId: `u-${id}`, role: 'owner' });
  if (opts.plan) {
    fakePrisma.tables.subscription.push({ id: `s-${id}`, organizationId: id, planId: `plan_${opts.plan}`, status: 'active', createdAt: new Date(), currentPeriodEnd: new Date(Date.now() + 1e10) });
  }
}

async function activeDomain(orgId: string, name: string): Promise<string> {
  const d = (await domains.createDomain(orgId, `u-${orgId}`, name)) as { id: string };
  const row = fakePrisma.tables.domain.find((x) => x.id === d.id)!;
  dns.txt[`_aora-verification.${name}`] = [ownershipValue(row.ownershipToken)];
  dns.mx[name] = [{ exchange: HOST, priority: 10 }];
  dns.txt[name] = [`v=spf1 mx a:${HOST} ~all`];
  dns.txt[`dkim._domainkey.${name}`] = [`v=DKIM1;k=rsa;t=s;s=email;p=KEY${name}`];
  await domains.verifyDomain(d.id, orgId, `u-${orgId}`);
  return d.id;
}

beforeEach(() => {
  fakePrisma.reset();
  provider = new FakeMailProvider();
  setEmailProvider(provider);
  domains.setDnsResolver(resolver);
  dns = { txt: {}, mx: {} };
  fakePrisma.tables.plan.push(
    { id: 'plan_starter', name: 'Starter', slug: 'starter', annualPrice: 800000, maxMailboxes: 1, mailboxQuotaGb: 5, maxDomains: 1, aliasesAllowed: false, forwardingAllowed: false, migrationIncluded: false, sendLimitPerHour: 100 },
    { id: 'plan_business', name: 'Business', slug: 'business', annualPrice: 2000000, maxMailboxes: 5, mailboxQuotaGb: 10, maxDomains: 2, aliasesAllowed: true, forwardingAllowed: true, migrationIncluded: false, sendLimitPerHour: 200 },
  );
});

describe('domain onboarding', () => {
  it('does not touch Mailcow until ownership is proven', async () => {
    seedOrg('o1', { plan: 'business' });
    const d = (await domains.createDomain('o1', 'u-o1', 'Acme.NG')) as { id: string; name: string; nextStep: string };
    expect(d.name).toBe('acme.ng');
    expect(d.nextStep).toBe('verify_ownership');

    const res = await domains.verifyDomain(d.id, 'o1', 'u-o1');
    expect(res.message).toMatch(/could not find your verification/);
    expect(provider.callsTo('createDomain')).toHaveLength(0);
  });

  it('waits for a paid plan after ownership is proven', async () => {
    seedOrg('o1');
    const d = (await domains.createDomain('o1', 'u-o1', 'acme.ng')) as { id: string };
    const token = fakePrisma.tables.domain[0].ownershipToken;
    dns.txt['_aora-verification.acme.ng'] = [ownershipValue(token)];
    const res = await domains.verifyDomain(d.id, 'o1', 'u-o1');
    expect(res.message).toMatch(/Choose a plan/);
    expect((res.domain as { ownershipVerified: boolean }).ownershipVerified).toBe(true);
    expect(provider.callsTo('createDomain')).toHaveLength(0);
  });

  it('provisions with plan-derived limits and activates once MX/SPF/DKIM verify', async () => {
    seedOrg('o1', { plan: 'business' });
    const id = await activeDomain('o1', 'acme.ng');
    const [[created]] = provider.callsTo('createDomain') as [[{ limits: Record<string, number>; tags: string[] }]];
    expect(created.limits).toEqual({ maxMailboxes: 5, maxMailboxQuotaBytes: 10 * GIB, totalQuotaBytes: 50 * GIB, maxAliases: 100, sendLimitPerHour: 1000 });
    expect(created.tags).toEqual(['aora', 'aora-org-o1']);
    const row = fakePrisma.tables.domain.find((x) => x.id === id)!;
    expect(row.status).toBe('active');
    // The DKIM value shown to the customer comes from Mailcow, not a placeholder.
    expect(fakePrisma.tables.dnsRecord.find((r) => r.host === 'dkim._domainkey')?.value).toBe('v=DKIM1;k=rsa;t=s;s=email;p=KEYacme.ng');
  });

  it('refuses to adopt a domain that already exists on Mailcow for someone else', async () => {
    seedOrg('o1', { plan: 'business' });
    provider.domains.set('taken.ng', { name: 'taken.ng', active: true, mailboxCount: 3, usedBytes: 0, totalQuotaBytes: 0, maxMailboxes: 3, tags: ['aora', 'aora-org-OTHER'] });
    const d = (await domains.createDomain('o1', 'u-o1', 'taken.ng')) as { id: string };
    dns.txt['_aora-verification.taken.ng'] = [ownershipValue(fakePrisma.tables.domain[0].ownershipToken)];
    await domains.verifyDomain(d.id, 'o1', 'u-o1');
    expect(provider.callsTo('createDomain')).toHaveLength(0);
    expect(provider.callsTo('updateDomainLimits')).toHaveLength(0);
    expect(fakePrisma.tables.domain[0].status).toBe('error');
    // The failure is recorded for operators without secrets.
    expect(fakePrisma.tables.provisioningJob[0].error).toMatch(/CONFLICT/);
  });

  it('rejects the platform\'s own domains', async () => {
    seedOrg('o1', { plan: 'business' });
    await expect(domains.createDomain('o1', 'u-o1', 'joinaoramail.com')).rejects.toThrow(/cannot be used/);
    await expect(domains.createDomain('o1', 'u-o1', 'evil.joinaoramail.com')).rejects.toThrow(/cannot be used/);
  });

  it('requires typing the domain name to delete, and keeps the record if Mailcow fails', async () => {
    seedOrg('o1', { plan: 'business' });
    const id = await activeDomain('o1', 'acme.ng');
    await expect(domains.deleteDomain(id, 'o1', 'u-o1', 'wrong.ng')).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    provider.failNext.deleteDomain = new MailcowError('timeout', 'slow');
    await expect(domains.deleteDomain(id, 'o1', 'u-o1', 'acme.ng')).rejects.toBeInstanceOf(AppError);
    expect(fakePrisma.tables.domain).toHaveLength(1);
    await domains.deleteDomain(id, 'o1', 'u-o1', 'acme.ng');
    expect(fakePrisma.tables.domain).toHaveLength(0);
    expect(provider.domains.has('acme.ng')).toBe(false);
  });
});

describe('mailboxes', () => {
  it('creates a mailbox with the plan quota (ignoring client input) and never stores the password', async () => {
    seedOrg('o1', { plan: 'business' });
    const domainId = await activeDomain('o1', 'acme.ng');
    const mb = (await mailboxes.createMailbox('o1', 'u-o1', { localPart: 'Info', domainId, password: 'Str0ng-Passw0rd!' })) as { email: string; status: string; quotaBytes: number };
    expect(mb).toMatchObject({ email: 'info@acme.ng', status: 'active', quotaBytes: 10 * GIB });
    expect(provider.mailboxes.get('info@acme.ng')?.sendLimit).toBe(200);
    const persisted = dump([fakePrisma.tables.provisioningJob, fakePrisma.tables.mailbox, fakePrisma.tables.auditLog]);
    expect(persisted).not.toContain('Str0ng-Passw0rd!');
  });

  it('enforces the plan mailbox limit on the server', async () => {
    seedOrg('o1', { plan: 'starter' });
    const domainId = await activeDomain('o1', 'acme.ng');
    await mailboxes.createMailbox('o1', 'u-o1', { localPart: 'one', domainId, password: 'Str0ng-Passw0rd!' });
    await expect(mailboxes.createMailbox('o1', 'u-o1', { localPart: 'two', domainId, password: 'Str0ng-Passw0rd!' })).rejects.toMatchObject({ code: 'MAILBOX_LIMIT_EXCEEDED' });
    expect(provider.callsTo('createMailbox')).toHaveLength(1);
  });

  it('rejects a quota above the plan and below current usage', async () => {
    seedOrg('o1', { plan: 'starter' });
    const domainId = await activeDomain('o1', 'acme.ng');
    const mb = (await mailboxes.createMailbox('o1', 'u-o1', { localPart: 'info', domainId, password: 'Str0ng-Passw0rd!' })) as { id: string };
    await expect(mailboxes.updateMailbox(mb.id, 'o1', 'u-o1', { quotaBytes: 6 * GIB })).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });
    fakePrisma.tables.mailbox[0].usedBytes = BigInt(2 * GIB);
    await expect(mailboxes.updateMailbox(mb.id, 'o1', 'u-o1', { quotaBytes: 1 * GIB })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await mailboxes.updateMailbox(mb.id, 'o1', 'u-o1', { quotaBytes: 3 * GIB });
    expect(provider.mailboxes.get('info@acme.ng')?.quotaBytes).toBe(3 * GIB);
  });

  it('does not report success when Mailcow rejects the mailbox, and frees the address', async () => {
    seedOrg('o1', { plan: 'business' });
    const domainId = await activeDomain('o1', 'acme.ng');
    provider.failNext.createMailbox = new MailcowError('rejected', 'x', ['password_complexity'], 200);
    await expect(mailboxes.createMailbox('o1', 'u-o1', { localPart: 'info', domainId, password: 'weakpassword1' })).rejects.toMatchObject({ statusCode: 422 });
    expect(fakePrisma.tables.mailbox).toHaveLength(0);
  });

  it('keeps an ambiguous (timed-out) mailbox in error state and adopts it on retry', async () => {
    seedOrg('o1', { plan: 'business' });
    const domainId = await activeDomain('o1', 'acme.ng');
    // Mailcow actually created it, but our request timed out.
    provider.failNext.setMailboxSendLimit = new MailcowError('timeout', 'slow');
    await expect(mailboxes.createMailbox('o1', 'u-o1', { localPart: 'info', domainId, password: 'Str0ng-Passw0rd!' })).rejects.toBeInstanceOf(AppError);
    const row = fakePrisma.tables.mailbox[0];
    expect(row.status).toBe('error');
    await mailboxes.retryMailbox(row.id, 'o1', 'u-o1', 'An0ther-Passw0rd!');
    expect(fakePrisma.tables.mailbox[0].status).toBe('active');
    expect(provider.callsTo('createMailbox')).toHaveLength(1); // adopted, not duplicated
    expect(provider.mailboxes.get('info@acme.ng')?.password).toBe('An0ther-Passw0rd!');
  });

  it('suspends with "login disabled" and blocks customers from lifting a billing suspension', async () => {
    seedOrg('o1', { plan: 'business' });
    const domainId = await activeDomain('o1', 'acme.ng');
    const mb = (await mailboxes.createMailbox('o1', 'u-o1', { localPart: 'info', domainId, password: 'Str0ng-Passw0rd!' })) as { id: string };
    await mailboxes.suspendMailbox(mb.id, 'o1', 'u-o1');
    expect(provider.mailboxes.get('info@acme.ng')?.state).toBe('login_disabled');
    await mailboxes.unsuspendMailbox(mb.id, 'o1', 'u-o1');
    expect(provider.mailboxes.get('info@acme.ng')?.state).toBe('active');

    await mailboxes.suspendOrganizationMailboxes('o1');
    await expect(mailboxes.unsuspendMailbox(mb.id, 'o1', 'u-o1')).rejects.toMatchObject({ statusCode: 403 });
    await mailboxes.restoreBillingSuspensions('o1');
    expect(fakePrisma.tables.mailbox[0].status).toBe('active');
  });

  it('returns a generated reset password once, without storing it', async () => {
    seedOrg('o1', { plan: 'business' });
    const domainId = await activeDomain('o1', 'acme.ng');
    const mb = (await mailboxes.createMailbox('o1', 'u-o1', { localPart: 'info', domainId, password: 'Str0ng-Passw0rd!' })) as { id: string };
    const { temporaryPassword } = await mailboxes.resetMailboxPassword(mb.id, 'o1', 'u-o1');
    expect(temporaryPassword).toHaveLength(20);
    expect(provider.mailboxes.get('info@acme.ng')?.password).toBe(temporaryPassword);
    expect(dump(fakePrisma.tables)).not.toContain(temporaryPassword!);
  });
});

describe('customer isolation', () => {
  it('treats another tenant\'s domain and mailbox ids as not found', async () => {
    seedOrg('o1', { plan: 'business' });
    seedOrg('o2', { plan: 'business' });
    const domainId = await activeDomain('o1', 'acme.ng');
    const mb = (await mailboxes.createMailbox('o1', 'u-o1', { localPart: 'ceo', domainId, password: 'Str0ng-Passw0rd!' })) as { id: string };

    await expect(domains.getDomain(domainId, 'o2')).rejects.toMatchObject({ statusCode: 404 });
    await expect(domains.getDnsRecords(domainId, 'o2')).rejects.toMatchObject({ statusCode: 404 });
    await expect(domains.deleteDomain(domainId, 'o2', 'u-o2', 'acme.ng')).rejects.toMatchObject({ statusCode: 404 });
    await expect(mailboxes.getMailbox(mb.id, 'o2')).rejects.toMatchObject({ statusCode: 404 });
    await expect(mailboxes.resetMailboxPassword(mb.id, 'o2', 'u-o2')).rejects.toMatchObject({ statusCode: 404 });
    await expect(mailboxes.deleteMailbox(mb.id, 'o2', 'u-o2', 'ceo@acme.ng')).rejects.toMatchObject({ statusCode: 404 });
    await expect(mailboxes.createMailbox('o2', 'u-o2', { localPart: 'x', domainId, password: 'Str0ng-Passw0rd!' })).rejects.toMatchObject({ statusCode: 404 });
    expect(await mailboxes.listMailboxesUnpaginated('o2')).toEqual([]);
    expect(provider.callsTo('updateMailbox')).toHaveLength(0);
    expect(provider.callsTo('deleteMailbox')).toHaveLength(0);
  });

  it('cannot claim a domain another tenant has verified', async () => {
    seedOrg('o1', { plan: 'business' });
    seedOrg('o2', { plan: 'business' });
    await activeDomain('o1', 'acme.ng');
    await expect(domains.createDomain('o2', 'u-o2', 'acme.ng')).rejects.toMatchObject({ statusCode: 409 });
  });

  it('cannot point an alias into another tenant\'s mailbox domain', async () => {
    seedOrg('o1', { plan: 'business' });
    seedOrg('o2', { plan: 'business' });
    const d1 = await activeDomain('o1', 'acme.ng');
    await activeDomain('o2', 'rival.ng');
    await mailboxes.createMailbox('o1', 'u-o1', { localPart: 'info', domainId: d1, password: 'Str0ng-Passw0rd!' });
    // An external destination is a "forward" (allowed by plan); an own mailbox is an "alias".
    const alias = (await forwarders.createForwarder('o1', 'u-o1', { domainId: d1, source: 'sales', destinations: ['info@acme.ng'] })) as { kind: string };
    expect(alias.kind).toBe('alias');
    await expect(forwarders.createForwarder('o1', 'u-o1', { domainId: d1, source: 'hr', destinations: ['ghost@acme.ng'] })).rejects.toMatchObject({ statusCode: 422 });
    const domain2 = fakePrisma.tables.domain.find((d) => d.name === 'rival.ng')!;
    await expect(forwarders.createForwarder('o1', 'u-o1', { domainId: domain2.id, source: 'x', destinations: ['a@b.com'] })).rejects.toMatchObject({ statusCode: 404 });
  });

  it('enforces alias/forwarding entitlements', async () => {
    seedOrg('o1', { plan: 'starter' });
    const d1 = await activeDomain('o1', 'acme.ng');
    await expect(forwarders.createForwarder('o1', 'u-o1', { domainId: d1, source: 'sales', destinations: ['me@gmail.com'] })).rejects.toMatchObject({ code: 'ENTITLEMENT_DENIED' });
    expect(provider.callsTo('createAlias')).toHaveLength(0);
  });
});
