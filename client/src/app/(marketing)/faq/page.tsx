import type { Metadata } from "next";
import { FAQS } from "@/lib/constants/faq";
import { faqGraph, JsonLd } from "@/lib/seo/json-ld";
import { publicPage } from "@/lib/seo/metadata";

export const metadata: Metadata = publicPage({
  title: "Business Email FAQ",
  description: "Straight answers about business email: using your own domain, DNS setup, pricing, monthly billing, mailbox limits, Outlook and Apple Mail, migration, plan changes and refunds.",
  path: "/faq",
});


export default function FaqPage() {
  return (
    <div data-scene={5} className="mx-auto min-h-[100svh] max-w-[1240px] px-5 pb-24 pt-[42svh] sm:px-8 lg:pt-40">
      <JsonLd data={faqGraph(FAQS)} />
      <div className="max-w-[40rem]">
        <p className="eyebrow rise">FAQ</p>
        <h1 className="text-display rise mt-6 text-ink" style={{ "--i": 1 } as React.CSSProperties}>Straight answers.</h1>
        <p className="rise mt-6 text-[17px] leading-7 text-muted" style={{ "--i": 2 } as React.CSSProperties}>For CEOs, marketers and operations teams, with no jargon. Policies marked as configurable are finalized in your account terms.</p>

        <div className="panel rise mt-12 rounded-lg" style={{ "--i": 3 } as React.CSSProperties}>
          {FAQS.map((item) => (
            <details key={item.q} className="group border-b border-border last:border-0">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-[15px] font-medium text-ink marker:content-none">
                {item.q}
                <span aria-hidden className="font-mono text-lg leading-none text-muted transition-transform duration-300 group-open:rotate-45 group-open:text-accent">+</span>
              </summary>
              <p className="px-5 pb-5 text-sm leading-6 text-muted">{item.a}</p>
            </details>
          ))}
        </div>
      </div>
    </div>
  );
}
