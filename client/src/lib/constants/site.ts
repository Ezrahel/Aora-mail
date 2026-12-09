export const SITE = {
  name: "Aora",
  legalName: "Aora Mail",
  tagline: "Business email, made clear.",
  description:
    "Professional business email on your own domain, with clear setup and control for your team.",
  url: (process.env.NEXT_PUBLIC_SITE_URL || "https://joinaoramail.com").replace(/\/+$/, ""),
  supportEmail: "support@joinaoramail.com",
  mailHost: "mail.joinaoramail.com",
  webmailUrl: (process.env.NEXT_PUBLIC_WEBMAIL_URL || "https://mail.joinaoramail.com/SOGo").replace(/\/+$/, ""),
  locale: "en-NG",
  currency: "NGN",
} as const;

export const NAV_LINKS = [
  { href: "/#product", label: "Product" },
  { href: "/pricing", label: "Pricing" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/faq", label: "FAQ" },
] as const;

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "/api";

/**
 * When true, the typed API client uses in-browser mock adapters.
 * Ignored in production builds so a stray env var can never ship fake data.
 */
export const USE_MOCK_API =
  process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_USE_MOCK_API === "true";
