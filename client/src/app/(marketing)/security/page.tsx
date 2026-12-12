import type { Metadata } from "next";
import { SITE } from "@/lib/constants/site";
import { publicPage } from "@/lib/seo/metadata";

export const metadata: Metadata = publicPage({
  title: "Security and Responsible Disclosure",
  description: `How to report a security vulnerability in ${SITE.legalName}, and how we handle reports.`,
  path: "/security",
  sharedCard: true,
});

const SECTIONS = [
  {
    title: "Reporting a vulnerability",
    body: [
      `Email ${SITE.securityEmail} with a description of the issue, the steps to reproduce it, and the affected URL or service. Screenshots or a short proof of concept help us confirm it quickly.`,
      "Please give us a reasonable time to fix the issue before disclosing it publicly.",
    ],
  },
  {
    title: "What we ask of you",
    body: [
      "Only test against accounts and domains you own. Do not access, change or delete other customers' data or mail.",
      "Do not run denial-of-service tests, send spam or bulk mail, or use social engineering or physical attacks against our team or providers.",
      "Stop and contact us as soon as you have confirmed an issue, rather than exploring further.",
    ],
  },
  {
    title: "What you can expect",
    body: [
      "We will acknowledge your report, keep you informed as we investigate, and tell you when the issue is resolved.",
      "We will not take legal action against anyone who reports a vulnerability in good faith and follows this policy.",
    ],
  },
  {
    title: "In scope",
    body: [
      `${SITE.url.replace(/^https?:\/\//, "")} and its customer dashboard, the Aora API, and our mail services at ${SITE.mailHost} (SMTP, IMAP and webmail).`,
    ],
  },
];

export default function SecurityPage() {
  return (
    <div data-scene={5} className="mx-auto max-w-[920px] px-5 pb-24 pt-32 sm:px-8 sm:pt-40">
      <p className="eyebrow rise">Security</p>
      <h1 className="text-title rise mt-6 text-ink" style={{ "--i": 1 } as React.CSSProperties}>Responsible disclosure.</h1>
      <p className="rise mt-6 max-w-[40rem] text-[17px] leading-7 text-muted" style={{ "--i": 2 } as React.CSSProperties}>
        Keeping our customers&apos; mail safe is central to what we do. If you believe you have found a security issue in {SITE.legalName}, we want to hear from you.
      </p>
      <div className="mt-12 space-y-10">
        {SECTIONS.map((section) => (
          <section key={section.title} className="border-t border-border pt-8">
            <h2 className="text-[20px] font-medium tracking-[-0.02em] text-ink">{section.title}</h2>
            {section.body.map((line) => <p key={line} className="mt-4 text-[16px] leading-7 text-muted">{line}</p>)}
          </section>
        ))}
      </div>
    </div>
  );
}
