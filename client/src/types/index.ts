export type DomainStatus =
  | "pending"
  | "provisioning"
  | "dns_pending"
  | "dns_incomplete"
  | "verifying"
  | "verified"
  | "active"
  | "error"
  | "suspended";

export type MailboxStatus = "active" | "suspended" | "pending" | "error";

export type DnsRecordStatus = "verified" | "pending" | "optional" | "error" | "missing" | "configured";

export type DnsRecordType = "MX" | "TXT" | "CNAME" | "A";

export type SubscriptionStatus =
  | "active"
  | "past_due"
  | "cancelled"
  | "trialing"
  | "incomplete";

export type OnboardingStep =
  | "account"
  | "business"
  | "domain"
  | "plan"
  | "payment"
  | "dns"
  | "mailbox"
  | "complete";

export interface ApiResponse<T> {
  data: T;
  message?: string;
}

export interface ApiError {
  message: string;
  code?: string;
  fieldErrors?: Record<string, string>;
}

export type BillingInterval = "monthly" | "semiannual" | "yearly";

/** USD is the billing currency; NGN is offered only when the server has a rate. */
export type Currency = "USD" | "NGN";

export interface Plan {
  id: string;
  name: string;
  slug: "starter" | "business" | "pro";
  priceYearlyUsd: number;
  priceMonthlyUsd: number | null;
  /** Price for six months; null when not offered. */
  priceSemiannualUsd: number | null;
  /** Present only when NGN checkout is enabled. */
  priceYearlyNgn?: number | null;
  priceMonthlyNgn?: number | null;
  priceSemiannualNgn?: number | null;
  currencies?: Currency[];
  mailboxLimit: number;
  domainLimit: number;
  storageGbPerMailbox: number;
  features: string[];
  highlighted?: boolean;
}

export interface User {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  createdAt: string;
}

export interface Organization {
  id: string;
  name: string;
  ownerId: string;
}

export interface Domain {
  id: string;
  name: string;
  status: DomainStatus;
  organizationId: string;
  createdAt: string;
  verifiedAt?: string;
  ownershipVerified?: boolean;
  provisioned?: boolean;
  nextStep?: "verify_ownership" | "choose_plan" | "provisioning" | "configure_dns" | "active" | "suspended" | "error";
  lastDnsCheckAt?: string;
  problem?: string;
}

export interface DnsRecord {
  id: string;
  domainId: string;
  type: DnsRecordType;
  name: string;
  value: string;
  priority?: number;
  status: DnsRecordStatus;
  purpose: string;
  explanation: string;
  required?: boolean;
  /** What public DNS returned at the last check, or why it failed. */
  observed?: string;
  lastCheckedAt?: string;
}

export interface Mailbox {
  id: string;
  email: string;
  localPart: string;
  domainId: string;
  domainName: string;
  quotaBytes: number;
  usedBytes: number;
  status: MailboxStatus;
  createdAt: string;
  displayName?: string;
  suspensionReason?: "customer" | "billing" | "admin";
  sendLimitPerHour?: number | null;
  maxSendLimitPerHour?: number | null;
  maxQuotaBytes?: number | null;
  lastUsageSyncAt?: string;
  problem?: string;
}

export interface MailboxConnectionDetails {
  webmailUrl: string;
  imap: {
    host: string;
    port: number;
    encryption: string;
  };
  smtp: {
    host: string;
    port: number;
    encryption: string;
  };
  pop3?: { host: string; port: number; encryption: string };
  smtpAlternatives?: { port: number; encryption: string }[];
  authentication?: string;
  username: string;
}

export interface Subscription {
  id: string;
  planId: string;
  planName: string;
  status: SubscriptionStatus;
  /** List price for the current interval, in USD. */
  priceUsd: number;
  currency: "USD";
  billingInterval: BillingInterval;
  renewalDate: string;
  paymentStatus: "paid" | "pending" | "failed";
  /** Domains bought on top of the plan (Pro add-on). */
  extraDomains?: number;
  includedDomains?: number;
  domainAddonAvailable?: boolean;
  /** A prepaid switch to another plan that starts at `effectiveAt`. */
  pendingChange?: { planId: string; planName: string | null; interval: BillingInterval; effectiveAt: string; amountUsd: number } | null;
  /** Account credit in USD, spent automatically on the next purchase. */
  creditUsd?: number;
}

