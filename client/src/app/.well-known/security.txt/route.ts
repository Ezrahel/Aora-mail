import { SITE } from "@/lib/constants/site";

export const dynamic = "force-static";

/**
 * RFC 9116 security contact. Built at deploy time, so Expires stays a year
 * ahead as long as the site is redeployed at least once a year.
 */
export function GET() {
  const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
  expires.setUTCHours(0, 0, 0, 0);
  const body = [
    `Contact: mailto:${SITE.securityEmail}`,
    `Contact: ${SITE.url}/contact`,
    `Expires: ${expires.toISOString()}`,
    "Preferred-Languages: en",
    `Canonical: ${SITE.url}/.well-known/security.txt`,
    `Policy: ${SITE.url}/security`,
    "",
  ].join("\n");
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" } });
}
