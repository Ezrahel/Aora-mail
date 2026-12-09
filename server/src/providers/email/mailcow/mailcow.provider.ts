import { env } from '../../../config/env';
import { MailcowClient, MailcowError, getMailcowClient } from './mailcow.client';
import type {
  CreateAliasInput,
  CreateDomainInput,
  CreateMailboxInput,
  DkimRecord,
  DomainLimits,
  EmailProvider,
  MailboxActiveState,
  ProviderAlias,
  ProviderDomain,
  ProviderMailbox,
  ServerStatus,
  UpdateMailboxInput,
} from '../email-provider.interface';

const MIB = 1024 * 1024;
const toMiB = (bytes: number): number => Math.max(1, Math.floor(bytes / MIB));
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const isEmptyObject = (v: unknown): boolean =>
  v === null || v === undefined || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0) || (Array.isArray(v) && v.length === 0);

/** Maps Mailcow's `active` (1 active, 2 login disabled, 0 inactive). */
export function toActiveState(active: unknown): MailboxActiveState {
  const n = num(active);
  if (n === 1) return 'active';
  if (n === 2) return 'login_disabled';
  return 'inactive';
}
function fromActiveState(state: MailboxActiveState): 0 | 1 | 2 {
  return state === 'active' ? 1 : state === 'login_disabled' ? 2 : 0;
}

export function mapDomain(raw: Record<string, unknown>): ProviderDomain {
  return {
    name: String(raw.domain_name ?? ''),
    active: num(raw.active_int ?? raw.active) === 1,
    mailboxCount: num(raw.mboxes_in_domain),
    usedBytes: num(raw.bytes_total),
    totalQuotaBytes: num(raw.max_quota_for_domain),
    maxMailboxes: num(raw.max_num_mboxes_for_domain),
    tags: Array.isArray(raw.tags) ? (raw.tags as unknown[]).map(String) : [],
  };
}

export function mapMailbox(raw: Record<string, unknown>): ProviderMailbox {
  const lastLogin = Math.max(num(raw.last_imap_login), num(raw.last_smtp_login), num(raw.last_sogo_login), num(raw.last_pop3_login));
  return {
    email: String(raw.username ?? ''),
    displayName: String(raw.name ?? ''),
    state: toActiveState(raw.active_int ?? raw.active),
    quotaBytes: num(raw.quota),
    usedBytes: num(raw.quota_used),
    messages: num(raw.messages),
    lastLoginAt: lastLogin > 0 ? new Date(lastLogin * 1000).toISOString() : undefined,
  };
}

