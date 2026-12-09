# Deploying Aora Mail

Production layout:

| Piece | Where | Address |
|---|---|---|
| Website + dashboard (Next.js) | Vercel | `https://joinaoramail.com` |
| Aora API (Express) | OVHcloud VPS, Docker project `aora` | `https://api.joinaoramail.com` (browser reaches it through `https://joinaoramail.com/api/*`) |
| Mail server (Mailcow) | Same OVHcloud VPS, unchanged | `https://mail.joinaoramail.com`, IPv4 `15.235.63.181` |
| Database | Managed CockroachDB (existing) | `DATABASE_URL` |

```
Browser ──https──▶ Vercel (joinaoramail.com)
                     │  /api/* rewrite (cookies stay on joinaoramail.com)
                     ▼
            api.joinaoramail.com :443  ── Mailcow nginx (TLS, Let's Encrypt via Mailcow ACME)
                     │  aora-ingress 172.31.250.0/24 (only nginx + API are on it)
                     ▼
            aora api 172.31.250.10:4000 ──▶ Mailcow API (via nginx 172.31.250.2, X-API-Key)
                     │                  ──▶ CockroachDB, Bachs, public DNS (outbound internet)
```

## Why the API runs on the VPS (outbound IP)

Mailcow only accepts an API key from allow-listed IPs. Vercel Functions have
**no static outbound IP** (they egress from a shared, changing pool; a fixed
IP needs Vercel's paid Secure Compute add-on). They also cannot run the hourly
lifecycle/retry scheduler. The VPS already exists, has a provider-assigned
static IPv4 (`15.235.63.181`), and costs nothing extra.

The API reaches Mailcow over the private `aora-ingress` network, so **Mailcow
sees API calls from `172.31.250.10`**. That fixed, private address is what you
allow for the API key. The API's *public* egress IP (what third parties such as
Bachs or ipify see) is the VPS address `15.235.63.181`. Both are reported by the
diagnostic (`/api/admin/network/outbound-ip` or `scripts/outbound-ip.js`).

Nothing new is published on the host. The API is not attached to Mailcow's
internal network, so it cannot reach MariaDB, Redis or Dovecot.

## 1. DNS (at Spaceship — `launch1/2.spaceship.net`)

**Do not change** the existing mail records: `MX @ → mail.joinaoramail.com`,
`TXT @ "v=spf1 mx -all"`, `TXT dkim._domainkey …`, `TXT _dmarc …`, `A mail →
15.235.63.181`, any HELO SPF record, or the PTR/reverse DNS at OVHcloud.

Add:

| Type | Host | Value | Purpose |
|---|---|---|---|
| A | `@` | `76.76.21.21` | Website on Vercel |
| CNAME | `www` | `cname.vercel-dns.com` | Website on Vercel (set `www` to redirect to the apex in Vercel) |
| A | `api` | `15.235.63.181` | Aora API on the VPS |
| CNAME *(optional)* | `autodiscover` | `mail.joinaoramail.com` | Mail client autoconfiguration |
| CNAME *(optional)* | `autoconfig` | `mail.joinaoramail.com` | Mail client autoconfiguration |

Vercel shows the exact apex/`www` values for your project under
**Project → Settings → Domains** after you add the domain. Newer projects may be
shown `216.198.79.1` and a project-specific `*.vercel-dns-0xx.com` CNAME; if so,
use those (the values above remain valid). If you ever add CAA records, allow
`letsencrypt.org` (used by both Vercel and Mailcow).

As of 2026-12-09 the apex `joinaoramail.com` has **no A record** (it does not
resolve), so the website is not reachable until the records above are added.

## 2. One-time VPS preparation

All commands run as root on the VPS. Mailcow is assumed at
`/opt/mailcow-dockerized` (adjust if different).

