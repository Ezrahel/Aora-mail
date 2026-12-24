import type {
  ApiResponse,
  AuthSession,
  BillingInterval,
  Currency,
  DomainCheckResult,
  RegisterResult,
  CreateDomainInput,
  CreateMailboxInput,
  DashboardOverview,
  DnsRecord,
  Domain,
  Forwarder,
  Invoice,
  LoginInput,
  Mailbox,
  MailboxConnectionDetails,
  OnboardingState,
  OnboardingStep,
  RegisterInput,
  Subscription,
  BillingQuotes,
  UpdateMailboxInput,
} from "@/types";
import { USE_MOCK_API, API_BASE_URL } from "@/lib/constants/site";
import { ApiClientError } from "@/lib/api/errors";
import { mockApi } from "@/lib/api/mock/adapter";
import { PLANS } from "@/lib/constants/plans";

async function http<T>(
  path: string,
  init?: RequestInit,
): Promise<ApiResponse<T>> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(typeof document !== "undefined" && !["GET", "HEAD"].includes(init?.method ?? "GET")
        ? { "X-CSRF-Token": document.cookie.split("; ").find((entry) => entry.startsWith("aora_csrf="))?.split("=")[1] ?? "" }
        : {}),
      ...(init?.headers ?? {}),
    },
    credentials: "include",
  });

  const raw = (await response.json().catch(() => ({}))) as ApiResponse<T> & {
    message?: string;
    code?: string;
    fieldErrors?: Record<string, string>;
    error?: { message?: string; code?: string; fieldErrors?: Record<string, string> };
  };

  if (!response.ok) {
    const err = raw.error ?? { message: raw.message, code: raw.code, fieldErrors: raw.fieldErrors };
    throw new ApiClientError(response.status, {
      message: err.message ?? "Something went wrong. Please try again.",
      code: err.code,
      fieldErrors: err.fieldErrors,
    });
  }

  return raw as ApiResponse<T>;
}