export function mapAlias(raw: Record<string, unknown>): ProviderAlias {
  return {
    id: String(raw.id ?? ''),
    address: String(raw.address ?? ''),
    destinations: String(raw.goto ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    active: num(raw.active_int ?? raw.active) === 1,
  };
}

/** Splits a DKIM TXT that Mailcow may return as quoted 255-char chunks. */
export function normaliseDkimTxt(txt: string): string {
  return txt.replace(/"\s*"/g, '').replace(/^"|"$/g, '').replace(/\s+/g, '').trim();
}

export class MailcowProvider implements EmailProvider {
  readonly name = 'mailcow';

  constructor(private readonly clientOverride?: MailcowClient) {}

  private get client(): MailcowClient {
    return this.clientOverride ?? getMailcowClient();
  }

  isConfigured(): boolean {
    return this.client.configured;
  }

  private domainAttrs(limits: DomainLimits): Record<string, number> {
    const maxquota = toMiB(limits.maxMailboxQuotaBytes);
    return {
      mailboxes: limits.maxMailboxes,
      aliases: limits.maxAliases,
      maxquota,
      defquota: maxquota,
      quota: Math.max(toMiB(limits.totalQuotaBytes), maxquota),
    };
  }

  async createDomain(input: CreateDomainInput): Promise<ProviderDomain> {
    await this.client.write('/add/domain', {
      domain: input.domain,
      ...this.domainAttrs(input.limits),
      active: 1,
      gal: 1,
      backupmx: 0,
      relay_all_recipients: 0,
      relay_unknown_only: 0,
      tags: input.tags,
      rl_value: input.limits.sendLimitPerHour,
      rl_frame: 'h',
      dkim_selector: env.MAILCOW_DKIM_SELECTOR,
      key_size: env.MAILCOW_DKIM_KEY_SIZE,
      restart_sogo: env.MAILCOW_RESTART_SOGO_ON_DOMAIN_ADD ? 1 : 0,
    }, { timeoutMs: Math.max(env.MAILCOW_TIMEOUT_MS, 90_000) });
    // Never report success from the write answer alone: read it back.
    const created = await this.getDomain(input.domain);
    if (!created) throw new MailcowError('invalid_response', 'Mailcow reported success but the domain is not present.', ['domain_missing_after_add']);
    return created;
  }

  async getDomain(domain: string): Promise<ProviderDomain | null> {
    const raw = await this.client.get<unknown>(`/get/domain/${encodeURIComponent(domain)}`);
    if (isEmptyObject(raw)) return null;
    const obj = (Array.isArray(raw) ? raw[0] : raw) as Record<string, unknown>;
    if (!obj || String(obj.domain_name ?? '').toLowerCase() !== domain.toLowerCase()) return null;
    return mapDomain(obj);
  }

  async updateDomainLimits(domain: string, limits: DomainLimits): Promise<void> {
    await this.client.write('/edit/domain', { items: [domain], attr: this.domainAttrs(limits) });
    await this.client.write('/edit/rl-domain', { items: [domain], attr: { rl_value: limits.sendLimitPerHour, rl_frame: 'h' } });
  }

  async setDomainActive(domain: string, active: boolean): Promise<void> {
    await this.client.write('/edit/domain', { items: [domain], attr: { active: active ? 1 : 0 } });
  }

  async deleteDomain(domain: string): Promise<void> {
    await this.client.write('/delete/domain', [domain]);
    // Mailcow keeps the DKIM key on domain deletion; remove it so a later
    // re-add by a different customer gets a fresh key.
    try {
      await this.client.write('/delete/dkim', [domain]);
    } catch {
      // Non-fatal: the domain itself is gone.
    }
  }

  async getDkim(domain: string): Promise<DkimRecord | null> {
    const raw = await this.client.get<Record<string, unknown>>(`/get/dkim/${encodeURIComponent(domain)}`);
    if (isEmptyObject(raw) || !raw.dkim_txt) return null;
    const selector = String(raw.dkim_selector ?? env.MAILCOW_DKIM_SELECTOR);
    return { selector, host: `${selector}._domainkey`, value: normaliseDkimTxt(String(raw.dkim_txt)) };
  }

  async ensureDkim(domain: string): Promise<DkimRecord> {
    const existing = await this.getDkim(domain);
    if (existing) return existing;
    await this.client.write('/add/dkim', { domains: domain, dkim_selector: env.MAILCOW_DKIM_SELECTOR, key_size: env.MAILCOW_DKIM_KEY_SIZE });
    const created = await this.getDkim(domain);
    if (!created) throw new MailcowError('invalid_response', 'DKIM key was not created.', ['dkim_missing_after_add']);
    return created;
  }

  async createMailbox(input: CreateMailboxInput): Promise<ProviderMailbox> {
    await this.client.write('/add/mailbox', {
      local_part: input.localPart,
      domain: input.domain,
      name: input.displayName ?? '',
      password: input.password,
      password2: input.password,
      quota: toMiB(input.quotaBytes),
      active: 1,
      force_pw_update: 0,
      tls_enforce_in: 0,
      tls_enforce_out: 0,
      tags: input.tags,
    });
    const email = `${input.localPart}@${input.domain}`;
    const created = await this.getMailbox(email);
    if (!created) throw new MailcowError('invalid_response', 'Mailcow reported success but the mailbox is not present.', ['mailbox_missing_after_add']);
    return created;
  }

  async getMailbox(email: string): Promise<ProviderMailbox | null> {
    const raw = await this.client.get<unknown>(`/get/mailbox/${encodeURIComponent(email)}`);
    if (isEmptyObject(raw)) return null;
    const obj = (Array.isArray(raw) ? raw[0] : raw) as Record<string, unknown>;
    if (!obj || String(obj.username ?? '').toLowerCase() !== email.toLowerCase()) return null;
    return mapMailbox(obj);
  }

  async listMailboxes(domain: string): Promise<ProviderMailbox[]> {
    const raw = await this.client.get<unknown>(`/get/mailbox/all/${encodeURIComponent(domain)}`);
    if (!Array.isArray(raw)) return [];
    return (raw as Record<string, unknown>[]).map(mapMailbox);
  }

  async updateMailbox(email: string, input: UpdateMailboxInput): Promise<void> {
    const attr: Record<string, unknown> = {};
    if (input.displayName !== undefined) attr.name = input.displayName;
    if (input.quotaBytes !== undefined) attr.quota = toMiB(input.quotaBytes);
    if (input.password !== undefined) { attr.password = input.password; attr.password2 = input.password; }
    if (input.state !== undefined) attr.active = fromActiveState(input.state);
    if (!Object.keys(attr).length) return;
    await this.client.write('/edit/mailbox', { items: [email], attr });
  }

  async setMailboxSendLimit(email: string, perHour: number): Promise<void> {
    await this.client.write('/edit/rl-mbox', { items: [email], attr: { rl_value: perHour, rl_frame: 'h' } });
  }

  async deleteMailbox(email: string): Promise<void> {
    await this.client.write('/delete/mailbox', [email]);
  }

  async createAlias(input: CreateAliasInput): Promise<ProviderAlias> {
    await this.client.write('/add/alias', {
      address: input.address,
      goto: input.destinations.join(','),
      active: 1,
      sogo_visible: 1,
      sender_allowed: 1,
      internal: 0,
      private_comment: input.comment?.slice(0, 160) ?? '',
    });
    // add/alias does not return the id; read it back by address.
    const domain = input.address.split('@')[1] ?? '';
    const match = (await this.listAliases(domain)).find((a) => a.address.toLowerCase() === input.address.toLowerCase());
    if (!match) throw new MailcowError('invalid_response', 'Mailcow reported success but the alias is not present.', ['alias_missing_after_add']);
    return match;
  }

  async listAliases(domain: string): Promise<ProviderAlias[]> {
    const raw = await this.client.get<unknown>(`/get/alias/all/${encodeURIComponent(domain)}`);
    if (!Array.isArray(raw)) return [];
    return (raw as Record<string, unknown>[]).map(mapAlias);
  }

  async updateAlias(id: string, input: { destinations?: string[]; active?: boolean }): Promise<void> {
    const attr: Record<string, unknown> = {};
    if (input.destinations) attr.goto = input.destinations.join(',');
    if (input.active !== undefined) attr.active = input.active ? 1 : 0;
    await this.client.write('/edit/alias', { items: [Number(id)], attr });
  }

  async deleteAlias(id: string): Promise<void> {
    await this.client.write('/delete/alias', [Number(id)]);
  }

  async getServerStatus(): Promise<ServerStatus> {
    const [version, containers, vmail] = await Promise.all([
      this.client.get<Record<string, unknown>>('/get/status/version').catch(() => null),
      this.client.get<Record<string, Record<string, unknown>> | null>('/get/status/containers').catch(() => null),
      this.client.get<Record<string, unknown>>('/get/status/vmail').catch(() => null),
    ]);
    return {
      version: version && typeof version.version === 'string' ? version.version : null,
      containers: containers && typeof containers === 'object'
        ? Object.values(containers).map((c) => ({ name: String(c.container ?? ''), state: String(c.state ?? 'unknown'), startedAt: c.started_at ? String(c.started_at) : undefined }))
        : null,
      storage: vmail && vmail.used ? { used: String(vmail.used), total: String(vmail.total), usedPercent: String(vmail.used_percent) } : null,
    };
  }
}

export const mailcowProvider = new MailcowProvider();
