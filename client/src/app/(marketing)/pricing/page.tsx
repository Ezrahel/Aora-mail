import type { Metadata } from "next";
import { PricingPlans } from "@/components/marketing/pricing-plans";
import { PLANS } from "@/lib/constants/plans";
import { JsonLd, pricingGraph } from "@/lib/seo/json-ld";
import { publicPage } from "@/lib/seo/metadata";

export const metadata: Metadata = publicPage({
  title: "Business Email Pricing",
  description: "Compare Aora business email plans: Starter, Business and Pro, billed monthly, every 6 months or yearly in US dollars, with mailboxes and DNS guidance included.",
  path: "/pricing",
});

export default function PricingPage() {
  return (
    <div data-scene={4} className="mx-auto min-h-[100svh] max-w-[1240px] px-5 pb-24 pt-32 sm:px-8 sm:pt-40">
      <JsonLd data={pricingGraph(PLANS)} />
      <p className="eyebrow rise">Pricing</p>
      <h1 className="text-display rise mt-6 max-w-[44rem] text-ink" style={{ "--i": 1 } as React.CSSProperties}>Monthly, 6-month or yearly plans.</h1>
      <p className="rise mt-6 max-w-[34rem] text-[17px] leading-7 text-muted" style={{ "--i": 2 } as React.CSSProperties}>
        Priced in US dollars, billed monthly, every 6 months, or yearly. Mailboxes, DNS guidance and IMAP/SMTP access are included, with no surprise add-ons. Upgrade when your team grows.
      </p>

      <PricingPlans plans={PLANS} />

      <p className="mt-6 flex items-start gap-2.5 text-sm text-muted"><span className="live-dot mt-1.5" />Plan limits and pricing are configurable and may change. Final entitlements are confirmed at checkout, where you can also choose to pay in another currency.</p>
    </div>
  );
}
