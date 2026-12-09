import { MailcowClient } from '../../src/providers/email/mailcow/mailcow.client';
import { MailcowProvider, mapMailbox, normaliseDkimTxt, toActiveState } from '../../src/providers/email/mailcow/mailcow.provider';

const GIB = 1024 ** 3;

/** Routes requests by path to canned answers and records the bodies sent. */
function providerWith(routes: Record<string, unknown>): { provider: MailcowProvider; sent: { path: string; body: unknown }[] } {
  const sent: { path: string; body: unknown }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const path = url.replace('https://m.test/api/v1', '');
    sent.push({ path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const key = Object.keys(routes).find((r) => path === r || path.startsWith(r));
    const answer = key ? routes[key] : [{ type: 'success', msg: 'ok' }];
    return new Response(JSON.stringify(answer), { status: 200 });
  }) as unknown as typeof fetch;
  const client = new MailcowClient({ baseUrl: 'https://m.test/api/v1', apiKey: 'k', fetchImpl });
  return { provider: new MailcowProvider(client), sent };
}

describe('MailcowProvider', () => {
  it('creates a domain with MiB quotas, rate limit and ownership tags, then reads it back', async () => {
    const { provider, sent } = providerWith({
      '/add/domain': [{ type: 'success', msg: ['domain_added', 'acme.ng'] }],
      '/get/domain/acme.ng': { domain_name: 'acme.ng', active_int: 1, mboxes_in_domain: 0, bytes_total: 0, max_quota_for_domain: 10 * GIB, max_num_mboxes_for_domain: 2, tags: ['aora', 'aora-org-o1'] },
    });
    const d = await provider.createDomain({
      domain: 'acme.ng',
      tags: ['aora', 'aora-org-o1'],
      limits: { maxMailboxes: 2, maxMailboxQuotaBytes: 5 * GIB, totalQuotaBytes: 10 * GIB, maxAliases: 100, sendLimitPerHour: 200 },
    });
    const body = sent.find((s) => s.path === '/add/domain')!.body as Record<string, unknown>;
    expect(body).toMatchObject({ domain: 'acme.ng', mailboxes: 2, maxquota: 5120, defquota: 5120, quota: 10240, aliases: 100, rl_value: 200, rl_frame: 'h', tags: ['aora', 'aora-org-o1'], active: 1, backupmx: 0 });
    expect(d.tags).toContain('aora-org-o1');
  });

  it('fails if Mailcow claims success but the domain is not there', async () => {
    const { provider } = providerWith({ '/add/domain': [{ type: 'success', msg: 'domain_added' }], '/get/domain/': {} });
    await expect(provider.createDomain({ domain: 'ghost.ng', tags: [], limits: { maxMailboxes: 1, maxMailboxQuotaBytes: GIB, totalQuotaBytes: GIB, maxAliases: 0, sendLimitPerHour: 10 } })).rejects.toThrow(/not present/);
  });

  it('returns null for an unknown domain ({} answer)', async () => {
    const { provider } = providerWith({ '/get/domain/': {} });
    await expect(provider.getDomain('nope.ng')).resolves.toBeNull();
  });

  it('suspends a mailbox as "login disabled" (active=2) so incoming mail is still accepted', async () => {
    const { provider, sent } = providerWith({});
    await provider.updateMailbox('a@acme.ng', { state: 'login_disabled' });
    expect(sent[0]).toEqual({ path: '/edit/mailbox', body: { items: ['a@acme.ng'], attr: { active: 2 } } });
  });

  it('sends the password twice (password2) and quota in MiB when creating a mailbox', async () => {
    const { provider, sent } = providerWith({ '/get/mailbox/': { username: 'info@acme.ng', active_int: 1, quota: 5 * GIB, quota_used: 0 } });
    await provider.createMailbox({ domain: 'acme.ng', localPart: 'info', password: 'S3cure-pass-123', quotaBytes: 5 * GIB, tags: ['aora'] });
    expect(sent[0].body).toMatchObject({ local_part: 'info', domain: 'acme.ng', password: 'S3cure-pass-123', password2: 'S3cure-pass-123', quota: 5120 });
  });

  it('reads the alias id back after add/alias (which does not return it)', async () => {
    const { provider } = providerWith({ '/get/alias/all/acme.ng': [{ id: 42, address: 'sales@acme.ng', goto: 'a@acme.ng,b@x.com', active: 1 }] });
    const alias = await provider.createAlias({ address: 'sales@acme.ng', destinations: ['a@acme.ng', 'b@x.com'] });
    expect(alias).toEqual({ id: '42', address: 'sales@acme.ng', destinations: ['a@acme.ng', 'b@x.com'], active: true });
  });

  it('maps usage and state from get/mailbox', () => {
    const m = mapMailbox({ username: 'a@b.ng', active_int: 2, quota: 100, quota_used: 40, messages: 3, last_imap_login: 1700000000 });
    expect(m).toMatchObject({ email: 'a@b.ng', state: 'login_disabled', quotaBytes: 100, usedBytes: 40, messages: 3 });
    expect(toActiveState(0)).toBe('inactive');
  });

  it('joins DKIM records split into 255-char quoted chunks', () => {
    expect(normaliseDkimTxt('"v=DKIM1;k=rsa;p=ABC" "DEF"')).toBe('v=DKIM1;k=rsa;p=ABCDEF');
  });
});
