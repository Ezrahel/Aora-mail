"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Globe2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { DomainStatusBadge } from "@/components/ui/status-badge";
import { DnsSetupPanel } from "@/components/dns/dns-setup-panel";
import { DomainAvailability, domainBlockReason, useDomainCheck } from "@/components/domains/domain-availability";
import { api } from "@/lib/api/client";
import { ApiClientError } from "@/lib/api/errors";
import { formatDate } from "@/lib/formatting";
import {
  domainSchema,
  type DomainFormValues,
} from "@/lib/validation/schemas";
import type { Domain } from "@/types";

const NEXT_STEP_HINT: Record<string, string> = {
  verify_ownership: "Ownership not verified yet",
  choose_plan: "Choose a plan to activate email",
  provisioning: "Setting up on the mail server",
  configure_dns: "Email DNS records needed",
  error: "Setup needs attention",
  suspended: "Suspended",
};

export default function DomainsPage() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [addOpen, setAddOpen] = useState(false);
  const [selected, setSelected] = useState<Domain | null>(null);
  const [toRemove, setToRemove] = useState<Domain | null>(null);

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["domains"],
    queryFn: async () => (await api.listDomains()).data,
  });

  const createMutation = useMutation({
    mutationFn: (values: DomainFormValues) => api.createDomain(values),
    onSuccess: async (res) => {
      toast.success(res.message ?? "Domain added. Verify ownership next.");
      setAddOpen(false);
      setSelected(res.data);
      await queryClient.invalidateQueries({ queryKey: ["domains"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.code === "DOMAIN_LIMIT_EXCEEDED") {
        // The message says whether to upgrade or buy extra domains; both happen on the Subscription page.
        toast.error(err.message, {
          duration: 10_000,
          action: { label: "View options", onClick: () => router.push("/dashboard/subscription") },
        });
        return;
      }
      toast.error(
        err instanceof ApiClientError
          ? err.message
          : "Could not add domain. Please try again.",
      );
    },
  });

  const removeMutation = useMutation({
    mutationFn: ({ id, confirm }: { id: string; confirm: string }) => api.removeDomain(id, confirm),
    onSuccess: async (res) => {
      toast.success(res.message ?? "Domain removed");
      setSelected(null);
      setToRemove(null);
      await queryClient.invalidateQueries({ queryKey: ["domains"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiClientError ? err.message : "Could not remove domain.",
      );
    },
  });

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<DomainFormValues>({
    resolver: zodResolver(domainSchema),
  });
  const check = useDomainCheck(addOpen ? watch("name") ?? "" : "");
  const blocked = domainBlockReason(check);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Domains</h1>
          <p className="mt-1 text-sm text-muted">
            Connect a domain and finish DNS so email can be delivered.
          </p>
        </div>
        <Button
          variant="accent"
          onClick={() => {
            reset();
            setAddOpen(true);
          }}
        >
          Add domain
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : isError ? (
        <div className="rounded-md border border-border bg-surface p-6">
          <p className="font-medium text-ink">Could not load domains.</p>
          <Button className="mt-3" variant="secondary" loading={isFetching} onClick={() => void refetch()}>
            Retry
          </Button>
        </div>
      ) : !data?.length ? (
        <EmptyState
          icon={<Globe2 className="size-6" />}
          title="You haven't connected a domain yet."
          description="Add your company domain to start creating business email addresses."
          actionLabel="Add your domain"
          onAction={() => setAddOpen(true)}
        />
      ) : (
        <div className="overflow-hidden rounded-md border border-border bg-surface">
          <ul className="divide-y divide-border">
            {data.map((domain) => (
              <li
                key={domain.id}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="font-medium text-ink">{domain.name}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    Added {formatDate(domain.createdAt)}
                    {NEXT_STEP_HINT[domain.nextStep ?? ""] ? ` · ${NEXT_STEP_HINT[domain.nextStep ?? ""]}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <DomainStatusBadge status={domain.status} />
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setSelected(domain)}
                  >
                    {domain.nextStep === "verify_ownership" ? "Verify ownership" : "DNS setup"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setToRemove(domain)}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add domain"
        description="Enter the domain you want to use for business email."
      >
        <form
          className="space-y-4"
          onSubmit={handleSubmit((values) => {
            if (blocked) { toast.error(blocked); return; }
            createMutation.mutate(values);
          })}
          noValidate
        >
          <Input
            label="Domain name"
            placeholder="yourcompany.ng"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            error={errors.name?.message}
            {...register("name")}
          />
          <DomainAvailability check={check} onPick={(d) => setValue("name", d, { shouldValidate: true })} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" loading={createMutation.isPending} disabled={Boolean(blocked)}>
              Add domain
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={Boolean(toRemove)}
        onClose={() => setToRemove(null)}
        title={toRemove ? `Remove ${toRemove.name}?` : "Remove domain"}
        description="The domain is removed from the mail server along with its aliases and forwarding. Delete its mailboxes first."
        confirmText={toRemove?.name}
        confirmLabel="Remove domain"
        loading={removeMutation.isPending}
        onConfirm={(typed) => toRemove && removeMutation.mutate({ id: toRemove.id, confirm: typed })}
      />

      <Dialog
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `Connect ${selected.name}` : "DNS setup"}
        description="Your domain needs a few DNS records so your email can work correctly."
        className="max-w-2xl"
      >
        {selected ? (
          <DnsSetupPanel
            domain={selected}
            onVerified={(domain) => {
              setSelected(domain);
              void queryClient.invalidateQueries({ queryKey: ["domains"] });
              void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
            }}
          />
        ) : null}
      </Dialog>
    </div>
  );
}
