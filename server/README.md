# Aora API

TypeScript/Express backend for Aora Mail: accounts, plans and billing, and
provisioning on the Aora mail server (self-hosted Mailcow at
`mail.joinaoramail.com`). Customers never talk to Mailcow directly; the Mailcow
API key exists only in this service's environment.

## Stack
- Node.js 22, Express, TypeScript, Zod
- CockroachDB via Prisma
- Mailcow REST API (`src/providers/email/mailcow`) behind the provider-neutral `EmailProvider` interface
- Nodemailer over authenticated SMTP submission for transactional email
- Bachs payments (signature-verified webhooks)

## Local development

```bash
docker compose up -d            # local CockroachDB (+ Redis, optional)
cp .env.example .env
npm install
npx prisma db push && npm run prisma:seed
npm run dev                     # http://localhost:4000
```

Leave `MAILCOW_API_KEY` empty locally unless you have a key allowed from your
machine: domain/mailbox operations then fail with "temporarily unavailable"
instead of touching production. Unverified emails are logged in development.

## Provisioning model

1. Customer adds a domain → we issue a TXT token at `_aora-verification.<domain>`.
2. `POST /domains/:id/verify` checks ownership against public resolvers.
3. With an active plan, the domain is created on Mailcow with plan-derived limits
   (mailboxes, quotas, aliases, hourly send limit) and tags `aora`, `aora-org-<id>`.
   A Mailcow domain tagged for another organization is never adopted.
4. Mailcow's DKIM key plus MX/SPF/DMARC/autodiscover records are shown; verify
   again until MX, SPF and DKIM pass → `active`.
5. Mailboxes are created synchronously and confirmed by reading them back.
   Passwords go straight to Mailcow and are never stored or logged.

Every Mailcow write is recorded in `ProvisioningJob` (idempotency key, atomic
claim, secret-free payload, failure reason) and retried with backoff where that
is safe. Mailcow answers HTTP 200 even when a write fails; the client inspects
every message (`src/providers/email/mailcow/mailcow.client.ts`).

## Main routes (`/api` and `/api/v1`)

- Auth: `POST /auth/register|login|logout|forgot-password|reset-password|verify-email`, `GET /auth/session`
- Domains: `GET|POST /domains`, `GET|DELETE /domains/:id` (delete body `{confirm: "<domain>"}`), `POST /domains/:id/verify`, `GET /domains/:id/dns`
- Mailboxes: `GET|POST /mailboxes`, `GET|PATCH|DELETE /mailboxes/:id` (delete body `{confirm: "<email>"}`), `GET /mailboxes/:id/connection`, `POST /mailboxes/:id/suspend|unsuspend|reset-password|retry|refresh-usage`
- Aliases & forwarding: `GET|POST /forwarders`, `PATCH|DELETE /forwarders/:id`
- Billing: `GET /subscription`, `POST /subscriptions/checkout`, `POST /webhooks/bachs`
- Admin (platform admins only): see `DEPLOYMENT.md`

Writes to domains, mailboxes and forwarders require the `owner` or `admin`
organization role; `member` is read-only. State-changing requests need the
`X-CSRF-Token` header matching the `aora_csrf` cookie.

## Tests

```bash
npm test                    # unit + route tests (offline; live tests skipped)
npm run test:integration    # live Mailcow test — see DEPLOYMENT.md §6
```

## Webmail

Customers use SOGo at `https://mail.joinaoramail.com/SOGo` (linked from the
dashboard) or any IMAP/SMTP client. A built-in Aora inbox is not implemented;
the root `README.md` ("Webmail") lists what it would require.
