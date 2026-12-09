/**
 * Provider-neutral contract for mail infrastructure.
 * Application modules depend on this, never on a concrete provider.
 * All sizes are bytes unless a field name says otherwise.
 */

export interface DomainLimits {
  maxMailboxes: number;
  /** Largest quota a single mailbox may have. */
  maxMailboxQuotaBytes: number;
  /** Total quota for all mailboxes of the domain. */
  totalQuotaBytes: number;
  maxAliases: number;
  /** Outbound messages per hour for the whole domain. */
  sendLimitPerHour: number;
}

export interface CreateDomainInput {
  domain: string;
  limits: DomainLimits;
  /** Ownership markers stored on the provider object for reconciliation. */
  tags: string[];
}

export interface ProviderDomain {
  name: string;
  active: boolean;
  mailboxCount: number;
  usedBytes: number;
  totalQuotaBytes: number;
  maxMailboxes: number;
  tags: string[];
}

export interface DkimRecord {
  selector: string;
  /** Host relative to the domain, e.g. `dkim._domainkey`. */
  host: string;
  /** Exact TXT record content. */
  value: string;
}

export type MailboxActiveState = 'active' | 'login_disabled' | 'inactive';

export interface CreateMailboxInput {
  domain: string;
  localPart: string;
  displayName?: string;
  password: string;
  quotaBytes: number;
  tags: string[];
}

export interface UpdateMailboxInput {
  displayName?: string;
  quotaBytes?: number;
  password?: string;
  state?: MailboxActiveState;
}

export interface ProviderMailbox {
  email: string;
  displayName: string;
  state: MailboxActiveState;
  quotaBytes: number;
  usedBytes: number;
  messages: number;
  lastLoginAt?: string;
}

export interface CreateAliasInput {
  address: string;
  destinations: string[];
  comment?: string;
}

export interface ProviderAlias {
  id: string;
  address: string;
  destinations: string[];
  active: boolean;
}

export interface ServerStatus {
  version: string | null;
  containers: { name: string; state: string; startedAt?: string }[] | null;
  storage: { used: string; total: string; usedPercent: string } | null;
}

export interface EmailProvider {
  readonly name: string;
  isConfigured(): boolean;

  createDomain(input: CreateDomainInput): Promise<ProviderDomain>;
  getDomain(domain: string): Promise<ProviderDomain | null>;
  updateDomainLimits(domain: string, limits: DomainLimits): Promise<void>;
  setDomainActive(domain: string, active: boolean): Promise<void>;
  deleteDomain(domain: string): Promise<void>;
  getDkim(domain: string): Promise<DkimRecord | null>;
  ensureDkim(domain: string): Promise<DkimRecord>;

  createMailbox(input: CreateMailboxInput): Promise<ProviderMailbox>;
  getMailbox(email: string): Promise<ProviderMailbox | null>;
  listMailboxes(domain: string): Promise<ProviderMailbox[]>;
  updateMailbox(email: string, input: UpdateMailboxInput): Promise<void>;
  setMailboxSendLimit(email: string, perHour: number): Promise<void>;
  deleteMailbox(email: string): Promise<void>;

  createAlias(input: CreateAliasInput): Promise<ProviderAlias>;
  listAliases(domain: string): Promise<ProviderAlias[]>;
  updateAlias(id: string, input: { destinations?: string[]; active?: boolean }): Promise<void>;
  deleteAlias(id: string): Promise<void>;

  getServerStatus(): Promise<ServerStatus>;
}
