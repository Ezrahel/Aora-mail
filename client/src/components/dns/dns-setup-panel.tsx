"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HelpCircle, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonClasses } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Skeleton } from "@/components/ui/skeleton";
import { DnsStatusBadge, DomainStatusBadge } from "@/components/ui/status-badge";
import { api } from "@/lib/api/client";
import { ApiClientError } from "@/lib/api/errors";
import { formatDate } from "@/lib/formatting";
import type { Domain, DnsRecord } from "@/types";

const OWNERSHIP_HOST = "_aora-verification";

/** What the customer should do next, in plain language. */
function StepNotice({ domain }: { domain: Domain }) {
  const box = "rounded-md border border-border bg-surface/60 p-3 text-sm text-muted";
  switch (domain.nextStep) {
    case "verify_ownership":
      return (
        <p className={box}>
          <strong className="font-medium text-ink">Step 1 of 2 — prove you own {domain.name}.</strong>{" "}
          Add the TXT record below at your domain registrar, then press Verify. Your email records appear
          here once ownership is confirmed.
        </p>
      );
    case "choose_plan":
      return (
        <p className={box}>
          <strong className="font-medium text-ink">Ownership confirmed.</strong> Choose a plan to activate
          email for this domain.{" "}
          <Link href="/dashboard/subscription" className="text-ink underline">
            View plans
          </Link>
        </p>
      );
    case "provisioning":
      return <p className={box}>We are setting up {domain.name} on the mail server. This usually takes under a minute — press Verify to check again.</p>;
    case "error":
      return <p className="rounded-md border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-300">{domain.problem ?? "Setup could not be completed."} Press Verify to try again.</p>;
    case "suspended":
      return <p className="rounded-md border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-300">This domain is suspended. Renew your plan or contact support.</p>;
    case "configure_dns":
      return (
        <p className={box}>
          <strong className="font-medium text-ink">Step 2 of 2 — connect email.</strong> Add the records
          marked Required, then press Verify. DNS changes can take up to an hour to appear.
        </p>
      );
    default:
      return null;
  }
}

export function DnsSetupPanel({
  domain,
  onVerified,
}: {
  domain: Domain;
  onVerified: (domain: Domain) => void;
}) {
  const queryClient = useQueryClient();
  const [explaining, setExplaining] = useState<string | null>(null);

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["dns", domain.id],
    queryFn: async () => (await api.getDnsRecords(domain.id)).data,
  });

  const verifyMutation = useMutation({
    mutationFn: () => api.verifyDomain(domain.id),
    onSuccess: async (res) => {
      const ok = res.data.status === "active";
      if (ok) toast.success(res.message ?? "Domain verified");
      else toast.info(res.message ?? "Some records still need attention");
      onVerified(res.data);
      await queryClient.invalidateQueries({ queryKey: ["dns", domain.id] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : "We couldn't verify DNS. Please try again.");
    },
  });

  // Before ownership is proven only the verification record is relevant.
  const records = (data ?? []).filter((r) => domain.ownershipVerified || r.name === OWNERSHIP_HOST);
  const canVerify = domain.nextStep !== "choose_plan" && domain.nextStep !== "suspended";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <DomainStatusBadge status={domain.status} />
          {domain.lastDnsCheckAt ? <span className="text-xs text-muted">Checked {formatDate(domain.lastDnsCheckAt)}</span> : null}
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" loading={isFetching} onClick={() => void refetch()}>
            <RefreshCw className="size-3.5" />
            Refresh
          </Button>
          {canVerify ? (
            <Button size="sm" variant="accent" loading={verifyMutation.isPending} onClick={() => verifyMutation.mutate()}>
              Verify
            </Button>
          ) : domain.nextStep === "choose_plan" ? (
            <Link href="/dashboard/subscription" className={buttonClasses("accent", "sm")}>Choose plan</Link>
          ) : null}
        </div>
      </div>

      <StepNotice domain={domain} />

      {isLoading ? (
        <Skeleton className="h-40" />
      ) : isError ? (
        <div className="rounded-md border border-border p-4 text-sm">
          <p className="text-ink">Could not load DNS records.</p>
          <Button className="mt-2" size="sm" variant="secondary" onClick={() => void refetch()}>Retry</Button>
        </div>
      ) : (
        <>
          <p className="text-xs text-muted">
            In the Name column, <span className="font-mono">@</span> means the domain itself. Some registrars want just the
            part shown (e.g. <span className="font-mono">_dmarc</span>); others want it followed by your domain.
          </p>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">Type</th>
                  <th className="py-2 pr-3 font-medium">Name</th>
                  <th className="py-2 pr-3 font-medium">Value</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {records.map((record) => (
                  <DnsRow
                    key={record.id}
                    record={record}
                    explaining={explaining}
                    onExplain={() => setExplaining((id) => (id === record.id ? null : record.id))}
                  />
                ))}
              </tbody>
            </table>
          </div>

          <ul className="space-y-3 md:hidden">
            {records.map((record) => (
              <li key={record.id} className="rounded-md border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-mono text-xs font-medium text-ink">
                    {record.type} · {record.name}
                    {record.priority != null ? ` · priority ${record.priority}` : ""}
                  </p>
                  <DnsStatusBadge status={record.status} />
                </div>
                <p className="mt-2 break-all font-mono text-xs text-muted">{record.value}</p>
                <Observed record={record} />
                <div className="mt-3 flex gap-2">
                  <CopyButton value={record.value} />
                  <Button size="sm" variant="ghost" onClick={() => setExplaining((id) => (id === record.id ? null : record.id))}>
                    <HelpCircle className="size-3.5" />
                    Explain
                  </Button>
                </div>
                {explaining === record.id ? <p className="mt-2 text-sm text-muted">{record.explanation}</p> : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function Observed({ record }: { record: DnsRecord }) {
  if (!record.observed || record.status === "verified") return null;
  return <p className="mt-1 break-all text-xs text-amber-300">{record.observed}</p>;
}

function DnsRow({ record, explaining, onExplain }: { record: DnsRecord; explaining: string | null; onExplain: () => void }) {
  return (
    <>
      <tr className="border-b border-border align-top">
        <td className="py-3 pr-3 font-mono text-xs">{record.type}</td>
        <td className="py-3 pr-3 font-mono text-xs">{record.name}</td>
        <td className="max-w-[260px] py-3 pr-3 break-all font-mono text-xs text-muted">
          {record.priority != null ? `${record.priority} ` : ""}
          {record.value}
          <Observed record={record} />
        </td>
        <td className="py-3 pr-3">
          <DnsStatusBadge status={record.status} />
        </td>
        <td className="py-3">
          <div className="flex flex-wrap gap-1">
            <CopyButton value={record.value} />
            <Button size="sm" variant="ghost" onClick={onExplain}>
              <HelpCircle className="size-3.5" />
              Explain
            </Button>
          </div>
        </td>
      </tr>
      {explaining === record.id ? (
        <tr className="border-b border-border bg-surface/60">
          <td colSpan={5} className="px-2 py-3 text-sm text-muted">
            <strong className="font-medium text-ink">{record.purpose}.</strong> {record.explanation}
          </td>
        </tr>
      ) : null}
    </>
  );
}
