export const SITE = {
  name: "Aora Mail",
  legalName: "Aora Mail",
  tagline: "Business email, made clear.",
  description:
    "Professional business email on your own domain, with clear setup and control for your team.",
  url: (process.env.NEXT_PUBLIC_SITE_URL || "https://joinaoramail.com").replace(/\/+$/, ""),
  supportEmail: "support@joinaoramail.com",
  /** Where security researchers report vulnerabilities (/.well-known/security.txt). */
  securityEmail: process.env.NEXT_PUBLIC_SECURITY_EMAIL || "support@joinaoramail.com",
  whatsapp: { display: "+234 708 563 3901", url: "https://wa.me/2347085633901" },
  mailHost: "mail.joinaoramail.com",
  webmailUrl: (process.env.NEXT_PUBLIC_WEBMAIL_URL || "https://mail.joinaoramail.com/SOGo").replace(/\/+$/, ""),
  locale: "en-NG",
  currency: "USD",
} as const;

export const NAV_LINKS = [
  { href: "/#product", label: "Product" },
  { href: "/pricing", label: "Pricing" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/about", label: "About" },
  { href: "/faq", label: "FAQ" },
] as const;

export const COMPANY_LINKS = [
  { href: "/about", label: "About Aora" },
  { href: "/founder", label: "Our founder" },
  { href: "/press", label: "Press kit" },
  { href: "/status", label: "System status" },
] as const;

/** Official social profiles; also listed as `sameAs` in structured data. */
export const SOCIAL_LINKS = [
  { label: "Instagram", handle: "@joinaoramail", url: "https://www.instagram.com/joinaoramail/" },
] as const;

/**
 * The founder, as shown on /founder and in structured data (schema.org Person).
 * Only facts belong here. Add a photo at public/founder.jpg and set `image`,
 * and fill `background` with verified career highlights to show them on the page.
 */
export const FOUNDER = {
  name: "Israel Adelakin",
  /** As written on LinkedIn, so searches for either order find the same person. */
  alternateName: "Adelakin Israel",
  givenName: "Israel",
  familyName: "Adelakin",
  role: "Founder",
  headline: "Systems engineer working in Go and Rust",
  image: "/founder.jpg" as string | null,
  /** Full-resolution photo offered in the press kit. */
  pressPhoto: "/brand/israel-adelakin-founder.jpg",
  website: "https://www.adelakinisrael.com",
  linkedIn: [
    { url: "https://www.linkedin.com/in/adelakin-israel/", label: "Founder profile" },
    { url: "https://www.linkedin.com/in/israel-adelakin/", label: "Engineering profile" },
  ],
  alumniOf: "Federal University Oye-Ekiti",
  knowsAbout: ["Systems engineering", "Go", "Rust", "Email infrastructure"],
  background: [
    "Founder of Di-Tech Inc",
    "CTO of AoraHQ",
    "Systems engineer specialising in Go and Rust",
    "Alumnus of Federal University Oye-Ekiti",
  ] as string[],
} as const;

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "/api";

/**
 * When true, the typed API client uses in-browser mock adapters.
 * Ignored in production builds so a stray env var can never ship fake data.
 */
export const USE_MOCK_API =
  process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_USE_MOCK_API === "true";
