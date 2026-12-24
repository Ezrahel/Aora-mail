"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { useEffect, useState } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { DnsSetupPanel } from "@/components/dns/dns-setup-panel";
import { DomainAvailability, domainBlockReason, useDomainCheck } from "@/components/domains/domain-availability";
import { IntervalToggle } from "@/components/billing/interval-toggle";
import { generateMailboxPassword } from "@/lib/security/password";
import { api } from "@/lib/api/client";
import { readPendingDomain } from "@/lib/scene/address";
import { ApiClientError } from "@/lib/api/errors";
import { useAuth } from "@/lib/auth/auth-context";
import { INTERVAL_UNIT, bestSavings, isBillingInterval, offersInterval, planPrice } from "@/lib/constants/plans";
import { formatMoney, cn } from "@/lib/formatting";
import {
  createMailboxSchema,
  domainSchema,
  type CreateMailboxFormValues,
  type DomainFormValues,
} from "@/lib/validation/schemas";
import type { BillingInterval, OnboardingStep } from "@/types";

/** The interval picked on the public pricing page, carried through sign-up. */
function readPendingInterval(): BillingInterval {
  try {
    const saved = sessionStorage.getItem("aora.pendingInterval");
    return isBillingInterval(saved) ? saved : "yearly";
  } catch {
    return "yearly";
  }
}

const STEPS: Array<{ id: OnboardingStep; label: string }> = [
  { id: "account", label: "Account" },
  { id: "business", label: "Business" },
  { id: "domain", label: "Domain" },
  { id: "plan", label: "Plan" },
  { id: "payment", label: "Payment" },
  { id: "dns", label: "DNS" },
  { id: "mailbox", label: "Mailbox" },
  { id: "complete", label: "Complete" },
];

