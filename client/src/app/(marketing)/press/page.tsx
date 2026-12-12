import { Download } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { PLANS } from "@/lib/constants/plans";
import { FOUNDER, SITE, SOCIAL_LINKS } from "@/lib/constants/site";
import { formatUsd } from "@/lib/formatting";
import { publicPage } from "@/lib/seo/metadata";

const startingPrice = formatUsd(Math.min(...PLANS.map((plan) => plan.priceMonthlyUsd ?? plan.priceYearlyUsd / 12)));

export const metadata: Metadata = publicPage({
  title: "Press Kit",
  description: `Official ${SITE.legalName} press kit: company description, key facts, logos, brand colours, and photos and bio of founder ${FOUNDER.name}.`,
  path: "/press",
  sharedCard: true,
});

const BOILERPLATE_SHORT = `${SITE.legalName} is the most affordable business email platform in Nigeria, giving businesses professional email on their own domain from ${startingPrice} a month.`;
const BOILERPLATE_LONG = `${SITE.legalName} is the most affordable business email platform in Nigeria. Founded by ${FOUNDER.name}, Aora gives businesses of every size a professional email address on their own domain, with plain-language DNS setup, webmail, IMAP and SMTP access for every major email app, and a single dashboard for mailboxes, aliases, forwarding and billing. Plans start at ${startingPrice} a month and can be billed monthly, every six months or yearly. Learn more at ${SITE.url.replace(/^https?:\/\//, "")}.`;

