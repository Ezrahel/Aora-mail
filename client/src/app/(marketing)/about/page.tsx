import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { PLANS } from "@/lib/constants/plans";
import { FOUNDER, SITE } from "@/lib/constants/site";
import { formatUsd } from "@/lib/formatting";
import { aboutGraph, JsonLd } from "@/lib/seo/json-ld";
import { publicPage } from "@/lib/seo/metadata";

const startingPrice = formatUsd(Math.min(...PLANS.map((plan) => plan.priceMonthlyUsd ?? plan.priceYearlyUsd / 12)));
const largestTeam = Math.max(...PLANS.map((plan) => plan.mailboxLimit));

export const metadata: Metadata = publicPage({
  title: "About Aora Mail: Affordable Business Email in Nigeria",
  absoluteTitle: true,
  description: `Aora Mail is the most affordable business email platform in Nigeria: professional email on your own domain from ${startingPrice} a month, with plain-language setup and monthly billing.`,
  path: "/about",
});

const DIFFERENCES = [
  {
    title: "Priced for local businesses",
    body: `Plans start at ${startingPrice} a month. Pay monthly, every six months or yearly, so you commit only to what suits your cash flow. Prices are set in US dollars for stability, and you can choose to pay in another currency at checkout.`,
  },
  {
    title: "Setup in plain language",
    body: "We show the exact DNS records your domain needs (MX, SPF, DKIM and DMARC), explain what each one does, and confirm when they are live. No jargon and no guesswork.",
  },
  {
    title: "Works with the apps you already use",
    body: "Every mailbox includes webmail plus IMAP and SMTP access, so it works with Outlook, Apple Mail, Thunderbird, Android and iPhone from day one.",
  },
  {
    title: "Your domain, your identity",
    body: "Connect a domain you already own, from any registrar, including .ng and .com.ng. Our instant domain checker tells you whether a name is taken and suggests valid extensions when one is not available.",
  },
  {
    title: "Control without complexity",
    body: "Mailboxes, aliases, forwarding, usage and billing live in one clear dashboard, so the person running the business can manage email without calling for help.",
  },
];

const AUDIENCES = [
  { title: "Founders and small businesses", body: "Look established from the first invoice, without paying enterprise prices." },
  { title: "Professional practices", body: "Law firms, accountants and consultants whose clients expect correspondence from a company address." },
  { title: "Schools, churches and non-profits", body: "Give staff and departments official addresses that parents, members and partners can trust." },
  { title: "Growing teams", body: `Start with one mailbox and scale to ${largestTeam} as the team grows, upgrading in a few clicks.` },
];

const COMMITMENTS = [
  { title: "Transparent pricing", body: "The price you see is the price you pay. No surprise add-ons, and every plan's limits are published." },
  { title: "Clarity over jargon", body: "We explain what we configure and why, so you always understand the state of your own email." },
  { title: "Respect for your data", body: "Your email belongs to you. We do not sell your data or place advertising in your inbox." },
  { title: "Real support", body: `Questions go to people, not a maze of bots. Write to ${SITE.supportEmail} and we will help.` },
];

function Section({ eyebrow, title, children }: { eyebrow: string; title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-border py-14 sm:py-20">
      <div className="grid gap-8 lg:grid-cols-[0.8fr_1.6fr] lg:gap-16">
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h2 className="mt-5 text-[28px] font-medium leading-tight tracking-[-0.03em] text-ink sm:text-[34px]">{title}</h2>
        </div>
        <div className="text-[16px] leading-7 text-muted">{children}</div>
      </div>
    </section>
  );
}