export default function OnboardingPage() {
  const { session, loading } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!loading && !session) {
      router.replace("/login?next=/onboarding");
    }
  }, [loading, session, router]);

  const onboardingQuery = useQuery({
    queryKey: ["onboarding"],
    queryFn: async () => (await api.getOnboarding()).data,
    enabled: Boolean(session),
  });

  const domainsQuery = useQuery({
    queryKey: ["domains"],
    queryFn: async () => (await api.listDomains()).data,
    enabled: Boolean(session),
  });

  const stepMutation = useMutation({
    mutationFn: (step: OnboardingStep) => api.updateOnboardingStep(step),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["onboarding"] });
    },
  });

  if (loading || !session || onboardingQuery.isLoading) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="mt-6 h-64" />
      </div>
    );
  }

  const state = onboardingQuery.data ?? {
    currentStep: "domain" as OnboardingStep,
    completedSteps: ["account", "business"] as OnboardingStep[],
  };

  const current = state.currentStep;

  return (
    <div className="min-h-screen w-full bg-background">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4">
          <p className="text-sm font-semibold text-ink">Setup guide</p>
          <Link href="/dashboard" className="text-sm text-muted hover:text-ink">
            Save & continue later
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-3xl px-4 py-10">
        <ol className="flex flex-wrap gap-2">
          {STEPS.map((s, i) => {
            const done =
              state.completedSteps.includes(s.id) || s.id === "complete" && current === "complete";
            const active = current === s.id;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                    active && "border-ink bg-ink text-[#0a0c0b]",
                    done && !active && "border-accent/40 bg-accent/10 text-accent",
                    !done && !active && "border-border bg-surface text-muted",
                  )}
                  onClick={() => stepMutation.mutate(s.id)}
                >
                  {i + 1}. {s.label}
                </button>
              </li>
            );
          })}
        </ol>

        <div className="mt-8 rounded-md border border-border bg-surface p-6">
          {current === "account" || current === "business" ? (
            <StepDone
              title="Account ready"
              body={`Signed in as ${session.user.email} for ${session.organization.name}.`}
              nextLabel="Continue to domain"
              onNext={() => stepMutation.mutate("domain")}
            />
          ) : null}

          {current === "domain" ? (
            <DomainStep
              onDone={() => {
                void queryClient.invalidateQueries({ queryKey: ["domains"] });
                void queryClient.invalidateQueries({ queryKey: ["onboarding"] });
                stepMutation.mutate("plan");
              }}
            />
          ) : null}

          {current === "plan" || current === "payment" ? (
            <PlanStep
              selectedPlanId={state.selectedPlanId}
              onDone={() => {
                void queryClient.invalidateQueries({ queryKey: ["onboarding"] });
                void queryClient.invalidateQueries({ queryKey: ["subscription"] });
                stepMutation.mutate("dns");
              }}
            />
          ) : null}

          {current === "dns" ? (
            domainsQuery.data?.[0] ? (
              <div className="space-y-4">
                <div>
                  <h2 className="text-lg font-semibold text-ink">Configure DNS</h2>
                  <p className="mt-1 text-sm text-muted">
                    Your domain needs a few DNS records so your email can work correctly.
                  </p>
                </div>
                <DnsSetupPanel
                  domain={domainsQuery.data[0]}
                  onVerified={() => {
                    void queryClient.invalidateQueries({ queryKey: ["domains"] });
                    void queryClient.invalidateQueries({ queryKey: ["onboarding"] });
                  }}
                />
                <Button variant="accent" onClick={() => stepMutation.mutate("mailbox")}>
                  Continue to mailbox
                </Button>
              </div>
            ) : (
              <StepDone
                title="Add a domain first"
                body="You need a domain before configuring DNS."
                nextLabel="Add domain"
                onNext={() => stepMutation.mutate("domain")}
              />
            )
          ) : null}

          {current === "mailbox" ? (
            <MailboxStep
              onBackToDns={() => stepMutation.mutate("dns")}
              onDone={() => {
                void queryClient.invalidateQueries({ queryKey: ["mailboxes"] });
                void queryClient.invalidateQueries({ queryKey: ["onboarding"] });
                stepMutation.mutate("complete");
              }}
            />
          ) : null}

          {current === "complete" ? (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold text-ink">You&apos;re set up</h2>
              <p className="text-sm text-muted">
                Your business email account is ready. Manage domains, mailboxes, and
                billing from the dashboard anytime.
              </p>
              <Link href="/dashboard" className={buttonClasses("accent", "md")}>
                Go to dashboard
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function StepDone({
  title,
  body,
  nextLabel,
  onNext,
}: {
  title: string;
  body: string;
  nextLabel: string;
  onNext: () => void;
}) {
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      <p className="text-sm text-muted">{body}</p>
      <Button variant="accent" onClick={onNext}>
        {nextLabel}
      </Button>
    </div>
  );
}

function DomainStep({ onDone }: { onDone: () => void }) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<DomainFormValues>({
    resolver: zodResolver(domainSchema),
    defaultValues: { name: readPendingDomain() },
  });
  const check = useDomainCheck(watch("name") ?? "");
  const blocked = domainBlockReason(check);

  async function onSubmit(values: DomainFormValues) {
    if (blocked) { toast.error(blocked); return; }
    try {
      const res = await api.createDomain(values);
      toast.success(res.message ?? "Domain added");
      onDone();
    } catch (err) {
      toast.error(
        err instanceof ApiClientError ? err.message : "Could not add domain.",
      );
    }
  }

  return (
    <form className="space-y-4" onSubmit={handleSubmit(onSubmit)} noValidate>
      <div>
        <h2 className="text-lg font-semibold text-ink">Connect your domain</h2>
        <p className="mt-1 text-sm text-muted">
          Use a domain you already own. You&apos;ll configure DNS in a later step.
        </p>
      </div>
      <Input
        label="Domain"
        placeholder="yourcompany.ng"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        error={errors.name?.message}
        {...register("name")}
      />
      <DomainAvailability check={check} onPick={(d) => setValue("name", d, { shouldValidate: true })} />
      <Button type="submit" variant="accent" loading={isSubmitting} disabled={Boolean(blocked)}>
        Add domain
      </Button>
    </form>
  );
}

