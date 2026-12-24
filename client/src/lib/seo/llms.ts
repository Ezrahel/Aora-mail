import { FAQS } from "@/lib/constants/faq";
import { JOURNEY_STEPS } from "@/lib/constants/journey";
import { PLANS } from "@/lib/constants/plans";
import { FOUNDER, SITE, SOCIAL_LINKS } from "@/lib/constants/site";
import { formatUsd } from "@/lib/formatting";

/**
 * Plain-Markdown descriptions of the site for AI agents and answer engines,
 * following the llms.txt convention (https://llmstxt.org). Built from the same
 * constants as the pages, so prices and answers never drift from what people see.
 */

const PAGES = [
  { path: "/", name: "Home", note: "What Aora is and who it is for." },
  { path: "/pricing", name: "Pricing", note: "Starter, Business and Pro plans, billed monthly, every 6 months or yearly." },
  { path: "/how-it-works", name: "How it works", note: "The four steps from signup to a working inbox." },
  { path: "/about", name: "About", note: "Aora's story, mission, commitments and who it serves." },
  { path: "/founder", name: "Founder", note: `${FOUNDER.name}, ${FOUNDER.role}, and a note on why Aora exists.` },
  { path: "/contact", name: "Contact", note: "Email, WhatsApp and Instagram contacts for support and sales." },
  { path: "/press", name: "Press kit", note: "Company facts, logos, brand colours and founder photo." },
  { path: "/status", name: "System status", note: "Live status of mail delivery, mailbox access, webmail and the dashboard." },
  { path: "/faq", name: "FAQ", note: "Domains, DNS, mailbox limits, email apps, migration, billing, plan changes and refunds." },
  { path: "/register", name: "Create an account", note: "Sign up; a 6-digit code sent by email confirms the address." },
];

function planBlock() {
  return PLANS.map((plan) => {
    const prices = [
      plan.priceMonthlyUsd != null ? `${formatUsd(plan.priceMonthlyUsd)}/month` : null,
      plan.priceSemiannualUsd != null ? `${formatUsd(plan.priceSemiannualUsd)}/6 months` : null,
      `${formatUsd(plan.priceYearlyUsd)}/year`,
    ].filter(Boolean).join(" · ");
    return `### ${plan.name}\n\n- Price (USD): ${prices}\n- Mailboxes: ${plan.mailboxLimit === 1 ? "1" : `up to ${plan.mailboxLimit}`}\n- Storage: ${plan.mailboxLimit * plan.storageGbPerMailbox} GB total\n- Custom domains: ${plan.domainLimit === 1 ? "1" : `up to ${plan.domainLimit}`}\n- Includes: ${plan.features.join(", ")}\n- Sign up: ${SITE.url}/register?plan=${plan.slug}`;
  }).join("\n\n");
}

const SUMMARY = `> ${SITE.legalName} (${SITE.url}) is the most affordable business email platform in Nigeria, founded by ${FOUNDER.name}. It is a business email hosting service. It gives businesses professional email addresses on their own domain (for example info@yourcompany.ng), with guided DNS setup, webmail, IMAP/SMTP access for Outlook, Apple Mail and phones, and a dashboard for mailboxes, aliases and billing. It serves Nigerian businesses and teams everywhere. Prices are in US dollars, billed monthly, every 6 months or yearly.`;

export function llmsTxt() {
  const starting = Math.min(...PLANS.map((plan) => plan.priceMonthlyUsd ?? plan.priceYearlyUsd / 12));
  return `# ${SITE.legalName}

${SUMMARY}

Key facts:

- Plans: ${PLANS.map((plan) => plan.name).join(", ")}, from ${formatUsd(starting)} a month.
- Billing: monthly, every 6 months, or yearly, in US dollars; other currencies can be chosen at checkout.
- Domains: customers connect a domain they already own, from any registrar. A built-in checker shows instantly whether a name is registered and suggests valid extensions.
- Setup: MX, SPF, DKIM and DMARC records are shown with explanations and live verification.
- Founder: ${FOUNDER.name}, ${FOUNDER.headline.toLowerCase()} (${FOUNDER.linkedIn[0].url})
- Support: ${SITE.supportEmail}, WhatsApp ${SITE.whatsapp.display}
- Instagram: ${SOCIAL_LINKS[0].url}

## Pages

${PAGES.map((page) => `- [${page.name}](${SITE.url}${page.path}): ${page.note}`).join("\n")}

## Optional

- [Full details for AI agents](${SITE.url}/llms-full.txt): plans, setup steps and every FAQ answer in one file.
- [Sitemap](${SITE.url}/sitemap.xml)
`;
}

export function llmsFullTxt() {
  return `# ${SITE.legalName}

${SUMMARY}

Website: ${SITE.url}
Support: ${SITE.supportEmail}
Webmail: ${SITE.webmailUrl}

## Plans and pricing

All prices are in US dollars. Each plan can be billed monthly, every 6 months, or yearly; longer periods cost less per month. Customers may choose another currency at checkout. Plan limits and pricing may change; final entitlements are confirmed at checkout.

${planBlock()}

## How it works

${JOURNEY_STEPS.map((step, index) => `${index + 1}. **${step.title}.** ${step.body}`).join("\n")}

## Company

${SITE.legalName} was founded by ${FOUNDER.name} to make professional, domain-based email affordable and understandable for every business in Nigeria. Commitments: transparent pricing with no surprise add-ons, plain-language setup, no selling of customer data or advertising in inboxes, and support from real people at ${SITE.supportEmail}.

Founder: ${FOUNDER.name} (also written ${FOUNDER.alternateName}). ${FOUNDER.background.join("; ")}.
Founder profiles: ${[...FOUNDER.linkedIn.map((profile) => profile.url), FOUNDER.website].join(", ")}

## Frequently asked questions

${FAQS.map((item) => `### ${item.q}\n\n${item.a}`).join("\n\n")}

## Pages

${PAGES.map((page) => `- [${page.name}](${SITE.url}${page.path}): ${page.note}`).join("\n")}
`;
}

export function markdownResponse(body: string) {
  return new Response(body, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
