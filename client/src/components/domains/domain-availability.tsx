"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, CircleHelp, Loader2, XCircle } from "lucide-react";
import { api } from "@/lib/api/client";
import { cleanDomain } from "@/lib/scene/address";
import { cn } from "@/lib/formatting";
import type { DomainAvailabilityStatus, DomainCheckResult } from "@/types";

const DEBOUNCE_MS = 450;

/**
 * Where customers can buy an unregistered domain, with {domain} replaced by
 * the name, e.g. https://registrar.example/search?q={domain}. Unset: no link.
 */
const REGISTRAR_URL = process.env.NEXT_PUBLIC_DOMAIN_REGISTRAR_URL ?? "";

export function registrarLink(domain: string): string | null {
  return REGISTRAR_URL ? REGISTRAR_URL.replace("{domain}", encodeURIComponent(domain)) : null;
}

/**
 * Checks a typed domain against the API as the customer types: registration
 * status and whether its extension is real and open to the public.
 */
export function useDomainCheck(value: string) {
  const clean = cleanDomain(value).replace(/\.+$/, "");
  const [debounced, setDebounced] = useState(clean);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(clean), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [clean]);

  const query = useQuery({
    queryKey: ["domain-check", debounced],
    queryFn: async ({ signal }) => (await api.checkDomain(debounced, signal)).data,
    enabled: debounced.length >= 2,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  const settled = clean === debounced;
  return {
    domain: clean,
    result: settled && clean.length >= 2 ? query.data : undefined,
    checking: clean.length >= 2 && (!settled || query.isFetching),
    failed: settled && query.isError,
  };
}

const BADGE: Record<DomainAvailabilityStatus, { label: string; tone: "good" | "info" | "warn" | "bad" | "muted" }> = {
  available: { label: "Available", tone: "good" },
  registered: { label: "Registered", tone: "info" },
  connected: { label: "Already on Aora", tone: "warn" },
  invalid: { label: "Incomplete", tone: "muted" },
  invalid_extension: { label: "Extension not available", tone: "bad" },
  restricted_extension: { label: "Extension not available", tone: "bad" },
  reserved: { label: "Not available", tone: "bad" },
  unknown: { label: "Couldn't confirm", tone: "muted" },
};

const TONE = {
  good: "text-accent",
  info: "text-ink",
  warn: "text-warning",
  bad: "text-danger",
  muted: "text-muted",
} as const;

function StatusIcon({ tone }: { tone: keyof typeof TONE }) {
  const cls = cn("mt-0.5 size-4 shrink-0", TONE[tone]);
  if (tone === "good" || tone === "info") return <CheckCircle2 className={cls} />;
  if (tone === "bad") return <XCircle className={cls} />;
  if (tone === "warn") return <AlertTriangle className={cls} />;
  return <CircleHelp className={cls} />;
}

const DOT = { available: "bg-accent", registered: "bg-warning", unknown: "bg-muted-2" } as const;

/** Live status line plus clickable alternatives, shown under a domain input. */
export function DomainAvailability({
  check,
  onPick,
  compact = false,
  className,
}: {
  check: ReturnType<typeof useDomainCheck>;
  onPick?: (domain: string) => void;
  compact?: boolean;
  className?: string;
}) {
  const { result, checking, failed, domain } = check;
  if (!domain || domain.length < 2) return null;

  return (
    <div className={cn("space-y-2", className)} aria-live="polite">
      {checking && !result ? (
        <p className="flex items-center gap-2 text-xs text-muted">
          <Loader2 className="size-3.5 animate-spin" /> Checking {domain}…
        </p>
      ) : failed ? (
        <p className="text-xs text-muted">We couldn&apos;t check this domain right now.</p>
      ) : result ? (
        <ResultLine result={result} checking={checking} compact={compact} />
      ) : null}

      {result && !compact && !result.canConnect && result.status !== "invalid" ? (
        <p className="rounded-md border border-border bg-surface-2 px-3 py-2 text-xs leading-5 text-muted">
          {result.status === "available" ? (
            <>
              You can only connect a domain that is already registered.{" "}
              {registrarLink(result.registrableDomain) ? (
                <a
                  href={registrarLink(result.registrableDomain)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-accent underline underline-offset-2"
                >
                  Register {result.registrableDomain}
                </a>
              ) : (
                <>Register {result.registrableDomain} with a domain registrar</>
              )}
              , then come back and add it. If you just registered it, it can take a few minutes to show up.
            </>
          ) : (
            <>Choose a different domain to continue{result.suggestions.length ? " — try one of the suggestions below" : ""}.</>
          )}
        </p>
      ) : null}

      {result && result.suggestions.length > 0 ? (
        <div>
          <p className="mb-1.5 text-[11px] uppercase tracking-wide text-muted-2">
            {result.status === "registered" ? "Not yours? Try" : "Try instead"}
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {result.suggestions.map((s) => (
              <li key={s.domain}>
                <button
                  type="button"
                  disabled={!onPick}
                  onClick={() => onPick?.(s.domain)}
                  title={s.status === "available" ? "Available to register" : s.status === "registered" ? "Already registered" : "Couldn't confirm"}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-border px-2 py-1 font-mono text-[12px] text-ink transition enabled:hover:border-border-strong disabled:cursor-default"
                >
                  <span className={cn("size-1.5 rounded-full", DOT[s.status])} aria-hidden />
                  {s.domain}
                  <span className="sr-only">({s.status})</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function ResultLine({ result, checking, compact }: { result: DomainCheckResult; checking: boolean; compact: boolean }) {
  const badge = BADGE[result.status];
  return (
    <div className={cn("flex items-start gap-2 text-xs", checking && "opacity-60")}>
      <StatusIcon tone={badge.tone} />
      <p className="leading-5 text-muted">
        <span className={cn("font-medium", TONE[badge.tone])}>{badge.label}</span>
        {compact ? null : <> · {result.message}</>}
      </p>
    </div>
  );
}

/** Why a form should not submit this domain yet, or null when it can. */
export function domainBlockReason(check: ReturnType<typeof useDomainCheck>): string | null {
  const r = check.result;
  if (!r || r.canConnect) return null;
  if (r.status === "invalid") return null; // the form's own validation explains this
  return r.message;
}