function PlanStep({
  selectedPlanId,
  onDone,
}: {
  selectedPlanId?: string;
  onDone: () => void;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const [interval, setBillingInterval] = useState<BillingInterval>(readPendingInterval);
  const plansQuery = useQuery({
    queryKey: ["plans"],
    queryFn: async () => (await api.listPlans()).data,
  });
  // Only plans the server knows can be bought; never fall back to built-in IDs.
  const plans = plansQuery.data ?? [];

  async function choose(planId: string) {
    setPending(planId);
    try {
      const res = await api.createCheckout(planId, interval, "USD");
      if (res.data.checkoutUrl) {
        window.location.assign(res.data.checkoutUrl);
      } else {
        // Account credit covered the plan; it is already active.
        toast.success("Plan activated with your account credit.");
        onDone();
      }
    } catch (err) {
      toast.error(
        err instanceof ApiClientError ? err.message : "Could not activate plan.",
      );
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-ink">Choose a plan</h2>
        <p className="mt-1 text-sm text-muted">
          Pay monthly, every 6 months, or yearly in US dollars. You can switch to another currency on the checkout page.
        </p>
      </div>
      <IntervalToggle value={interval} onChange={setBillingInterval} savings={bestSavings(plans)} />
      {plansQuery.isLoading ? (
        <Skeleton className="h-48" />
      ) : !plans.length ? (
        <div className="rounded-md border border-warning/40 bg-warning/10 p-4 text-sm text-ink">
        {plansQuery.isError ? "We couldn't load plans right now. Please refresh the page." : "No plans are available for purchase yet. Please contact support."}
      </div>
      ) : null}
      <ul className="space-y-3">
        {plans.map((plan) => (
          <li
            key={plan.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-4"
          >
            <div>
              <p className="font-medium text-ink">{plan.name}</p>
              <p className="text-sm text-muted">
                {formatMoney(planPrice(plan, interval))}/{INTERVAL_UNIT[offersInterval(plan, interval) ? interval : "yearly"]} · {plan.mailboxLimit} mailbox
                {plan.mailboxLimit === 1 ? "" : "es"} · {plan.mailboxLimit * plan.storageGbPerMailbox} GB
                {plan.domainLimit ? ` · ${plan.domainLimit} domain${plan.domainLimit === 1 ? "" : "s"}` : null}
              </p>
            </div>
            <Button
              variant={selectedPlanId === plan.id ? "secondary" : "accent"}
              size="sm"
              loading={pending === plan.id}
              onClick={() => void choose(plan.id)}
            >
              {selectedPlanId === plan.id ? "Selected" : "Select"}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MailboxStep({
  onDone,
  onBackToDns,
}: {
  onDone: () => void;
  onBackToDns: () => void;
}) {
  const domainsQuery = useQuery({
    queryKey: ["domains"],
    queryFn: async () => (await api.listDomains()).data,
  });

  const activeDomains = (domainsQuery.data ?? []).filter(
    (d) => d.status === "active" || d.status === "verified",
  );
  const firstActiveId = activeDomains[0]?.id;

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<CreateMailboxFormValues>({
    resolver: zodResolver(createMailboxSchema),
    defaultValues: {
      localPart: "info",
      domainId: "",
      password: "",
    },
  });

  useEffect(() => {
    if (firstActiveId) setValue("domainId", firstActiveId);
  }, [firstActiveId, setValue]);

  async function onSubmit(values: CreateMailboxFormValues) {
    try {
      const res = await api.createMailbox(values);
      toast.success(res.message ?? "Mailbox created");
      onDone();
    } catch (err) {
      toast.error(
        err instanceof ApiClientError ? err.message : "Could not create mailbox.",
      );
    }
  }

  if (!activeDomains.length) {
    return (
      <StepDone
        title="Verify DNS first"
        body="Activate your domain before creating a mailbox."
        nextLabel="Back to DNS"
        onNext={onBackToDns}
      />
    );
  }

  return (
    <form className="space-y-4" onSubmit={handleSubmit(onSubmit)} noValidate>
      <div>
        <h2 className="text-lg font-semibold text-ink">Create your first mailbox</h2>
        <p className="mt-1 text-sm text-muted">
          Start with something memorable like info@ or hello@.
        </p>
      </div>
      <Input
        label="Email prefix"
        error={errors.localPart?.message}
        {...register("localPart")}
      />
      <Select
        label="Domain"
        options={activeDomains.map((d) => ({ value: d.id, label: d.name }))}
        error={errors.domainId?.message}
        {...register("domainId")}
      />
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Input
            label="Password"
            type="text"
            autoComplete="new-password"
            error={errors.password?.message}
            {...register("password")}
          />
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={() => setValue("password", generateMailboxPassword(), { shouldValidate: true })}
        >
          Generate
        </Button>
      </div>
      <p className="text-xs text-muted">
        Save this password now. Aora does not store mailbox passwords, so it cannot be shown again (you can always reset it).
      </p>
      <Button type="submit" variant="accent" loading={isSubmitting}>
        Create mailbox
      </Button>
    </form>
  );
}
