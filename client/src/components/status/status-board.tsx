"use client";

import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { WhatsAppIcon } from "@/components/brand/whatsapp-icon";
import { API_BASE_URL, SITE } from "@/lib/constants/site";
import { cn } from "@/lib/formatting";

type State = "operational" | "degraded" | "outage";
interface ServiceStatus {
  status: State;
  checkedAt: string;
  components: Array<{ id: string; name: string; description: string; status: State }>;
}

const OVERALL: Record<State, { title: string; body: string; tone: string; dot: string }> = {
  operational: { title: "All systems operational", body: "Mail is flowing and every service is responding normally.", tone: "border-accent/40", dot: "bg-accent" },
  degraded: { title: "Some services are affected", body: "We are aware of the problem below and working on it. Mail that cannot be delivered is queued and retried automatically by sending servers.", tone: "border-warning/50", dot: "bg-warning" },
  outage: { title: "Major outage", body: "Our services are not responding. We are working to restore them as quickly as possible.", tone: "border-danger/50", dot: "bg-danger" },
};

const LABEL: Record<State, string> = { operational: "Operational", degraded: "Degraded", outage: "Down" };
const TEXT: Record<State, string> = { operational: "text-accent", degraded: "text-warning", outage: "text-danger" };

async function fetchStatus(): Promise<ServiceStatus> {
  const response = await fetch(`${API_BASE_URL}/status`, { cache: "no-store" });
  if (!response.ok) throw new Error(`Status ${response.status}`);
  return response.json();
}

export function StatusBoard() {
  const query = useQuery({ queryKey: ["public-status"], queryFn: fetchStatus, refetchInterval: 60_000, retry: 1 });
  // If the status API itself cannot be reached, the platform is down from the visitor's point of view.
  const unreachable = query.isError;
  const state: State | null = unreachable ? "outage" : query.data?.status ?? null;
  const overall = state ? OVERALL[state] : null;

  return (
    <div className="rise mt-10" style={{ "--i": 2 } as React.CSSProperties}>
      <div className={cn("panel rounded-lg border p-6 sm:p-8", overall?.tone)} aria-live="polite">
        {overall ? (
          <>
            <p className="flex items-center gap-3 text-[22px] font-medium tracking-[-0.02em] text-ink">
              <span className={cn("size-2.5 rounded-full", overall.dot, state === "operational" && "animate-pulse")} />
              {unreachable ? "We can't reach our servers" : overall.title}
            </p>
            <p className="mt-3 max-w-[40rem] text-[15px] leading-6 text-muted">{unreachable ? "The status check itself did not respond, which usually means the platform is unavailable or your connection is offline." : overall.body}</p>
          </>
        ) : (
          <p className="text-muted">Checking services…</p>
        )}
      </div>

      {query.data && !unreachable && (
        <ul className="panel mt-6 divide-y divide-border rounded-lg">
          {query.data.components.map((component) => (
            <li key={component.id} className="flex items-start justify-between gap-6 p-5">
              <div>
                <p className="font-medium text-ink">{component.name}</p>
                <p className="mt-1 text-[14px] leading-5 text-muted">{component.description}</p>
              </div>
              <span className={cn("flex shrink-0 items-center gap-2 font-mono text-[12px] uppercase tracking-[0.1em]", TEXT[component.status])}>
                <span className={cn("size-1.5 rounded-full", OVERALL[component.status].dot)} />{LABEL[component.status]}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6 flex flex-col gap-4 text-[13px] text-muted sm:flex-row sm:items-center sm:justify-between">
        <p suppressHydrationWarning>
          {query.data && !unreachable ? `Last checked ${new Date(query.data.checkedAt).toLocaleTimeString()}. Refreshes every minute.` : "Refreshes every minute."}
        </p>
        <button type="button" onClick={() => query.refetch()} disabled={query.isFetching} className="inline-flex items-center gap-2 text-ink transition hover:text-accent disabled:opacity-50">
          <RefreshCw className={cn("size-3.5", query.isFetching && "animate-spin")} /> Check now
        </button>
      </div>

      <p className="mt-12 border-t border-border pt-8 text-[15px] leading-6 text-muted">
        Still having trouble? Message us on{" "}
        <a href={SITE.whatsapp.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-ink hover:text-accent"><WhatsAppIcon className="size-4" /> WhatsApp</a>{" "}
        or email <a href={`mailto:${SITE.supportEmail}`} className="text-ink hover:text-accent">{SITE.supportEmail}</a>.
      </p>
    </div>
  );
}
