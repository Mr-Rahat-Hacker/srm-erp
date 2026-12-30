#!/usr/bin/env bash
# Start an isolated, persistent local training database and API.
set -euo pipefail
cd "$(dirname "$0")/.."
export PG_CONTAINER=${PG_CONTAINER:-srm-erp-postgres-1}
host=${DEMO_DB_HOST:-postgres}
jar=backend/target/srm-erp-api-0.1.0-SNAPSHOT.jar
if [[ ! -f $jar ]]; then
    mvn -f backend/pom.xml -DskipTests package
fi
if (echo >/dev/tcp/127.0.0.1/8080) 2>/dev/null; then
    echo "Stop the current backend on port 8080 with Ctrl+C first." >&2
    exit 1
fi
pg() {
    docker exec "$PG_CONTAINER" psql -XqAt -v ON_ERROR_STOP=1 -U srm_user -d "$1" -c "$2"
}
existing=$(pg postgres "SELECT 1 FROM pg_database WHERE datname='srm_demo'")
if [[ $existing == 1 ]]; then
    if [[ $(pg srm_demo "SELECT to_regclass('public.srm_demo_ready')") != srm_demo_ready ]]; then
        echo 'Unrecognized or incomplete srm_demo database. No changes made.' >&2
        exit 1
    fi
else
    export LC_ALL=C
    read -rsp 'Choose a demo-only password (12-72 ASCII characters): ' password
    echo
    read -rsp 'Repeat password: ' confirm
    echo
    if [[ $password != "$confirm" || ! $password =~ ^[[:print:]]{12,72}$ ]]; then
        echo 'Passwords must match and be 12-72 ASCII characters.' >&2
        exit 1
    fi
    unset confirm
    pg postgres 'CREATE DATABASE srm_demo'
fi
log=$(mktemp)
cleanup() {
    if [[ -n ${pid:-} ]]; then
        kill "$pid" 2>/dev/null || true
        wait "$pid" || true
    fi
    unlink "$log"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
java -jar "$jar" --server.port=8080 --server.address=127.0.0.1 \
    --spring.datasource.url="jdbc:postgresql://$host:5432/srm_demo" \
    --srm.storage.documents-dir="$HOME/.srm-demo-documents" \
    --srm.notifications.email.enabled=false --srm.sap.pir.enabled=false >"$log" 2>&1 &
pid=$!
for i in {1..120}; do
    if ! kill -0 "$pid" 2>/dev/null; then
        grep -E 'ERROR|Caused by:' "$log" | tail -5 >&2
        exit 1
    fi
    if grep -q 'Started SrmErpApplication' "$log" && curl -fsS http://127.0.0.1:8080/api/v1/health | grep -q '"UP"'; then
        if [[ $existing != 1 ]]; then
            printf '%s' "$password" | node scripts/demo.mjs
            unset password
            pg srm_demo 'CREATE TABLE public.srm_demo_ready (created_at timestamptz DEFAULT now())'
        fi
        echo 'Demo ready. Open port 4200. Leave this terminal running. Ctrl+C stops the API.'
        wait "$pid"
        exit 0
    fi
    sleep 1
done
echo 'Demo API startup timed out.' >&2
exit 1
