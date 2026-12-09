# Deploying Aora Mail on the OVHcloud VPS

Everything runs on the VPS that already hosts Mailcow (`15.235.63.181`):

| Piece | Container | Public address |
|---|---|---|
| Website + dashboard (Next.js) | `aora-web-1` (172.31.250.20) | `https://joinaoramail.com` |
| Aora API (Express) | `aora-api-1` (172.31.250.10) | `https://joinaoramail.com/api/*` and `https://api.joinaoramail.com` |
| Mail server | Mailcow (unchanged) | `https://mail.joinaoramail.com` |
| Database | Managed CockroachDB (existing) | `DATABASE_URL` |

```
Browser ──https──▶ Mailcow nginx :443 (TLS from Mailcow's Let's Encrypt)
                     ├─ joinaoramail.com /api/*  ─┐
                     ├─ api.joinaoramail.com      ├─▶ aora api :4000 ──▶ Mailcow API (via nginx), CockroachDB, Bachs, DNS
                     ├─ joinaoramail.com /*       ───▶ aora web :3000
                     └─ mail.joinaoramail.com     ───▶ Mailcow / SOGo (as today)
        aora-ingress 172.31.250.0/24: only nginx-mailcow, aora api and aora web are on it
```

- **No new public ports.** Mailcow's nginx already owns 80/443; the Aora sites are added through its supported custom-site directory.
- **Isolation.** The Aora containers are not on Mailcow's internal network, so they cannot reach MariaDB, Redis or Dovecot. Both run read-only, as non-root, without Linux capabilities, with memory limits.
- **Outbound IP.** The API's public egress is the VPS's static IPv4 `15.235.63.181`. It calls the Mailcow API over `aora-ingress`, so **Mailcow sees `172.31.250.10`**: that is the only address to allow for the API key.
- **Memory.** Expect ~50–150 MB for the website and ~150–300 MB for the API (each capped at 512 MB). Check headroom first: `free -h`.

## 1. DNS (at Spaceship)

**Keep unchanged:** `MX @`, `TXT @ "v=spf1 mx -all"`, `TXT dkim._domainkey`, `TXT _dmarc`, `A mail`, HELO SPF, and reverse DNS at OVHcloud.

Add (or change, if they point at Vercel):

| Type | Host | Value |
|---|---|---|
| A | `@` | `15.235.63.181` |
| A | `www` | `15.235.63.181` |
| A | `api` | `15.235.63.181` |
| CNAME *(optional)* | `autodiscover` | `mail.joinaoramail.com` |
| CNAME *(optional)* | `autoconfig` | `mail.joinaoramail.com` |

Wait until `dig +short joinaoramail.com www.joinaoramail.com api.joinaoramail.com`
all return `15.235.63.181` before step 2.4 (the certificate needs them).

## 2. One-time preparation (as root on the VPS)

Mailcow is assumed at `/opt/mailcow-dockerized`; adjust paths if different.

```bash
# 2.1 Private network for nginx-mailcow + Aora (check the subnet is unused first)
ip route | grep 172.31.250 || echo "subnet free"
docker network create --driver bridge --subnet 172.31.250.0/24 aora-ingress

# 2.2 Code
git clone <your repo> /opt/aora

# 2.3 Attach ONLY nginx-mailcow to aora-ingress: merge
#     /opt/aora/deploy/vps/mailcow/docker-compose.override.yml into
#     /opt/mailcow-dockerized/docker-compose.override.yml (keep existing content), then:
cd /opt/mailcow-dockerized
docker compose config -q && docker compose up -d nginx-mailcow   # recreates nginx only; SMTP/IMAP unaffected

# 2.4 Certificate: in mailcow.conf set (append with commas if it already has values)
#       ADDITIONAL_SAN=joinaoramail.com,www.joinaoramail.com,api.joinaoramail.com
docker compose up -d
docker compose logs --tail=50 acme-mailcow    # wait for the certificate to be obtained
```

2.5 In the Mailcow UI (**System → Configuration → Access → Administrators → API**),
enable a **read-write** API key and set its allowed IPs to exactly `172.31.250.10`.
Never tick "skip IP check".

2.6 In the Mailcow UI, create the mailbox `no-reply@joinaoramail.com` with a long
random password (it sends verification and password-reset emails).

## 3. Configure and deploy

