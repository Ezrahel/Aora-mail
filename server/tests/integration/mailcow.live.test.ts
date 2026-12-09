/**
 * LIVE test against the real Mailcow. Skipped unless explicitly enabled:
 *
 *   MAILCOW_INTEGRATION=1 \
 *   MAILCOW_API_KEY=... \
 *   MAILCOW_TEST_DOMAIN=it-$(date +%s).aora-selftest.com \
 *   npm run test:integration
 *
 * It creates ONLY the throwaway domain named in MAILCOW_TEST_DOMAIN (which
 * must not exist yet, and must not be a production domain), exercises the
 * full lifecycle, and deletes everything it created. It never reads or
 * modifies any other domain or mailbox. Run it from the backend host whose
 * IP is allowed for the API key.
 */
import crypto from 'crypto';
import { MailcowProvider } from '../../src/providers/email/mailcow/mailcow.provider';
import { MailcowClient } from '../../src/providers/email/mailcow/mailcow.client';
import { checkMailcowAccess } from '../../src/modules/network/outbound-ip.service';

const enabled = process.env.MAILCOW_INTEGRATION === '1' && Boolean(process.env.MAILCOW_API_KEY) && Boolean(process.env.MAILCOW_TEST_DOMAIN);
const suite = enabled ? describe : describe.skip;
const GIB = 1024 ** 3;

suite('Mailcow live integration', () => {
  const domain = (process.env.MAILCOW_TEST_DOMAIN ?? '').toLowerCase();
  const client = new MailcowClient();
  const provider = new MailcowProvider(client);
  const mailbox = `it-user@${domain}`;
  const password = `It-${crypto.randomBytes(12).toString('base64url')}9!`;
  let aliasId: string | undefined;

  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (['joinaoramail.com'].some((d) => domain === d || domain.endsWith(`.${d}`))) throw new Error('Refusing to run against a production domain');
    const existing = await provider.getDomain(domain);
    if (existing) throw new Error(`${domain} already exists on Mailcow; choose a fresh throwaway domain`);
  });

  afterAll(async () => {
    // Best-effort cleanup of only what this test created.
    if (aliasId) await provider.deleteAlias(aliasId).catch(() => undefined);
    if (await provider.getMailbox(mailbox).catch(() => null)) await provider.deleteMailbox(mailbox).catch(() => undefined);
    if (await provider.getDomain(domain).catch(() => null)) await provider.deleteDomain(domain).catch(() => undefined);
  });

  it('is allowed to use the API from this host', async () => {
    const access = await checkMailcowAccess(client);
    expect(access.status).toBe('authorized');
  });

  it('creates a domain with limits and a DKIM key', async () => {
    const d = await provider.createDomain({ domain, tags: ['aora', 'aora-integration-test'], limits: { maxMailboxes: 2, maxMailboxQuotaBytes: GIB, totalQuotaBytes: 2 * GIB, maxAliases: 5, sendLimitPerHour: 20 } });
    expect(d.name).toBe(domain);
    expect(d.maxMailboxes).toBe(2);
    expect(d.tags).toContain('aora-integration-test');
    const dkim = await provider.ensureDkim(domain);
    expect(dkim.value).toMatch(/^v=DKIM1;.*p=/);
  });

  it('creates, suspends, reactivates and rate-limits a mailbox', async () => {
    const m = await provider.createMailbox({ domain, localPart: 'it-user', password, quotaBytes: GIB, tags: ['aora-integration-test'] });
    expect(m.state).toBe('active');
    await provider.setMailboxSendLimit(mailbox, 10);
    await provider.updateMailbox(mailbox, { state: 'login_disabled' });
    expect((await provider.getMailbox(mailbox))?.state).toBe('login_disabled');
    await provider.updateMailbox(mailbox, { state: 'active', quotaBytes: GIB / 2 });
    const after = await provider.getMailbox(mailbox);
    expect(after?.state).toBe('active');
    expect(after?.quotaBytes).toBe(GIB / 2);
  });

  it('rejects a quota above the domain limit (application-level error on HTTP 200)', async () => {
    await expect(provider.updateMailbox(mailbox, { quotaBytes: 50 * GIB })).rejects.toMatchObject({ kind: 'rejected' });
  });

  it('creates and removes an alias', async () => {
    const alias = await provider.createAlias({ address: `it-alias@${domain}`, destinations: [mailbox] });
    aliasId = alias.id;
    expect(alias.destinations).toEqual([mailbox]);
    await provider.deleteAlias(alias.id);
    aliasId = undefined;
    expect((await provider.listAliases(domain)).find((a) => a.address === `it-alias@${domain}`)).toBeUndefined();
  });

  it('deletes the mailbox and domain', async () => {
    await provider.deleteMailbox(mailbox);
    expect(await provider.getMailbox(mailbox)).toBeNull();
    await provider.deleteDomain(domain);
    expect(await provider.getDomain(domain)).toBeNull();
  });
});
