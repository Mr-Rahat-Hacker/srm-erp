#!/usr/bin/env bash
# Run after Maven verify, with the local development Postgres container running.
set -euo pipefail
cd "$(dirname "$0")/.."
export PG_CONTAINER=${PG_CONTAINER:-srm-db}
export SMOKE_DB="srm_smoke_$(date +%s)_$$"
jar=backend/target/srm-erp-api-0.1.0-SNAPSHOT.jar
test -f "$jar"
log=$(mktemp)
docker exec "$PG_CONTAINER" createdb -U srm_user "$SMOKE_DB"
cleanup() {
    if [[ -n ${pid:-} ]]; then
        kill "$pid" 2>/dev/null || true
        wait "$pid" || true
    fi
    docker exec "$PG_CONTAINER" dropdb -U srm_user "$SMOKE_DB"
    unlink "$log"
}
trap cleanup EXIT
DB_URL="jdbc:postgresql://127.0.0.1:5432/$SMOKE_DB" SRM_EMAIL_ENABLED=false SAP_PIR_ENABLED=false \
    java -XX:TieredStopAtLevel=1 -jar "$jar" --server.address=127.0.0.1 --server.port=8091 >"$log" 2>&1 &
pid=$!
for attempt in {1..90}; do
    kill -0 "$pid" || exit 1
    if grep -q 'Started SrmErpApplication' "$log" && curl -fsS http://127.0.0.1:8091/api/v1/health | grep -q '"UP"'; then
        python3 scripts/procurement_smoke.py
        exit 0
    fi
    sleep 1
done
echo 'Smoke API did not start within 90 seconds' >&2
exit 1
