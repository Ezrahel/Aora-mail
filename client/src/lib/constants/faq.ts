import { PLANS } from "@/lib/constants/plans";
import { formatUsd } from "@/lib/formatting";

const priceLines = PLANS.map((plan) => {
  const parts = [
    plan.priceMonthlyUsd != null ? `${formatUsd(plan.priceMonthlyUsd)} a month` : null,
    plan.priceSemiannualUsd != null ? `${formatUsd(plan.priceSemiannualUsd)} for 6 months` : null,
    `${formatUsd(plan.priceYearlyUsd)} a year`,
  ].filter(Boolean);
  return `${plan.name} (${plan.mailboxLimit === 1 ? "1 mailbox" : `up to ${plan.mailboxLimit} mailboxes`}, ${plan.mailboxLimit * plan.storageGbPerMailbox} GB total storage, ${plan.domainLimit === 1 ? "1 domain" : `up to ${plan.domainLimit} domains`}) is ${parts.join(", ")}`;
}).join("; ");

/**
 * Public FAQ. Shared by the FAQ page, its FAQPage structured data and
 * /llms-full.txt, so search engines and AI agents read the same answers people do.
 */
export const FAQS: Array<{ q: string; a: string }> = [
  { q: "What is business email?", a: "Business email is email on your own domain — for example info@yourcompany.ng — so customers recognize and trust your messages. It's the difference between looking established and looking temporary." },
  { q: "How much does Aora business email cost?", a: `${priceLines}. Prices are in US dollars.` },
  { q: "Can I pay monthly instead of yearly?", a: "Yes. Every plan can be billed monthly, every 6 months or yearly. Longer periods cost less per month. You pay in US dollars by default and can choose another currency at checkout." },
  { q: "Can I use my existing domain?", a: "Yes. Add your domain in the dashboard and follow the DNS instructions we provide for that domain. We cover MX, SPF, DKIM and DMARC." },
  { q: "Can I buy a domain through the platform?", a: "Not at the moment. Aora connects a domain you already own, from any registrar. Our domain checker tells you instantly whether a name is taken or still free to register, and suggests other extensions when one isn't available." },
  { q: "How many email addresses can I create?", a: "It depends on your plan. Starter includes 1 mailbox, Business up to 5, and Pro up to 10. Exact limits are shown on Pricing and enforced at creation." },
  { q: "Can I use Gmail/Outlook/Apple Mail with my mailbox?", a: "Yes. Each mailbox includes IMAP and SMTP settings for Outlook, Apple Mail, Thunderbird, Android, iPhone. Webmail is also available." },
  { q: "Do you help configure DNS?", a: "Yes. We show the exact records you need, explain what each one does, and let you verify when they are live. One-click copy, clear status." },
  { q: "Can I migrate from another provider?", a: "Migration assistance is available on higher plans. Contact support after signup to discuss your current setup and timeline." },
  { q: "Can I upgrade or downgrade my plan?", a: "Yes. An upgrade starts right away, and you only pay the difference for the time left on your current plan. Your renewal date stays the same. A downgrade starts when your current period ends, so you keep everything you've paid for until then. If you change your mind before it starts, you can cancel the scheduled downgrade, and what you paid becomes account credit for your next purchase. Pro customers can also add extra domains for $1.50 a year each." },
  { q: "Can I cancel my plan?", a: "Plans can't be cancelled or refunded once paid. Your plan runs until the end of the period you paid for. Nothing renews automatically: you choose whether to pay for the next period, so if you don't renew, your plan simply ends. Your email isn't deleted when that happens. After a short grace period, sign-in is paused while your mail is kept for a retention period, and paying again restores everything." },
];
