# Vercel (optional alternative)

The default deployment now runs the website on the OVHcloud VPS too (see
`DEPLOYMENT.md`). Use this only if you prefer hosting the website on Vercel; in
that case point `@`/`www` at Vercel instead of the VPS and set
`TRUST_PROXY_HOPS=2` for the API.


Vercel hosts the Next.js site and dashboard at `https://joinaoramail.com`.
The API **no longer runs on Vercel**: Vercel Functions have no static outbound
IP (required by Mailcow's API allow-list) and cannot run the always-on
scheduler. The API runs on the OVHcloud VPS; see `DEPLOYMENT.md`.

The browser keeps calling `/api/*` on `joinaoramail.com`. `client/next.config.ts`
rewrites those requests to `API_PROXY_TARGET` (`https://api.joinaoramail.com`),
so session cookies remain first-party and host-only.

Production environment variables: `NEXT_PUBLIC_SITE_URL=https://joinaoramail.com`,
`API_PROXY_TARGET=https://api.joinaoramail.com`, `NEXT_PUBLIC_API_URL=/api`,
`NEXT_PUBLIC_WEBMAIL_URL=https://mail.joinaoramail.com/SOGo`,
`NEXT_PUBLIC_USE_MOCK_API=false`. Remove any server secrets left over from the
old Express service. Redeploy after changing `NEXT_PUBLIC_*` values.

For local development run the API (`cd server && npm run dev`, port 4000) and
the site (`cd client && npm run dev`) with `API_PROXY_TARGET=http://localhost:4000`
in `client/.env.local`.
