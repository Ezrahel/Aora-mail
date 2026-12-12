import { ArrowRight, Globe, Mail } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { LinkedInIcon } from "@/components/brand/linkedin-icon";
import { buttonClasses } from "@/components/ui/button";
import { PLANS } from "@/lib/constants/plans";
import { FOUNDER, SITE } from "@/lib/constants/site";
import { formatUsd } from "@/lib/formatting";
import { founderGraph, JsonLd } from "@/lib/seo/json-ld";
import { publicPage } from "@/lib/seo/metadata";

const startingPrice = formatUsd(Math.min(...PLANS.map((plan) => plan.priceMonthlyUsd ?? plan.priceYearlyUsd / 12)));

export const metadata: Metadata = publicPage({
  title: `${FOUNDER.name}, Founder of ${SITE.legalName}`,
  description: `Meet ${FOUNDER.name}, founder of ${SITE.legalName} and a ${FOUNDER.headline.toLowerCase()}, the most affordable business email platform in Nigeria, and read the story behind it.`,
  path: "/founder",
});

const FOCUS = [
  { title: "Product vision", body: "Shaping a platform that a business owner with no technical background can set up and run alone." },
  { title: "Affordability", body: `Keeping professional email within reach of every business, with plans from ${startingPrice} a month and flexible billing.` },
  { title: "Customer experience", body: "Making sure every step, from choosing a domain to the first email sent, is clear, honest and well supported." },
];

const initials = `${FOUNDER.givenName[0]}${FOUNDER.familyName[0]}`;

export default function FounderPage() {
  return (
    <div data-scene={5} className="mx-auto max-w-[1240px] px-5 pb-24 pt-32 sm:px-8 sm:pt-40">
      <JsonLd data={founderGraph()} />

      <header className="grid items-end gap-10 pb-14 sm:pb-20 lg:grid-cols-[1.5fr_1fr]">
        <div>
          <p className="eyebrow rise">Our founder</p>
          <h1 className="text-display rise mt-6 text-ink" style={{ "--i": 1 } as React.CSSProperties}>{FOUNDER.name}</h1>
          <p className="rise mt-6 text-[18px] leading-8 text-ink-soft" style={{ "--i": 2 } as React.CSSProperties}>
            {FOUNDER.role}, {SITE.legalName} · {FOUNDER.headline}
          </p>
          <div className="rise mt-8 flex flex-wrap gap-3" style={{ "--i": 3 } as React.CSSProperties}>
            {FOUNDER.linkedIn.map((profile, index) => (
              <a key={profile.url} href={profile.url} target="_blank" rel="noopener noreferrer me" className={buttonClasses(index === 0 ? "accent" : "secondary", "lg")}>
                <LinkedInIcon className="size-4" /> LinkedIn: {profile.label}
              </a>
            ))}
            <a href={FOUNDER.website} target="_blank" rel="noopener noreferrer me" className={buttonClasses("ghost", "lg")}>
              <Globe className="size-4" /> {FOUNDER.website.replace(/^https?:\/\/(www\.)?/, "")}
            </a>
          </div>
        </div>
        <div className="panel crosshair rise relative mx-auto aspect-[2/3] w-full max-w-[300px] overflow-hidden rounded-lg lg:mx-0 lg:ml-auto" style={{ "--i": 2 } as React.CSSProperties}>
          {FOUNDER.image ? (
            <Image src={FOUNDER.image} alt={`${FOUNDER.name}, ${FOUNDER.role} of ${SITE.legalName}`} fill sizes="300px" className="object-cover" priority />
          ) : (
            <div aria-hidden className="flex h-full items-center justify-center font-mono text-[72px] tracking-[-0.04em] text-accent">{initials}</div>
          )}
        </div>
      </header>

      <article className="border-t border-border py-14 sm:py-20">
        <div className="grid gap-8 lg:grid-cols-[0.8fr_1.6fr] lg:gap-16">
          <div>
            <p className="eyebrow">A note from the founder</p>
            <h2 className="mt-5 text-[28px] font-medium leading-tight tracking-[-0.03em] text-ink sm:text-[34px]">Why I started Aora Mail.</h2>
          </div>
          <div className="max-w-[40rem] text-[17px] leading-8 text-muted">
            <p className="text-[20px] leading-8 text-ink">Aora Mail began with a simple conviction: a professional email address should not be a luxury.</p>
            <p className="mt-6">Across Nigeria, capable businesses still send invoices, proposals and contracts from free personal accounts. It is rarely because they do not care how they are perceived. It is because the options available were priced for someone else&apos;s market, billed a year in advance, and designed for companies with an IT department.</p>
            <p className="mt-6">I started Aora to change that. Our aim is to be the most affordable business email platform in Nigeria without cutting the corners that matter: reliable delivery, sound security, and a setup a busy founder can finish in one sitting.</p>
            <p className="mt-6">Every decision we make is measured against one question: does this make it easier for a Nigerian business to look and operate like the serious company it is? That is why our plans start at {startingPrice} a month, why you can pay monthly instead of committing for a year, and why our dashboard explains every DNS record in plain language.</p>
            <p className="mt-6">We are building Aora for the long term, alongside the businesses that use it. If you have feedback, a feature request, or simply want to talk about what your team needs, I would be glad to hear from you.</p>
            <p className="mt-8 font-medium text-ink">{FOUNDER.name}</p>
            <p className="text-sm">{FOUNDER.role}, {SITE.legalName}</p>
          </div>
        </div>
      </article>

      <section className="border-t border-border py-14 sm:py-20">
        <div className="grid gap-8 lg:grid-cols-[0.8fr_1.6fr] lg:gap-16">
          <div>
            <p className="eyebrow">At Aora</p>
            <h2 className="mt-5 text-[28px] font-medium leading-tight tracking-[-0.03em] text-ink sm:text-[34px]">What {FOUNDER.givenName} leads.</h2>
          </div>
          <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
            {FOCUS.map((item) => (
              <div key={item.title} className="bg-background p-6">
                <h3 className="text-[16px] font-medium text-ink">{item.title}</h3>
                <p className="mt-2.5 text-[15px] leading-6 text-muted">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {FOUNDER.background.length > 0 && (
        <section className="border-t border-border py-14 sm:py-20">
          <div className="grid gap-8 lg:grid-cols-[0.8fr_1.6fr] lg:gap-16">
            <div>
              <p className="eyebrow">Background</p>
              <h2 className="mt-5 text-[28px] font-medium leading-tight tracking-[-0.03em] text-ink sm:text-[34px]">Experience.</h2>
            </div>
            <ul className="space-y-4 text-[16px] leading-7 text-muted">
              {FOUNDER.background.map((line) => <li key={line} className="flex gap-4"><span className="live-dot mt-2.5 shrink-0" />{line}</li>)}
            </ul>
          </div>
        </section>
      )}

      <section className="panel crosshair flex flex-col items-start justify-between gap-6 rounded-lg p-8 sm:flex-row sm:items-center sm:p-10">
        <div>
          <h2 className="text-[26px] font-medium tracking-[-0.03em] text-ink">Get in touch.</h2>
          <p className="mt-2 text-muted">For partnerships, press or product feedback, reach out on LinkedIn, through {FOUNDER.website.replace(/^https?:\/\/(www\.)?/, "")} or by email.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <a href={`mailto:${SITE.supportEmail}`} className={buttonClasses("secondary", "lg")}><Mail className="size-4" /> {SITE.supportEmail}</a>
          <Link href="/about" className={buttonClasses("ghost", "lg")}>About Aora <ArrowRight className="size-4" /></Link>
        </div>
      </section>
    </div>
  );
}
