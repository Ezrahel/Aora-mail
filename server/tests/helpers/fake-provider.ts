import type {
  CreateAliasInput, CreateDomainInput, CreateMailboxInput, DkimRecord, DomainLimits, EmailProvider,
  ProviderAlias, ProviderDomain, ProviderMailbox, ServerStatus, UpdateMailboxInput,
} from '../../src/providers/email/email-provider.interface';

/** Records every call and keeps state like Mailcow would, so tests can assert on effects. */
export class FakeMailProvider implements EmailProvider {
  readonly name = 'fake';
  calls: { method: string; args: unknown[] }[] = [];
  domains = new Map<string, ProviderDomain & { limits?: DomainLimits }>();
  mailboxes = new Map<string, ProviderMailbox & { password?: string; sendLimit?: number }>();
  aliases = new Map<string, ProviderAlias>();
  /** Set to make the next call to `method` throw. */
  failNext: Record<string, unknown> = {};
  private aliasSeq = 1;

  private record(method: string, ...args: unknown[]): void {
    this.calls.push({ method, args });
    if (this.failNext[method]) {
      const err = this.failNext[method];
      delete this.failNext[method];
      throw err;
    }
  }
  callsTo(method: string): unknown[][] { return this.calls.filter((c) => c.method === method).map((c) => c.args); }

  isConfigured(): boolean { return true; }
  async createDomain(input: CreateDomainInput): Promise<ProviderDomain> {
    this.record('createDomain', input);
    const d = { name: input.domain, active: true, mailboxCount: 0, usedBytes: 0, totalQuotaBytes: input.limits.totalQuotaBytes, maxMailboxes: input.limits.maxMailboxes, tags: input.tags, limits: input.limits };
    this.domains.set(input.domain, d);
    return d;
  }
  async getDomain(domain: string): Promise<ProviderDomain | null> { this.record('getDomain', domain); return this.domains.get(domain) ?? null; }
  async updateDomainLimits(domain: string, limits: DomainLimits): Promise<void> { this.record('updateDomainLimits', domain, limits); const d = this.domains.get(domain); if (d) d.limits = limits; }
  async setDomainActive(domain: string, active: boolean): Promise<void> { this.record('setDomainActive', domain, active); const d = this.domains.get(domain); if (d) d.active = active; }
  async deleteDomain(domain: string): Promise<void> { this.record('deleteDomain', domain); this.domains.delete(domain); }
  async getDkim(domain: string): Promise<DkimRecord | null> { this.record('getDkim', domain); return this.domains.has(domain) ? { selector: 'dkim', host: 'dkim._domainkey', value: `v=DKIM1;k=rsa;t=s;s=email;p=KEY${domain}` } : null; }
  async ensureDkim(domain: string): Promise<DkimRecord> { this.record('ensureDkim', domain); return (await this.getDkim(domain))!; }
  async createMailbox(input: CreateMailboxInput): Promise<ProviderMailbox> {
    this.record('createMailbox', input);
    const email = `${input.localPart}@${input.domain}`;
    const m = { email, displayName: input.displayName ?? '', state: 'active' as const, quotaBytes: input.quotaBytes, usedBytes: 0, messages: 0, password: input.password };
    this.mailboxes.set(email, m);
    return m;
  }
  async getMailbox(email: string): Promise<ProviderMailbox | null> { this.record('getMailbox', email); return this.mailboxes.get(email) ?? null; }
  async listMailboxes(domain: string): Promise<ProviderMailbox[]> { this.record('listMailboxes', domain); return [...this.mailboxes.values()].filter((m) => m.email.endsWith(`@${domain}`)); }
  async updateMailbox(email: string, input: UpdateMailboxInput): Promise<void> {
    this.record('updateMailbox', email, input);
    const m = this.mailboxes.get(email);
    if (!m) return;
    if (input.state) m.state = input.state;
    if (input.quotaBytes) m.quotaBytes = input.quotaBytes;
    if (input.password) m.password = input.password;
  }
  async setMailboxSendLimit(email: string, perHour: number): Promise<void> { this.record('setMailboxSendLimit', email, perHour); const m = this.mailboxes.get(email); if (m) m.sendLimit = perHour; }
  async deleteMailbox(email: string): Promise<void> { this.record('deleteMailbox', email); this.mailboxes.delete(email); }
  async createAlias(input: CreateAliasInput): Promise<ProviderAlias> {
    this.record('createAlias', input);
    const a = { id: String(this.aliasSeq++), address: input.address, destinations: input.destinations, active: true };
    this.aliases.set(a.id, a);
    return a;
  }
  async listAliases(domain: string): Promise<ProviderAlias[]> { this.record('listAliases', domain); return [...this.aliases.values()].filter((a) => a.address.endsWith(`@${domain}`)); }
  async updateAlias(id: string, input: { destinations?: string[]; active?: boolean }): Promise<void> { this.record('updateAlias', id, input); const a = this.aliases.get(id); if (a && input.destinations) a.destinations = input.destinations; }
  async deleteAlias(id: string): Promise<void> { this.record('deleteAlias', id); this.aliases.delete(id); }
  async getServerStatus(): Promise<ServerStatus> { this.record('getServerStatus'); return { version: 'test', containers: [], storage: null }; }
}
