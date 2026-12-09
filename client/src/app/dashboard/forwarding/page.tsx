"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRightLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { api } from "@/lib/api/client";
import { ApiClientError } from "@/lib/api/errors";
import { usableDomains } from "@/lib/domains";
import type { Forwarder } from "@/types";

const errorMessage = (err: unknown, fallback: string): string => (err instanceof ApiClientError ? err.message : fallback);
const splitList = (v: string): string[] => v.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);

export default function ForwardingPage() {
  const cache = useQueryClient();
  const [domainId, setDomainId] = useState("");
  const [source, setSource] = useState("");
  const [destinations, setDestinations] = useState("");
  const [keepCopy, setKeepCopy] = useState(true);
  const [toRemove, setToRemove] = useState<Forwarder | null>(null);

  const domains = useQuery({ queryKey: ["domains"], queryFn: async () => (await api.listDomains()).data });
  const mailboxes = useQuery({ queryKey: ["mailboxes"], queryFn: async () => (await api.listMailboxes()).data });
  const forwarders = useQuery({ queryKey: ["forwarders"], queryFn: async () => (await api.listForwarders()).data });

  const available = usableDomains(domains.data);
  const domainName = available.find((d) => d.id === domainId)?.name;
  const isExistingMailbox = Boolean(domainName && mailboxes.data?.some((m) => m.email === `${source.trim().toLowerCase()}@${domainName}`));

  const create = useMutation({
    mutationFn: () => api.createForwarder({ domainId, source: source.trim().toLowerCase(), destinations: splitList(destinations), keepCopy: isExistingMailbox ? keepCopy : undefined }),
    onSuccess: async (res) => {
      setSource("");
      setDestinations("");
      toast.success(res.message ?? "Address created.");
      await cache.invalidateQueries({ queryKey: ["forwarders"] });
    },
    onError: (err) => toast.error(errorMessage(err, "Could not create the address.")),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteForwarder(id),
    onSuccess: async () => {
      toast.success("Address removed.");
      setToRemove(null);
      await cache.invalidateQueries({ queryKey: ["forwarders"] });
    },
    onError: (err) => toast.error(errorMessage(err, "Could not remove the address.")),
  });

  const domainOptions = [{ value: "", label: "Choose domain" }, ...available.map((d) => ({ value: d.id, label: d.name }))];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink">Aliases & forwarding</h1>
        <p className="mt-1 text-sm text-muted">
          An <strong className="font-medium text-ink">alias</strong> delivers an extra address (like sales@) into your existing mailboxes.
          <strong className="font-medium text-ink"> Forwarding</strong> sends a copy to an address outside your domain.
        </p>
      </div>

      <section className="space-y-3 rounded-md border border-border bg-surface p-5">
        {!available.length && !domains.isLoading ? (
          <p className="text-sm text-muted">Finish setting up a domain to create aliases.</p>
        ) : null}
        <Select label="Domain" value={domainId} onChange={(event) => setDomainId(event.target.value)} options={domainOptions} />
        <Input
          label="Address"
          value={source}
          onChange={(event) => setSource(event.target.value)}
          placeholder="sales"
          hint={domainName && source ? `${source.trim().toLowerCase()}@${domainName}` : undefined}
        />
        <Input
          label="Deliver to"
          value={destinations}
          onChange={(event) => setDestinations(event.target.value)}
          placeholder="info@yourcompany.ng, owner@gmail.com"
          hint="One or more addresses, separated by commas."
        />
        {isExistingMailbox ? (
          <label className="flex items-center gap-2 text-sm text-muted">
            <input type="checkbox" checked={keepCopy} onChange={(e) => setKeepCopy(e.target.checked)} />
            Keep a copy in {source.trim().toLowerCase()}@{domainName}
          </label>
        ) : null}
        <Button disabled={!domainId || !source.trim() || !splitList(destinations).length} loading={create.isPending} onClick={() => create.mutate()}>
          Create address
        </Button>
      </section>

      {forwarders.isLoading ? (
        <Skeleton className="h-24" />
      ) : forwarders.isError ? (
        <div className="rounded-md border border-border bg-surface p-5">
          <p className="text-sm text-ink">Could not load aliases.</p>
          <Button className="mt-2" size="sm" variant="secondary" onClick={() => void forwarders.refetch()}>Retry</Button>
        </div>
      ) : forwarders.data?.length ? (
        <section className="overflow-hidden rounded-md border border-border bg-surface">
          <ul className="divide-y divide-border">
            {forwarders.data.map((item) => (
              <li key={item.id} className="flex flex-col gap-2 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <strong className="break-all text-ink">{item.address ?? item.source}</strong>
                    <StatusBadge label={item.kind === "alias" ? "Alias" : "Forward"} tone={item.kind === "alias" ? "info" : "neutral"} />
                  </div>
                  <p className="mt-1 break-all text-muted">→ {item.destinations?.join(", ") ?? item.destination}</p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setToRemove(item)}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <EmptyState
          icon={<ArrowRightLeft className="size-6" />}
          title="No aliases or forwarding yet."
          description="Create addresses like sales@ or support@ without paying for another mailbox."
        />
      )}

      <ConfirmDialog
        open={Boolean(toRemove)}
        onClose={() => setToRemove(null)}
        title={toRemove ? `Remove ${toRemove.address ?? toRemove.source}?` : "Remove address"}
        description="Email sent to this address will no longer be delivered or forwarded."
        confirmLabel="Remove"
        loading={remove.isPending}
        onConfirm={() => toRemove && remove.mutate(toRemove.id)}
      />
    </div>
  );
}
