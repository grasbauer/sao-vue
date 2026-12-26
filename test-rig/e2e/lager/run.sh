#!/usr/bin/env bash
set -euo pipefail

rig_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd -- "$rig_dir/../../.."
work_dir="$PWD/.artifacts/e2e-lager"
venv="$work_dir/venv"
port="${LAGER_TRYTON_PORT:-18080}"
export LAGER_TRYTON_PORT="$port"

unset TRYTOND_CONFIG
export TRYTOND_DATABASE__URI=sqlite://
export TRYTOND_DATABASE__PATH="$work_dir/db"
export TRYTOND_ATTACHMENT__FILESTORE=False
export TRYTOND_WEB__LISTEN="127.0.0.1:$port"
export TZ=UTC
mkdir -p -- "$TRYTOND_DATABASE__PATH"
exec 9>"$work_dir/run.lock"
flock -n 9 || { printf 'Another Lager fixture run is active.\n' >&2; exit 1; }

if [[ ! -x "$venv/bin/trytond" ]]; then
    python3.12 -m venv "$venv"
    "$venv/bin/python" -m pip install 'trytond-stock>=8.2,<8.3'
fi

if [[ ! -f "$work_dir/seed.sqlite" || "${1:-}" == seed ]]; then
    (
        seed_dir=$(mktemp -d "$work_dir/seed.XXXXXXXX") || exit
        trap 'rm -rf -- "$seed_dir"' EXIT
        export TRYTOND_DATABASE__PATH="$seed_dir"
        touch "$seed_dir/lager.sqlite" &&
        printf '\n' | TRYTONPASSFILE=<(printf '%s\n' sao-fixture-only) \
            "$venv/bin/trytond-admin" -d lager -u stock --all --activate-dependencies &&
        "$venv/bin/python" "$rig_dir/seed.py" lager &&
        mv -- "$seed_dir/lager.sqlite" "$work_dir/seed.sqlite"
    ) > "$work_dir/seed.log" 2>&1 || { tail -n 40 "$work_dir/seed.log" >&2; exit 1; }
    printf 'Created Lager seed: %s\n' "$work_dir/seed.sqlite"
fi
if [[ "${1:-}" == seed ]]; then exit 0; fi

"$venv/bin/python" - "$port" <<'PY'
import socket
import sys

with socket.socket() as listener:
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        listener.bind(("127.0.0.1", int(sys.argv[1])))
    except OSError:
        sys.exit(f"Tryton port {sys.argv[1]} is unavailable; set LAGER_TRYTON_PORT to a free port.")
PY
database="$TRYTOND_DATABASE__PATH/lager.sqlite"
rm -f -- "$database-wal" "$database-shm" "$database-journal"
cp -- "$work_dir/seed.sqlite" "$database"
"$venv/bin/trytond" -d lager > "$work_dir/trytond.log" 2>&1 &
tryton_pid=$!
cleanup() {
    kill "$tryton_pid" 2>/dev/null || true
    wait "$tryton_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

version=
for ((attempt = 0; attempt < 100; attempt++)); do
    if ! kill -0 "$tryton_pid" 2>/dev/null; then break; fi
    version=$(curl -fsS --max-time 1 -H 'Content-Type: application/json' \
        --data '{"id":1,"method":"common.server.version","params":[]}' \
        "http://127.0.0.1:$port/rpc/" 2>/dev/null) || true
    if [[ -n "$version" ]]; then break; fi
    sleep .2
done
if ! "$venv/bin/python" -c 'import json,sys; sys.exit(not sys.argv[1] or json.loads(sys.argv[1]).get("result") != "8.2")' "$version"; then
    printf 'Expected Tryton 8.2 on port %s; got %s\n' "$port" "${version:-no response}" >&2
    tail -n 30 "$work_dir/trytond.log" >&2
    exit 1
fi
printf 'Lager Tryton ready at http://127.0.0.1:%s (%s)\n' "$port" "$version"
npm exec -- playwright test --config playwright.e2e.lager.config.ts "$@"