export default function AboutPage() {
  return (
    <div data-scene={5} className="mx-auto max-w-[1240px] px-5 pb-24 pt-32 sm:px-8 sm:pt-40">
      <JsonLd data={aboutGraph()} />

      <header className="max-w-[48rem] pb-14 sm:pb-20">
        <p className="eyebrow rise">About Aora</p>
        <h1 className="text-display rise mt-6 text-ink" style={{ "--i": 1 } as React.CSSProperties}>Professional email, priced for every Nigerian business.</h1>
        <p className="rise mt-8 text-[18px] leading-8 text-ink-soft" style={{ "--i": 2 } as React.CSSProperties}>
          {SITE.legalName} is the most affordable business email platform in Nigeria. We give companies of every size a professional address on their own domain, set up clearly, run reliably, and priced so that no business has to settle for a free personal address.
        </p>
      </header>

      <dl className="panel rise grid rounded-lg sm:grid-cols-3" style={{ "--i": 3 } as React.CSSProperties}>
        {[
          { label: "Plans from", value: `${startingPrice}/mo` },
          { label: "Billing", value: "Monthly, 6-month or yearly" },
          { label: "Mailboxes per plan", value: `1 to ${largestTeam}` },
        ].map((item) => (
          <div key={item.label} className="border-b border-border p-6 last:border-0 sm:border-b-0 sm:border-r sm:last:border-r-0">
            <dt className="eyebrow">{item.label}</dt>
            <dd className="mt-3 text-[22px] font-medium tracking-[-0.02em] text-ink">{item.value}</dd>
          </div>
        ))}
      </dl>

      <article className="mt-14 sm:mt-20">
        <Section eyebrow="Our story" title="Credibility should not cost a fortune.">
          <p>Every business in Nigeria deserves to be taken seriously from the first email it sends. Yet for many founders, traders, consultants, schools and growing teams, a professional address has felt out of reach. Global providers charge per user in foreign currency, expect a year&apos;s payment upfront, and assume there is an IT department on hand to configure DNS.</p>
          <p className="mt-5">The result is familiar: invoices sent from personal Gmail accounts, proposals that land in spam, and customers left wondering whether the business behind the message is real.</p>
          <p className="mt-5">Aora Mail was founded to close that gap. We built a business email platform around three realities of doing business here: budgets are managed carefully, cash flow favours shorter commitments, and most teams do not have a technical person on staff.</p>
        </Section>

        <Section eyebrow="Our mission" title="Remove every reason to use a personal address.">
          <p className="text-[20px] leading-8 text-ink">Our mission is to make professional, domain-based email affordable and understandable for every business in Nigeria.</p>
          <p className="mt-5">We measure ourselves by a simple standard: a business owner with no technical background should be able to go from sign-up to sending email from their own domain in one sitting, at a price that never makes them think twice.</p>
        </Section>

        <Section eyebrow="What sets us apart" title="Built around how Nigerian businesses actually work.">
          <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2">
            {DIFFERENCES.map((item) => (
              <div key={item.title} className="bg-background p-6 last:sm:col-span-2">
                <h3 className="text-[16px] font-medium text-ink">{item.title}</h3>
                <p className="mt-2.5 text-[15px] leading-6">{item.body}</p>
              </div>
            ))}
          </div>
        </Section>

        <Section eyebrow="Who we serve" title="From the first hire to a full team.">
          <ul className="space-y-6">
            {AUDIENCES.map((item) => (
              <li key={item.title} className="flex gap-4">
                <span className="live-dot mt-2.5 shrink-0" />
                <div><p className="font-medium text-ink">{item.title}</p><p className="mt-1">{item.body}</p></div>
              </li>
            ))}
          </ul>
        </Section>

        <Section eyebrow="Our commitments" title="What you can hold us to.">
          <dl className="grid gap-8 sm:grid-cols-2">
            {COMMITMENTS.map((item) => (
              <div key={item.title}><dt className="font-medium text-ink">{item.title}</dt><dd className="mt-2">{item.body}</dd></div>
            ))}
          </dl>
        </Section>

        <Section eyebrow="Leadership" title="Founder-led and focused.">
          <p>Aora Mail was founded by <Link href="/founder" className="text-ink underline decoration-border-strong underline-offset-4 transition hover:text-accent">{FOUNDER.name}</Link>, who leads the company&apos;s product vision and its commitment to making business email accessible to every Nigerian business.</p>
          <Link href="/founder" className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-ink transition hover:text-accent">Read the founder&apos;s note <ArrowRight className="size-4" /></Link>
        </Section>
      </article>

      <section className="panel crosshair mt-6 flex flex-col items-start justify-between gap-6 rounded-lg p-8 sm:flex-row sm:items-center sm:p-10">
        <div>
          <h2 className="text-[26px] font-medium tracking-[-0.03em] text-ink">Give your business the address it deserves.</h2>
          <p className="mt-2 text-muted">Plans from {startingPrice} a month. Set up in minutes, billed monthly, every 6 months or yearly.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link href="/register" className={buttonClasses("accent", "lg")}>Get started <ArrowRight className="size-4" /></Link>
          <Link href="/pricing" className={buttonClasses("secondary", "lg")}>See pricing</Link>
        </div>
      </section>
    </div>
  );
}
