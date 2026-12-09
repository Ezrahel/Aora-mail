#!/usr/bin/env bash
# Deploys the Aora website + API on this VPS.
#
#   ./deploy.sh            build, check DB schema, start, health-check
#   ./deploy.sh rollback   return to the previously deployed version
#   ./deploy.sh status     show containers and the outbound-IP / Mailcow check
#
# Never touches Mailcow containers or mail data.
set -euo pipefail
cd "$(dirname "$0")"

COMPOSE=(docker compose -f docker-compose.yml)
say()  { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

wait_healthy() {
  local deadline=$((SECONDS + 180)) svc id state
  for svc in api web; do
    while :; do
      id=$("${COMPOSE[@]}" ps -q "$svc")
      state=$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || echo missing)
      [[ $state == healthy ]] && { echo "  $svc: healthy"; break; }
      (( SECONDS > deadline )) && { "${COMPOSE[@]}" logs --tail=60 "$svc"; return 1; }
      sleep 3
    done
  done
}

diagnose() {
  say "Outbound IP and Mailcow API access"
  "${COMPOSE[@]}" exec -T api node dist/scripts/outbound-ip.js || true
}

case "${1:-deploy}" in
  status)
    "${COMPOSE[@]}" ps
    diagnose
    exit 0 ;;
  rollback)
    [[ -f .previous-tag ]] || fail "No previous version recorded."
    prev=$(cat .previous-tag)
    say "Rolling back to $prev"
    AORA_TAG=$prev "${COMPOSE[@]}" up -d
    AORA_TAG=$prev wait_healthy || fail "Rollback did not become healthy."
    echo "$prev" > .current-tag
    exit 0 ;;
  deploy) ;;
  *) fail "Unknown command: $1" ;;
esac

say "Preflight"
[[ -f .env.production ]] || fail ".env.production missing (cp .env.production.example .env.production)"
[[ $(stat -c %a .env.production) == 600 ]] || { chmod 600 .env.production; echo "  set .env.production to mode 600"; }
for var in DATABASE_URL JWT_SECRET SESSION_SECRET MAILCOW_API_KEY; do
  grep -Eq "^${var}=.+" .env.production || fail "$var is empty in .env.production"
done
docker network inspect aora-ingress >/dev/null 2>&1 || fail "Network aora-ingress missing (DEPLOYMENT.md step 2.1)"
docker network inspect aora-ingress -f '{{range $k,$v := .Containers}}{{$v.IPv4Address}} {{end}}' | grep -q '172.31.250.2/' \
  || fail "Mailcow nginx is not on aora-ingress (DEPLOYMENT.md step 2.3)"
echo "  ok"

TAG=$(git -C ../.. rev-parse --short HEAD)
[[ -n $(git -C ../.. status --porcelain) ]] && TAG="$TAG-dirty"
[[ -f .current-tag ]] && cp .current-tag .previous-tag
export AORA_TAG=$TAG

say "Building images ($TAG)"
"${COMPOSE[@]}" build

say "Checking database schema"
set +e
diff_sql=$("${COMPOSE[@]}" run --rm -T -e HOME=/tmp api sh -c \
  'node_modules/.bin/prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script --exit-code' 2>&1)
rc=$?
set -e
if [[ $rc -eq 2 ]]; then
  echo "$diff_sql"
  read -r -p "The database needs the changes above. Apply them now? [y/N] " answer
  [[ $answer =~ ^[Yy]$ ]] || fail "Schema not applied; deployment stopped (nothing was changed)."
  # Refuses destructive changes (no --accept-data-loss).
  "${COMPOSE[@]}" run --rm -T -e HOME=/tmp api node_modules/.bin/prisma db push --skip-generate
elif [[ $rc -ne 0 ]]; then
  echo "$diff_sql"; fail "Could not compare the database schema (check DATABASE_URL)."
else
  echo "  up to date"
fi

say "Starting containers"
"${COMPOSE[@]}" up -d --remove-orphans
if ! wait_healthy; then
  echo "Deployment unhealthy."
  [[ -f .previous-tag ]] && echo "Run ./deploy.sh rollback to return to $(cat .previous-tag)."
  exit 1
fi
echo "$TAG" > .current-tag

diagnose
say "Deployed $TAG"
echo "  Website: https://joinaoramail.com   API: https://joinaoramail.com/api/plans"
