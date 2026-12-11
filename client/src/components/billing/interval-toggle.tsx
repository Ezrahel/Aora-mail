"use client";

import { BILLING_INTERVALS, INTERVAL_NAME } from "@/lib/constants/plans";
import { cn } from "@/lib/formatting";
import type { BillingInterval } from "@/types";

/** Monthly / 6 months / Yearly switch shared by the pricing page, onboarding and subscription settings. */
export function IntervalToggle({
  value,
  onChange,
  savings,
  className,
}: {
  value: BillingInterval;
  onChange: (value: BillingInterval) => void;
  /** Best saving across plans per interval, shown as a badge. */
  savings?: Partial<Record<BillingInterval, number>>;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label="Billing period" className={cn("inline-flex flex-wrap rounded-md border border-border bg-surface p-1", className)}>
      {BILLING_INTERVALS.map((id) => {
        const active = id === value;
        const saving = savings?.[id];
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(id)}
            className={cn(
              "inline-flex h-8 items-center gap-2 rounded-[5px] px-3.5 text-[13px] font-medium transition-colors",
              active ? "bg-ink text-[#0a0c0b]" : "text-muted hover:text-ink",
            )}
          >
            {INTERVAL_NAME[id]}
            {saving ? (
              <span className={cn("rounded-sm px-1.5 py-0.5 font-mono text-[10px]", active ? "bg-accent/90 text-accent-ink" : "bg-accent/15 text-accent")}>
                Save {saving}%
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** USD is the default; NGN appears only when the server offers it. */
export function CurrencyToggle({
  value,
  onChange,
  currencies,
}: {
  value: "USD" | "NGN";
  onChange: (value: "USD" | "NGN") => void;
  currencies: Array<"USD" | "NGN">;
}) {
  if (currencies.length < 2) return null;
  return (
    <div role="radiogroup" aria-label="Payment currency" className="inline-flex rounded-md border border-border bg-surface p-1">
      {currencies.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={c === value}
          onClick={() => onChange(c)}
          className={cn("h-8 rounded-[5px] px-3 font-mono text-[12px] transition-colors", c === value ? "bg-ink text-[#0a0c0b]" : "text-muted hover:text-ink")}
        >
          {c}
        </button>
      ))}
    </div>
  );
}
