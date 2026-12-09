import type { NextConfig } from "next";

/**
 * The browser always calls `/api/*` on its own origin. In production Vercel
 * proxies that path to the Aora API on the OVHcloud VPS, so session cookies
 * stay first-party and host-only on joinaoramail.com.
 *
 *   API_PROXY_TARGET=https://api.joinaoramail.com   (Vercel, Production)
 *   API_PROXY_TARGET=http://localhost:4000          (local development)
 *
 * This is a server-side setting (not NEXT_PUBLIC_) and is never sent to the browser.
 * On the VPS it is left unset: Mailcow's nginx routes /api/* to the API directly.
 */
const apiTarget = process.env.API_PROXY_TARGET?.replace(/\/+$/, "");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Self-contained server for the Docker image (deploy/vps). Vercel builds leave this unset.
  output: process.env.NEXT_OUTPUT_STANDALONE === "1" ? "standalone" : undefined,
  async rewrites() {
    return apiTarget ? [{ source: "/api/:path*", destination: `${apiTarget}/api/:path*` }] : [];
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