const FACTS = [
  { label: "Company", value: SITE.legalName },
  { label: "Founder", value: FOUNDER.name },
  { label: "Headquarters", value: "Nigeria" },
  { label: "Product", value: "Business email hosting on your own domain" },
  { label: "Pricing", value: `From ${startingPrice} a month (USD)` },
  { label: "Website", value: SITE.url.replace(/^https?:\/\//, "") },
];

const LOGOS = [
  { file: "/brand/aora-mark-green.svg", name: "Mark, signal green", note: "Primary. Use on dark backgrounds.", bg: "bg-[#0a0c0b]" },
  { file: "/brand/aora-mark-white.svg", name: "Mark, white", note: "For dark or photographic backgrounds.", bg: "bg-[#2a302c]" },
  { file: "/brand/aora-mark-black.svg", name: "Mark, black", note: "For light backgrounds and print.", bg: "bg-[#f2f5f1]" },
  { file: "/brand/aora-app-icon.svg", name: "App icon (SVG)", note: "Square icon for listings and avatars.", bg: "bg-[#161a17]" },
  { file: "/brand/aora-app-icon-512.png", name: "App icon (PNG, 512px)", note: "When SVG is not supported.", bg: "bg-[#161a17]" },
];

const COLOURS = [
  { name: "Signal green", hex: "#16FF00", swatch: "bg-[#16ff00]", use: "Accent, logo and calls to action" },
  { name: "Night", hex: "#0A0C0B", swatch: "bg-[#0a0c0b] ring-1 ring-inset ring-white/15", use: "Backgrounds" },
  { name: "Paper", hex: "#F2F5F1", swatch: "bg-[#f2f5f1]", use: "Text on dark, light surfaces" },
  { name: "Slate", hex: "#99A39B", swatch: "bg-[#99a39b]", use: "Secondary text" },
];

function Section({ eyebrow, title, children }: { eyebrow: string; title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-border py-14 sm:py-20">
      <div className="grid gap-8 lg:grid-cols-[0.8fr_1.6fr] lg:gap-16">
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h2 className="mt-5 text-[28px] font-medium leading-tight tracking-[-0.03em] text-ink sm:text-[34px]">{title}</h2>
        </div>
        <div className="min-w-0 text-[16px] leading-7 text-muted">{children}</div>
      </div>
    </section>
  );
}

export default function PressPage() {
  return (
    <div data-scene={5} className="mx-auto max-w-[1240px] px-5 pb-24 pt-32 sm:px-8 sm:pt-40">
      <header className="max-w-[44rem] pb-14 sm:pb-20">
        <p className="eyebrow rise">Press kit</p>
        <h1 className="text-display rise mt-6 text-ink" style={{ "--i": 1 } as React.CSSProperties}>Writing about Aora?</h1>
        <p className="rise mt-6 text-[18px] leading-8 text-ink-soft" style={{ "--i": 2 } as React.CSSProperties}>
          Everything you need in one place: approved descriptions, key facts, logos, brand colours and founder details. For interviews or anything not covered here, email <a href={`mailto:${SITE.supportEmail}`} className="text-ink underline decoration-border-strong underline-offset-4 hover:text-accent">{SITE.supportEmail}</a>.
        </p>
      </header>

      <Section eyebrow="About the company" title="Approved descriptions.">
        <p className="eyebrow">One line</p>
        <p className="mt-3 text-ink">{BOILERPLATE_SHORT}</p>
        <p className="eyebrow mt-8">Paragraph</p>
        <p className="mt-3 text-ink">{BOILERPLATE_LONG}</p>
      </Section>

      <Section eyebrow="Key facts" title="At a glance.">
        <dl className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2">
          {FACTS.map((fact) => (
            <div key={fact.label} className="bg-background p-5">
              <dt className="eyebrow">{fact.label}</dt>
              <dd className="mt-2 text-ink">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section eyebrow="Logos" title="Our mark.">
        <p className="mb-6">Please use the files as supplied: do not recolour, stretch, rotate or add effects to the mark, and leave clear space around it at least half its width.</p>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {LOGOS.map((logo) => (
            <a key={logo.file} href={logo.file} download className="panel group overflow-hidden rounded-lg transition hover:border-border-strong">
              <div className={`flex h-36 items-center justify-center ${logo.bg}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={logo.file} alt={logo.name} className="size-16" />
              </div>
              <div className="flex items-start justify-between gap-3 p-4">
                <div><p className="text-sm font-medium text-ink">{logo.name}</p><p className="mt-1 text-[13px] leading-5">{logo.note}</p></div>
                <Download className="mt-0.5 size-4 shrink-0 text-muted transition group-hover:text-accent" />
              </div>
            </a>
          ))}
        </div>
      </Section>

      <Section eyebrow="Colours" title="Brand palette.">
        <div className="grid gap-4 sm:grid-cols-2">
          {COLOURS.map((colour) => (
            <div key={colour.hex} className="flex items-center gap-4">
              <span className={`size-14 shrink-0 rounded-md ${colour.swatch}`} />
              <div><p className="font-medium text-ink">{colour.name} <span className="ml-1 font-mono text-[13px] text-muted">{colour.hex}</span></p><p className="text-[14px]">{colour.use}</p></div>
            </div>
          ))}
        </div>
        <p className="mt-8">Typeface: <span className="text-ink">Geist</span> and <span className="text-ink">Geist Mono</span>, both free and open source.</p>
      </Section>

      <Section eyebrow="Founder" title={FOUNDER.name}>
        <div className="grid gap-8 sm:grid-cols-[220px_1fr]">
          <div>
            <div className="relative aspect-[2/3] overflow-hidden rounded-lg border border-border">
              <Image src={FOUNDER.pressPhoto} alt={`${FOUNDER.name}, ${FOUNDER.role} of ${SITE.legalName}`} fill sizes="220px" className="object-cover" />
            </div>
            <a href={FOUNDER.pressPhoto} download className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-ink transition hover:text-accent"><Download className="size-4" /> Download photo (JPG)</a>
          </div>
          <div>
            <p className="text-ink">{FOUNDER.name} is the {FOUNDER.role.toLowerCase()} of {SITE.legalName}. A systems engineer working in Go and Rust, {FOUNDER.givenName} is also the founder of Di-Tech Inc and CTO of AoraHQ, and is an alumnus of {FOUNDER.alumniOf}.</p>
            <p className="mt-5">{FOUNDER.givenName} started Aora Mail to make professional, domain-based email affordable and understandable for every business in Nigeria.</p>
            <p className="mt-5">Photo credit: {SITE.legalName}. Free to use in coverage of Aora.</p>
            <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <Link href="/founder" className="text-ink underline decoration-border-strong underline-offset-4 hover:text-accent">Founder&apos;s note</Link>
              {FOUNDER.linkedIn.map((profile) => <a key={profile.url} href={profile.url} target="_blank" rel="noopener noreferrer" className="text-ink underline decoration-border-strong underline-offset-4 hover:text-accent">LinkedIn ({profile.label.toLowerCase()})</a>)}
            </div>
          </div>
        </div>
      </Section>

      <Section eyebrow="Media contact" title="Get in touch.">
        <ul className="space-y-2">
          <li>Email: <a href={`mailto:${SITE.supportEmail}`} className="text-ink hover:text-accent">{SITE.supportEmail}</a></li>
          <li>WhatsApp: <a href={SITE.whatsapp.url} target="_blank" rel="noopener noreferrer" className="text-ink hover:text-accent">{SITE.whatsapp.display}</a></li>
          {SOCIAL_LINKS.map((link) => <li key={link.url}>{link.label}: <a href={link.url} target="_blank" rel="noopener noreferrer" className="text-ink hover:text-accent">{link.handle}</a></li>)}
        </ul>
      </Section>
    </div>
  );
}
