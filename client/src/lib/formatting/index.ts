const NGN_FORMATTER = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const USD_FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Format amounts in Nigerian Naira, e.g. ₦15,000 */
export function formatNaira(amount: number): string {
  return NGN_FORMATTER.format(amount);
}

/** Format US dollars, e.g. $5.99 */
export function formatUsd(amount: number): string {
  return USD_FORMATTER.format(amount);
}

/** Format an amount in its own currency; USD is the default billing currency. */
export function formatMoney(amount: number, currency: string = "USD"): string {
  if (currency === "USD") return formatUsd(amount);
  if (currency === "NGN") return formatNaira(amount);
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"] as const;
  const i = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  const value = bytes / 1024 ** i;
  return `${value.toFixed(value >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function gbToBytes(gb: number): number {
  return gb * 1024 * 1024 * 1024;
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-NG", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(new Date(iso));
}

export function formatDateLong(iso: string): string {
  return new Intl.DateTimeFormat("en-NG", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date(iso));
}

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}