```bash
cd /opt/aora/deploy/vps
cp .env.production.example .env.production && chmod 600 .env.production
nano .env.production     # set JWT_SECRET, SESSION_SECRET (openssl rand -base64 48), DATABASE_URL,
                         # MAILCOW_API_KEY, TRANSACTIONAL_SMTP_PASSWORD, BACHS_API_KEY, BACHS_WEBHOOK_SECRET
./deploy.sh
```

`deploy.sh` checks the prerequisites above, builds both images (tagged with the
git commit), compares the database with the schema and **asks before applying**
any change (destructive changes are refused), starts the containers, waits for
both health checks, and prints the outbound-IP / Mailcow access report.

Expected report:

```json
"outbound_ip": "15.235.63.181", "ip_type": "static",
"mailcow_api": { "status": "authorized", ... }
```

If it says `ip_not_allowed`, the `observed_ip` in the report is the exact
address Mailcow saw — allow that one (it should be `172.31.250.10`).

Then route the domains through Mailcow's nginx:

```bash
cp /opt/aora/deploy/vps/mailcow/aora.conf /opt/mailcow-dockerized/data/conf/nginx/aora.conf
cd /opt/mailcow-dockerized
docker compose exec nginx-mailcow nginx -t && docker compose exec nginx-mailcow nginx -s reload

curl -sI https://joinaoramail.com | head -1          # HTTP/2 200
curl -s  https://joinaoramail.com/api/plans | head -c 120
curl -sI http://joinaoramail.com | grep -i location   # Mailcow redirects HTTP to HTTPS
curl -sI https://mail.joinaoramail.com/SOGo/ | head -1  # webmail still fine
```

### After the first deploy

- **Admin account:** register on the website, then
  `cd /opt/aora/deploy/vps && docker compose exec api node dist/scripts/grant-admin.js you@example.com`
- **Plans:** if the database has no plans yet, seed them once from a development
  checkout pointed at the production `DATABASE_URL` (`cd server && NODE_ENV=production npm run prisma:seed`;
  demo data is skipped in production). Optional per-plan sending limits:
  `UPDATE "Plan" SET "sendLimitPerHour" = 200 WHERE slug = 'business';` (default 100/hour per mailbox).
- **Payments:** register the Bachs webhook as `https://api.joinaoramail.com/api/webhooks/bachs`
  (events `collection.succeeded`, `collection.failed`). Paid service is activated only by this
  signature-verified webhook.
- **Vercel:** if a Vercel project still serves `joinaoramail.com`, remove the domain from it.

## 4. Updating

```bash
cd /opt/aora && git pull && deploy/vps/deploy.sh
```

## 5. Rollback

| What | How |
|---|---|
| Website + API release | `deploy/vps/deploy.sh rollback` (previous commit's images) |
| Database | Nothing to undo: schema changes are additive and old code ignores new columns |
| Public routing | `rm /opt/mailcow-dockerized/data/conf/nginx/aora.conf && docker compose exec nginx-mailcow nginx -s reload` |
| nginx on `aora-ingress` | Remove the block from Mailcow's `docker-compose.override.yml`, then `docker compose up -d nginx-mailcow` |
| Certificate names | Remove them from `ADDITIONAL_SAN`, then `docker compose up -d` |

None of these steps touch mailboxes, mail data, or Mailcow's other containers.

## 6. Operations

- Status and IP check: `deploy/vps/deploy.sh status`
- Logs: `cd /opt/aora/deploy/vps && docker compose logs -f api web` (passwords, keys and cookies are redacted)
- Health: Docker health checks with `restart: unless-stopped` (`docker compose ps`); database readiness: `curl -s https://api.joinaoramail.com/health/ready`.
- Background work inside the API: subscription lifecycle and provisioning retries hourly, storage sync every 30 minutes.
- Retention: after a plan lapses, mail keeps flowing for `SUBSCRIPTION_GRACE_PERIOD_DAYS`; then sign-in is disabled (mail still accepted) for `DATA_RETENTION_DAYS`; then data is **flagged** for an administrator. It is deleted only if `RETENTION_AUTO_DELETE=true`.
- Backups: Mailcow's own backup script covers mail; the database is backed up by the managed CockroachDB service. The Aora containers hold no state.

## 7. Live Mailcow integration test (optional, recommended once)

Creates and deletes only a throwaway domain. Temporarily allow `172.31.250.11` for the API key, then:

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
