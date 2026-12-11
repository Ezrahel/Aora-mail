"use client";

import { useState } from "react";
import { Reveal } from "@/components/landing/reveal";
import { IntervalToggle } from "@/components/billing/interval-toggle";
import { PricingCard } from "@/components/marketing/pricing-card";
import { bestSavings } from "@/lib/constants/plans";
import type { BillingInterval, Plan } from "@/types";

export function PricingPlans({ plans }: { plans: Plan[] }) {
  const [interval, setBillingInterval] = useState<BillingInterval>("yearly");
  return (
    <>
      <IntervalToggle value={interval} onChange={setBillingInterval} savings={bestSavings(plans)} className="mt-10" />
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {plans.map((plan, index) => (
          <Reveal key={plan.id} delay={index * 0.07}>
            <PricingCard plan={plan} interval={interval} />
          </Reveal>
        ))}
      </div>
    </>
  );
}