/** Typed API client. Uses mock adapters until the backend is available. */
export const api = {
  register: (input: RegisterInput) =>
    USE_MOCK_API ? mockApi.register(input) : http<RegisterResult>("/auth/register", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  /** Confirms the emailed 6-digit code and opens the session. */
  verifyCode: (email: string, code: string) =>
    USE_MOCK_API
      ? mockApi.verifyCode(email, code)
      : http<AuthSession>("/auth/verify-code", { method: "POST", body: JSON.stringify({ email, code }) }),

  resendCode: (email: string) =>
    USE_MOCK_API
      ? mockApi.resendCode()
      : http<{ sent: true; retryAfterSeconds: number }>("/auth/resend-code", { method: "POST", body: JSON.stringify({ email }) }),

  /** Live availability and extension check; public, works before sign-in. */
  checkDomain: (name: string, signal?: AbortSignal) =>
    USE_MOCK_API
      ? mockApi.checkDomain(name)
      : http<DomainCheckResult>(`/domain-check?name=${encodeURIComponent(name)}`, { signal }),

  login: (input: LoginInput) =>
    USE_MOCK_API ? mockApi.login(input) : http<AuthSession>("/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  logout: () =>
    USE_MOCK_API ? mockApi.logout() : http<{ success: true }>("/auth/logout", {
      method: "POST",
    }),

  getSession: () =>
    USE_MOCK_API
      ? mockApi.getSession()
      : http<AuthSession | null>("/auth/session"),

  forgotPassword: (email: string) =>
    USE_MOCK_API
      ? mockApi.forgotPassword(email)
      : http<{ sent: true }>("/auth/forgot-password", {
          method: "POST",
          body: JSON.stringify({ email }),
        }),

  resetPassword: (token: string, password: string) => http<{ success: true }>("/auth/reset-password", { method: "POST", body: JSON.stringify({ token, password }) }),

  verifyEmail: (token: string) =>
    USE_MOCK_API
      ? mockApi.verifyEmail()
      : http<{ verified: true }>("/auth/verify-email", { method: "POST", body: JSON.stringify({ token }) }),

  getDashboard: () =>
    USE_MOCK_API
      ? mockApi.getDashboard()
      : http<DashboardOverview>("/dashboard"),

  listDomains: () =>
    USE_MOCK_API ? mockApi.listDomains() : http<Domain[]>("/domains"),

  createDomain: (input: CreateDomainInput) =>
    USE_MOCK_API
      ? mockApi.createDomain(input)
      : http<Domain>("/domains", {
          method: "POST",
          body: JSON.stringify(input),
        }),

  removeDomain: (domainId: string, confirm: string) =>
    USE_MOCK_API
      ? mockApi.removeDomain(domainId)
      : http<{ success: true }>(`/domains/${encodeURIComponent(domainId)}`, { method: "DELETE", body: JSON.stringify({ confirm }) }),

  getDnsRecords: (domainId: string) =>
    USE_MOCK_API
      ? mockApi.getDnsRecords(domainId)
      : http<DnsRecord[]>(`/domains/${domainId}/dns`),

  verifyDomain: (domainId: string) =>
    USE_MOCK_API
      ? mockApi.verifyDomain(domainId)
      : http<Domain>(`/domains/${domainId}/verify`, { method: "POST" }),

  listMailboxes: () =>
    USE_MOCK_API ? mockApi.listMailboxes() : http<Mailbox[]>("/mailboxes"),

  getMailbox: (id: string) =>
    USE_MOCK_API
      ? mockApi.getMailbox(id)
      : http<Mailbox>(`/mailboxes/${id}`),

  getMailboxConnection: (id: string) =>
    USE_MOCK_API
      ? mockApi.getMailboxConnection(id)
      : http<MailboxConnectionDetails>(`/mailboxes/${id}/connection`),

  createMailbox: (input: CreateMailboxInput) =>
    USE_MOCK_API
      ? mockApi.createMailbox(input)
      : http<Mailbox>("/mailboxes", {
          method: "POST",
          body: JSON.stringify(input),
        }),

  deleteMailbox: (id: string, confirm: string) =>
    USE_MOCK_API
      ? mockApi.deleteMailbox(id)
      : http<{ success: true }>(`/mailboxes/${encodeURIComponent(id)}`, { method: "DELETE", body: JSON.stringify({ confirm }) }),

  /** Without a password the server generates one and returns it once. */
  resetMailboxPassword: (id: string, password?: string) =>
    USE_MOCK_API
      ? mockApi.resetMailboxPassword(id)
      : http<{ temporaryPassword?: string }>(`/mailboxes/${encodeURIComponent(id)}/reset-password`, {
          method: "POST",
          body: JSON.stringify(password ? { password } : {}),
        }),

  retryMailbox: (id: string, password: string) =>
    http<Mailbox>(`/mailboxes/${encodeURIComponent(id)}/retry`, { method: "POST", body: JSON.stringify({ password }) }),
  updateMailbox: (id: string, input: UpdateMailboxInput) =>
    http<Mailbox>(`/mailboxes/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }),
  refreshMailboxUsage: (id: string) =>
    http<Mailbox>(`/mailboxes/${encodeURIComponent(id)}/refresh-usage`, { method: "POST" }),

  suspendMailbox: (id: string) => http<Mailbox>(`/mailboxes/${id}/suspend`, { method: "POST" }),
  unsuspendMailbox: (id: string) => http<Mailbox>(`/mailboxes/${id}/unsuspend`, { method: "POST" }),

  listForwarders: (domainId?: string) => http<Forwarder[]>(`/forwarders${domainId ? `?domainId=${encodeURIComponent(domainId)}` : ""}`),
  createForwarder: (input: { domainId: string; source: string; destinations: string[]; keepCopy?: boolean }) => http<Forwarder>("/forwarders", { method: "POST", body: JSON.stringify(input) }),
  updateForwarder: (id: string, destinations: string[]) => http<Forwarder>(`/forwarders/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ destinations }) }),
  deleteForwarder: (id: string) => http<{ success: true }>(`/forwarders/${id}`, { method: "DELETE" }),

  createSupportTicket: (input: { subject: string; message: string }) => http<{ id: string }>("/support", { method: "POST", body: JSON.stringify(input) }),

  getSubscription: () =>
    USE_MOCK_API
      ? mockApi.getSubscription()
      : http<Subscription | null>("/subscription"),

  createCheckout: (planId: string, interval: BillingInterval, currency: Currency = "USD") =>
    // checkoutUrl is null when account credit paid for everything and the change is already applied.
    http<{ checkoutUrl: string | null; reference: string | null; currency: Currency; amount: string; interval: BillingInterval; paidWithCredit: boolean }>("/subscriptions/checkout", {
      method: "POST",
      body: JSON.stringify({ planId, currency, interval }),
    }),

  getBillingQuotes: (interval: BillingInterval, domains = 1) =>
    USE_MOCK_API
      ? Promise.resolve({ data: { creditUsd: 0, plans: [], domainAddon: null } as BillingQuotes })
      : http<BillingQuotes>(`/subscriptions/quotes?interval=${interval}&domains=${domains}`),

  buyExtraDomains: (quantity: number, currency: Currency = "USD") =>
    http<{ checkoutUrl: string | null; reference: string | null; currency: Currency; amount: string; paidWithCredit: boolean }>("/subscriptions/addons/domains", {
      method: "POST",
      body: JSON.stringify({ quantity, currency }),
    }),

  cancelScheduledChange: () =>
    http<{ creditUsd: number; balanceUsd: number; renewalDate: string }>("/subscriptions/scheduled-change/cancel", { method: "POST" }),

  listInvoices: () =>
    USE_MOCK_API ? mockApi.listInvoices() : http<Invoice[]>("/billing/invoices"),

  getOnboarding: () =>
    USE_MOCK_API
      ? mockApi.getOnboarding()
      : http<OnboardingState | null>("/onboarding"),

  updateOnboardingStep: (step: OnboardingStep) =>
    USE_MOCK_API
      ? mockApi.updateOnboardingStep(step)
      : http<OnboardingState>("/onboarding", {
          method: "PATCH",
          body: JSON.stringify({ step }),
        }),

  updateProfile: (input: { name: string; businessName: string }) =>
    USE_MOCK_API
      ? mockApi.updateProfile(input)
      : http<AuthSession>("/account/profile", {
          method: "PATCH",
          body: JSON.stringify(input),
        }),

  listPlans: () =>
    USE_MOCK_API
      ? Promise.resolve({ data: PLANS })
      : http<import("@/types").Plan[]>("/plans"),
};
