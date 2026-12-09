import type { Domain } from "@/types";

/** Domains that exist on the mail server and can hold mailboxes and aliases. */
export function usableDomains(domains: Domain[] | undefined): Domain[] {
  return (domains ?? []).filter(
    (d) => d.status === "active" || ((d.status === "dns_incomplete" || d.status === "dns_pending") && d.provisioned),
  );
}