export type PlanChangeKind = "new" | "renew" | "upgrade" | "downgrade";

/** What buying a plan costs this customer right now. */
export interface PlanQuote {
  planId: string;
  kind: PlanChangeKind;
  /** What the customer pays now, after account credit. */
  amountUsd: number;
  /** Full price before credit. */
  grossUsd: number;
  creditAppliedUsd: number;
  /** Interval after checkout; upgrades keep the current one. */
  interval: BillingInterval;
  effectiveAt: string;
  periodEnd: string;
  extraDomains: number;
  blockedReason: string | null;
  warnings: string[];
}

export interface DomainAddonQuote {
  quantity: number;
  amountUsd: number;
  creditAppliedUsd: number;
  pricePerYearUsd: number;
  periodEnd: string | null;
  includedDomains: number;
  extraDomains: number;
  domainsInUse: number;
  maxQuantity: number;
  blockedReason: string | null;
}

export interface BillingQuotes {
  creditUsd: number;
  plans: PlanQuote[];
  domainAddon: DomainAddonQuote | null;
}

export interface Invoice {
  id: string;
  number: string;
  /** Major units of `currency`, e.g. 5.99. */
  amount: number;
  currency: string;
  status: "paid" | "pending" | "failed";
  issuedAt: string;
  paidAt?: string;
  description: string;
}

export interface Forwarder {
  id: string;
  domainId: string;
  source: string;
  address?: string;
  destination: string;
  destinations?: string[];
  kind?: "alias" | "forward";
  createdAt: string;
}

export interface AccountSummary {
  businessName: string;
  subscription: Subscription | null;
  accountStatus: "active" | "setup_required" | "suspended";
}

export interface EmailSummary {
  domainCount: number;
  mailboxCount: number;
  storageUsedBytes: number;
  storageAvailableBytes: number;
}

export interface SetupStatusItem {
  label: string;
  status: "done" | "pending" | "warning" | "error";
  detail?: string;
}

export interface SetupStatus {
  items: SetupStatusItem[];
}

export interface DashboardOverview {
  account: AccountSummary;
  email: EmailSummary;
  setup: SetupStatus;
}

export interface OnboardingState {
  currentStep: OnboardingStep;
  completedSteps: OnboardingStep[];
  selectedPlanId?: string;
  domainName?: string;
  businessName?: string;
}

export interface AuthSession {
  user: User;
  organization: Organization;
}

/** Registration never signs in: the emailed 6-digit code does. */
export interface RegisterResult {
  verificationRequired: true;
  email: string;
  codeSent: boolean;
  retryAfterSeconds: number;
}

export type DomainAvailabilityStatus =
  | "available"
  | "registered"
  | "connected"
  | "invalid"
  | "invalid_extension"
  | "restricted_extension"
  | "reserved"
  | "unknown";

export interface DomainCheckResult {
  domain: string;
  registrableDomain: string;
  extension: string;
  status: DomainAvailabilityStatus;
  /** True when the name can be added to Aora as a mail domain. */
  canConnect: boolean;
  message: string;
  source?: "rdap" | "dns";
  suggestions: Array<{ domain: string; status: "available" | "registered" | "unknown" }>;
}

export interface RegisterInput {
  name: string;
  businessName: string;
  email: string;
  password: string;
  acceptTerms: boolean;
}

export interface LoginInput {
  email: string;
  password: string;
  remember?: boolean;
}

export interface CreateDomainInput {
  name: string;
}

export interface CreateMailboxInput {
  localPart: string;
  domainId: string;
  password: string;
  displayName?: string;
}

export interface UpdateMailboxInput {
  displayName?: string;
  quotaBytes?: number;
  sendLimitPerHour?: number;
}
