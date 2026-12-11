"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { PricingCard } from "@/components/marketing/pricing-card";
import { api } from "@/lib/api/client";
import { ApiClientError } from "@/lib/api/errors";
import { CurrencyToggle, IntervalToggle } from "@/components/billing/interval-toggle";
import { INTERVAL_NAME, INTERVAL_UNIT, bestSavings, planPrice } from "@/lib/constants/plans";
import { formatDateLong, formatMoney } from "@/lib/formatting";
import type { BillingInterval, Currency } from "@/types";

export default function SubscriptionPage() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["subscription"],
    queryFn: async () => (await api.getSubscription()).data,
  });

  const plansQuery = useQuery({
    queryKey: ["plans"],
    queryFn: async () => (await api.listPlans()).data,
  });
  // Only plans the server knows can be bought; never fall back to built-in IDs.
  const plans = plansQuery.data ?? [];
  const currencies = plans[0]?.currencies ?? ["USD"];
  const [currency, setCurrency] = useState<Currency>("USD");
  const [interval, setBillingInterval] = useState<BillingInterval | null>(null);
  // Default to the interval the customer is already on.
  const shownInterval: BillingInterval = interval ?? data?.billingInterval ?? "yearly";

  const checkoutMutation = useMutation({
    mutationFn: (planId: string) => api.createCheckout(planId, shownInterval, currency),
    onSuccess: (res) => {
      window.location.assign(res.data.checkoutUrl);
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiClientError ? err.message : "Could not start checkout.",
      );
    },
  });

  const isCurrent = (planId: string): boolean =>
    data?.planId === planId && data.billingInterval === shownInterval && ["active", "trialing", "past_due"].includes(data.status);

  if (isLoading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-40" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="mx-auto max-w-5xl rounded-md border border-border bg-surface p-6">
        <p className="font-medium text-ink">Could not load subscription.</p>
        <Button className="mt-3" variant="secondary" onClick={() => void refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Subscription
        </h1>
        <p className="mt-1 text-sm text-muted">
          Prices are in US dollars, billed monthly, every 6 months, or yearly. Your service activates as soon as Bachs confirms payment.
        </p>
      </div>

      {data ? (
        <section className="rounded-md border border-border bg-surface p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">
                Current plan
              </p>
              <p className="mt-1 text-xl font-semibold text-ink">{data.planName}</p>
              <p className="mt-1 text-sm text-muted">
                {formatMoney(data.priceUsd, data.currency)} / {INTERVAL_UNIT[data.billingInterval] ?? "year"} · Renews{" "}
                {formatDateLong(data.renewalDate)}
              </p>
            </div>
            <StatusBadge
              label={data.status}
              tone={data.status === "active" ? "success" : "warning"}
            />
          </div>
        </section>
      ) : (
        <section className="rounded-md border border-dashed border-border bg-surface p-5">
          <p className="font-medium text-ink">No active subscription</p>
          <p className="mt-1 text-sm text-muted">
            Choose a plan below to activate business email for your account.
          </p>
        </section>
      )}

      <section>
        <h2 className="font-semibold text-ink">{data ? "Renew, upgrade or change plan" : "Choose a plan"}</h2>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <IntervalToggle value={shownInterval} onChange={setBillingInterval} savings={bestSavings(plans)} />
          <CurrencyToggle value={currency} onChange={setCurrency} currencies={currencies} />
        </div>
        {currency !== "USD" ? (
          <p className="mt-2 text-xs text-muted">Converted from the US dollar price at today&apos;s rate.</p>
        ) : null}
        {plansQuery.isLoading ? (
          <Skeleton className="mt-6 h-64" />
        ) : !plans.length ? (
          <div className="mt-6">
            <div className="rounded-md border border-warning/40 bg-warning/10 p-4 text-sm text-ink">
            {plansQuery.isError ? "We couldn't load plans right now. Please refresh the page." : "No plans are available for purchase yet. Please contact support."}
          </div>
          </div>
        ) : null}
        <div className="mt-6 grid gap-5 md:grid-cols-3">
          {plans.map((plan) => (
            <div key={plan.id} className="flex flex-col">
              <PricingCard plan={plan} interval={shownInterval} currency={currency} showCta={false} />
              <Button
                className="mt-3"
                variant={isCurrent(plan.id) ? "secondary" : "accent"}
                disabled={checkoutMutation.isPending}
                loading={checkoutMutation.isPending && checkoutMutation.variables === plan.id}
                onClick={() => checkoutMutation.mutate(plan.id)}
              >
                {isCurrent(plan.id)
                  ? `Renew ${INTERVAL_NAME[shownInterval].toLowerCase()} · ${formatMoney(planPrice(plan, shownInterval, currency), currency)}`
                  : `Pay ${formatMoney(planPrice(plan, shownInterval, currency), currency)} / ${INTERVAL_UNIT[shownInterval]}`}
              </Button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
