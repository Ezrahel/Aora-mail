"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { PricingCard } from "@/components/marketing/pricing-card";
import { api } from "@/lib/api/client";
import { ApiClientError } from "@/lib/api/errors";
import { CurrencyToggle, IntervalToggle } from "@/components/billing/interval-toggle";
import { INTERVAL_NAME, INTERVAL_UNIT, bestSavings, planPrice } from "@/lib/constants/plans";
import { formatDate, formatDateLong, formatMoney } from "@/lib/formatting";
import type { BillingInterval, Currency, Plan, PlanQuote } from "@/types";

export default function SubscriptionPage() {
  const queryClient = useQueryClient();
  const [confirmCancel, setConfirmCancel] = useState(false);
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
  const [extraDomains, setExtraDomains] = useState(1);
  // Default to the interval the customer is already on.
  const shownInterval: BillingInterval = interval ?? data?.billingInterval ?? "yearly";

  // What each plan costs this customer right now: renewal, prorated upgrade or scheduled downgrade.
  const quotesQuery = useQuery({
    queryKey: ["billing-quotes", shownInterval, extraDomains],
    queryFn: async () => (await api.getBillingQuotes(shownInterval, extraDomains)).data,
    enabled: !isLoading,
  });
  const quotes = quotesQuery.data;
  const quoteFor = (planId: string): PlanQuote | undefined => quotes?.plans.find((q) => q.planId === planId);
  const addon = quotes?.domainAddon ?? null;

  /** Quotes are in USD; show them in the chosen currency at the plans' rate. */
  const money = (usd: number): string => {
    if (currency === "USD") return formatMoney(usd, "USD");
    const ref = plans.find((p) => p.priceYearlyNgn && p.priceYearlyUsd);
    return ref ? formatMoney(Math.round((usd * ref.priceYearlyNgn!) / ref.priceYearlyUsd), currency) : formatMoney(usd, "USD");
  };

  const refreshBilling = async () => {
    await Promise.all(["subscription", "billing-quotes", "invoices", "dashboard"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
  };

  const redirect = async (res: { data: { checkoutUrl: string | null } }) => {
    if (res.data.checkoutUrl) {
      window.location.assign(res.data.checkoutUrl);
      return;
    }
    // Account credit paid for everything; the change is already applied.
    toast.success("Done. Paid with your account credit.");
    await refreshBilling();
  };
  const onCheckoutError = (err: unknown) => {
    toast.error(err instanceof ApiClientError ? err.message : "Could not start checkout.");
  };

  const checkoutMutation = useMutation({
    mutationFn: (planId: string) => api.createCheckout(planId, shownInterval, currency),
    onSuccess: redirect,
    onError: onCheckoutError,
  });

  const addonMutation = useMutation({
    mutationFn: (quantity: number) => api.buyExtraDomains(quantity, currency),
    onSuccess: redirect,
    onError: onCheckoutError,
  });

  const cancelChangeMutation = useMutation({
    mutationFn: () => api.cancelScheduledChange(),
    onSuccess: async (res) => {
      setConfirmCancel(false);
      toast.success(`Scheduled change cancelled. ${formatMoney(res.data.creditUsd)} was added to your account credit.`);
      await refreshBilling();
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : "Could not cancel the scheduled change.");
    },
  });

  const busy = checkoutMutation.isPending || addonMutation.isPending || cancelChangeMutation.isPending;

  function planButton(plan: Plan) {
    const q = quoteFor(plan.id);
    if (!q) {
      // Quotes unavailable (mock mode or a failed request): plain price.
      return { label: `Pay ${formatMoney(planPrice(plan, shownInterval, currency), currency)} / ${INTERVAL_UNIT[shownInterval]}`, variant: "accent" as const, hint: null as string | null, warnings: [] as string[] };
    }
    const extras = (q.extraDomains ? ` Includes ${q.extraDomains} extra domain${q.extraDomains === 1 ? "" : "s"}.` : "")
      + (q.creditAppliedUsd ? ` ${money(q.creditAppliedUsd)} of your credit is applied.` : "");
    const pay = (suffix = "") => (q.amountUsd === 0 ? "paid with credit" : `${money(q.amountUsd)}${suffix}`);
    switch (q.kind) {
      case "renew":
        return { label: `Renew ${INTERVAL_NAME[shownInterval].toLowerCase()} · ${pay()}`, variant: "secondary" as const, hint: `Adds a period after ${formatDate(data!.renewalDate)}.${extras}`, warnings: q.warnings };
      case "upgrade":
        return { label: `Upgrade · ${pay(" today")}`, variant: "accent" as const, hint: `You only pay the difference for the time left. Starts right away and keeps your ${INTERVAL_NAME[q.interval].toLowerCase()} renewal on ${formatDate(q.periodEnd)}.${extras}`, warnings: q.warnings };
      case "downgrade":
        return { label: `Switch on ${formatDate(q.effectiveAt)} · ${pay()}`, variant: "secondary" as const, hint: `You keep ${data?.planName ?? "your plan"} until ${formatDate(q.effectiveAt)}. This pays for the first ${INTERVAL_NAME[q.interval].toLowerCase()} period after that.${extras}`, warnings: q.warnings };
      default:
        return { label: q.amountUsd === 0 ? "Activate · paid with credit" : `Pay ${money(q.amountUsd)} / ${INTERVAL_UNIT[q.interval]}`, variant: "accent" as const, hint: extras.trim() || null, warnings: q.warnings };
    }
  }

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
          Prices are in US dollars, billed monthly, every 6 months, or yearly. Upgrades start right away and you only pay the difference for the time left. Your service activates as soon as Bachs confirms payment.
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
              {data.includedDomains ? (
                <p className="mt-1 text-sm text-muted">
                  Domains: {data.includedDomains} included
                  {data.extraDomains ? ` + ${data.extraDomains} extra` : ""}
                </p>
              ) : null}
              {data.creditUsd ? (
                <p className="mt-1 text-sm text-accent">
                  Account credit: {formatMoney(data.creditUsd)}. It&apos;s used automatically on your next purchase.
                </p>
              ) : null}
            </div>
            <StatusBadge
              label={data.status}
              tone={data.status === "active" ? "success" : "warning"}
            />
          </div>
          {data.pendingChange ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface-2 p-3">
              <p className="text-sm text-ink">
                Switching to {data.pendingChange.planName ?? "a new plan"} ({INTERVAL_NAME[data.pendingChange.interval].toLowerCase()}) on{" "}
                {formatDateLong(data.pendingChange.effectiveAt)}. It&apos;s already paid for, and you keep {data.planName} until then.
              </p>
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => setConfirmCancel(true)}>
                Cancel scheduled change
              </Button>
            </div>
          ) : null}
        </section>
      ) : (
        <section className="rounded-md border border-dashed border-border bg-surface p-5">
          <p className="font-medium text-ink">No active subscription</p>
          <p className="mt-1 text-sm text-muted">
            Choose a plan below to activate business email for your account.
          </p>
        </section>
      )}

      {addon ? (
        <section className="rounded-md border border-border bg-surface p-5">
          <h2 className="font-semibold text-ink">Extra domains</h2>
          <p className="mt-1 text-sm text-muted">
            You&apos;re using {addon.domainsInUse} of {addon.includedDomains + addon.extraDomains} domains. Add more for{" "}
            {money(addon.pricePerYearUsd)} a year each. You pay today for the time left until your renewal
            {addon.periodEnd ? ` on ${formatDate(addon.periodEnd)}` : ""}, then they renew with your plan.
          </p>
          {addon.blockedReason ? (
            <p className="mt-3 text-sm text-warning">{addon.blockedReason}</p>
          ) : null}
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div className="w-32">
              <Input
                label="Domains to add"
                name="extraDomains"
                type="number"
                min={1}
                max={addon.maxQuantity}
                value={extraDomains}
                onChange={(e) => setExtraDomains(Math.min(addon.maxQuantity, Math.max(1, Math.floor(Number(e.target.value) || 1))))}
              />
            </div>
            <Button
              variant="accent"
              disabled={busy || !!addon.blockedReason || quotesQuery.isFetching}
              loading={addonMutation.isPending}
              onClick={() => addonMutation.mutate(extraDomains)}
            >
              Add {extraDomains} domain{extraDomains === 1 ? "" : "s"} · {money(addon.amountUsd)} today
            </Button>
          </div>
        </section>
      ) : null}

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
          {plans.map((plan) => {
            const q = quoteFor(plan.id);
            const button = planButton(plan);
            return (
              <div key={plan.id} className="flex flex-col">
                <PricingCard plan={plan} interval={shownInterval} currency={currency} showCta={false} />
                <Button
                  className="mt-3"
                  variant={button.variant}
                  disabled={busy || quotesQuery.isFetching || !!q?.blockedReason}
                  loading={checkoutMutation.isPending && checkoutMutation.variables === plan.id}
                  onClick={() => checkoutMutation.mutate(plan.id)}
                >
                  {button.label}
                </Button>
                {q?.blockedReason ? (
                  <p className="mt-2 text-xs text-warning">{q.blockedReason}</p>
                ) : button.hint ? (
                  <p className="mt-2 text-xs text-muted">{button.hint}</p>
                ) : null}
                {button.warnings.map((w) => (
                  <p key={w} className="mt-1 text-xs text-warning">{w}</p>
                ))}
              </div>
            );
          })}
        </div>
      </section>

      {data?.pendingChange ? (
        <ConfirmDialog
          open={confirmCancel}
          onClose={() => setConfirmCancel(false)}
          title="Cancel scheduled change?"
          description={`You'll stay on ${data.planName} and your plan will renew on ${formatDateLong(data.pendingChange.effectiveAt)} as before. The ${formatMoney(data.pendingChange.amountUsd)} you paid for ${data.pendingChange.planName ?? "the new plan"} becomes account credit, used automatically on your next purchase. It isn't refunded to your card.`}
          confirmLabel="Cancel change"
          loading={cancelChangeMutation.isPending}
          onConfirm={() => cancelChangeMutation.mutate()}
        />
      ) : null}
    </div>
  );
}