```bash
# 2.1 Private network shared by Mailcow nginx and the API. Check the subnet is free first:
docker network ls; ip route | grep 172.31.250 || echo "subnet free"
docker network create --driver bridge --subnet 172.31.250.0/24 aora-ingress

# 2.2 Get the code
git clone <your repo> /opt/aora && cd /opt/aora

# 2.3 Attach ONLY nginx-mailcow to aora-ingress.
#     Merge deploy/vps/mailcow/docker-compose.override.yml into
#     /opt/mailcow-dockerized/docker-compose.override.yml (keep existing content), then:
cd /opt/mailcow-dockerized
docker compose config -q && docker compose up -d nginx-mailcow    # recreates nginx only (~seconds of webmail downtime; SMTP/IMAP unaffected)
docker inspect nginx-mailcow --format '{{json .NetworkSettings.Networks}}' | grep 172.31.250.2

# 2.4 TLS for api.joinaoramail.com via Mailcow's own ACME (after the `api` A record resolves):
#     in mailcow.conf set  ADDITIONAL_SAN=api.joinaoramail.com
#     (append with a comma if ADDITIONAL_SAN already has values), then:
docker compose up -d
docker compose logs --tail=50 acme-mailcow     # wait for "Certificate successfully obtained/renewed"

# 2.5 Mailcow API key (UI: System → Configuration → Access → Administrators → API):
#     enable a READ-WRITE key, set "Allow API access from" to exactly 172.31.250.10.
#     Never tick "skip IP check". Copy the key for step 3.

# 2.6 Transactional sender: create mailbox no-reply@joinaoramail.com in the Mailcow UI
#     with a long random password (used for verification and password-reset emails).
```

## 3. Deploy the API

```bash
cd /opt/aora/deploy/vps
cp .env.production.example .env.production && chmod 600 .env.production
#  Fill in: JWT_SECRET, SESSION_SECRET (openssl rand -base64 48), DATABASE_URL,
#  MAILCOW_API_KEY, TRANSACTIONAL_SMTP_PASSWORD, BACHS_API_KEY, BACHS_WEBHOOK_SECRET.

export AORA_API_TAG=$(git -C /opt/aora rev-parse --short HEAD)
docker compose build

# Database migration (additive: new nullable/defaulted columns and enum values only).
# Existing database:
docker compose run --rm -e HOME=/tmp api node_modules/.bin/prisma db execute --file prisma/sql/20261209_mailcow_integration.sql --schema prisma/schema.prisma
# Brand-new empty database instead:   docker compose run --rm -e HOME=/tmp api node_modules/.bin/prisma db push --skip-generate
# Optional per-plan sending limits (default is 100/hour per mailbox):
#   UPDATE "Plan" SET "sendLimitPerHour" = 200 WHERE slug = 'business';
#   UPDATE "Plan" SET "sendLimitPerHour" = 300 WHERE slug = 'pro';

docker compose up -d
docker compose ps                      # api should become "healthy"

# Route api.joinaoramail.com through Mailcow nginx:
cp /opt/aora/deploy/vps/mailcow/aora-api.conf /opt/mailcow-dockerized/data/conf/nginx/aora-api.conf
cd /opt/mailcow-dockerized
docker compose exec nginx-mailcow nginx -t && docker compose exec nginx-mailcow nginx -s reload
curl -s https://api.joinaoramail.com/health          # {"status":"ok",...}
```

### Confirm the outbound IP and Mailcow access

```bash
cd /opt/aora/deploy/vps
docker compose exec api node dist/scripts/outbound-ip.js
```

Expected:

```json
"outbound_ip": "15.235.63.181", "ip_type": "static",
"mailcow_api": { "status": "authorized", "version": "..." }
```

If `mailcow_api.status` is `ip_not_allowed`, the report's `observed_ip` is the
exact address Mailcow saw; allow that address for the key (it should be
`172.31.250.10`). Do not disable the IP check or allow `0.0.0.0/0`.

### First administrator

Register normally on the website, then:

```bash
docker compose exec api node dist/scripts/grant-admin.js you@example.com
```

Admin endpoints (all require that account's session): `GET /api/admin/network/outbound-ip`,
`/api/admin/mailcow/health`, `/api/admin/mailcow/reconcile`, `/api/admin/audit-logs`,
`/api/admin/provisioning-jobs` (+ `POST …/:id/retry`), `POST /api/admin/domains/:id/suspend|unsuspend`,
`POST /api/admin/organizations/:id/apply-plan`, `POST /api/admin/lifecycle/run`.

## 4. Vercel (website)

Project settings → Environment Variables (Production):

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SITE_URL` | `https://joinaoramail.com` |
| `API_PROXY_TARGET` | `https://api.joinaoramail.com` |
| `NEXT_PUBLIC_API_URL` | `/api` |
| `NEXT_PUBLIC_WEBMAIL_URL` | `https://mail.joinaoramail.com/SOGo` |
| `NEXT_PUBLIC_USE_MOCK_API` | `false` |

Remove the old server-side variables (`DATABASE_URL`, `JWT_SECRET`, provider
keys …) from the Vercel project: the API no longer runs there. `vercel.json`
now deploys only the `client` service; if you do not use the Services preset,
set the project's Root Directory to `client`. Add `joinaoramail.com` and
`www.joinaoramail.com` under Domains, then redeploy (`NEXT_PUBLIC_*` values are
baked in at build time).

## 5. Payments

Register the Bachs webhook at `https://api.joinaoramail.com/api/webhooks/bachs`
(events `collection.succeeded`, `collection.failed`). Paid service is activated
only by this signature-verified webhook, never by the browser redirect.

## 6. Live Mailcow integration test (optional, recommended once)

Uses a throwaway domain only; it creates and then deletes it. Temporarily allow
`172.31.250.11` for the API key, then:

```bash
cd /opt/aora
docker build --target build -t aora-api-test server/
docker run --rm --network aora-ingress --ip 172.31.250.11 \
  --add-host mail.joinaoramail.com:172.31.250.2 \
  --env-file deploy/vps/.env.production -e NODE_ENV=test \
  -e MAILCOW_INTEGRATION=1 -e MAILCOW_TEST_DOMAIN=it-$(date +%s).aora-selftest.com \
  aora-api-test npx jest tests/integration --runInBand
```

Remove `172.31.250.11` from the key's allowed IPs afterwards.

## 7. Operations

- Logs: `docker compose logs -f api` (JSON; passwords, keys and cookies are redacted).
- Health: Docker health check on `/health/live`; readiness `/health/ready`; restart policy `unless-stopped`.
- Scheduled work (inside the API process): subscription lifecycle + provisioning retries hourly, storage sync every 30 min.
- Retention: after a plan lapses, mailboxes keep receiving mail for `SUBSCRIPTION_GRACE_PERIOD_DAYS`, then sign-in is disabled (mail still accepted) for `DATA_RETENTION_DAYS`; afterwards data is **flagged** for an administrator (audit action `RETENTION_EXPIRED`). It is deleted only if `RETENTION_AUTO_DELETE=true`.

## 8. Rollback

| Change | Rollback |
|---|---|
| API release | `AORA_API_TAG=<previous sha> docker compose up -d` (images are tagged by commit) |
| Database migration | None needed: purely additive; older code ignores the new columns |
| `api.joinaoramail.com` routing | `rm /opt/mailcow-dockerized/data/conf/nginx/aora-api.conf && docker compose exec nginx-mailcow nginx -s reload` |
| nginx on `aora-ingress` | Remove the block from `docker-compose.override.yml`, `docker compose up -d nginx-mailcow` |
| Certificate SAN | Remove `api.joinaoramail.com` from `ADDITIONAL_SAN`, `docker compose up -d` |
| Website | Vercel → Deployments → Promote the previous deployment |

None of these steps touch mailboxes, mail data, or Mailcow's other containers.
