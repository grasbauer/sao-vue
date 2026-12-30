#!/usr/bin/env bash
set -euo pipefail

fixture_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
rig_dir=$(dirname -- "$fixture_dir")
work_dir="$rig_dir/../.artifacts/fixture"
mkdir -p -- "$work_dir"
work_dir=$(cd -- "$work_dir" && pwd)
database_dir="$work_dir/db"
snapshot="$work_dir/seed.sqlite"
invoices_snapshot="$work_dir/invoices-seed.sqlite"
venv="$work_dir/venv"
python=$(command -v "${PYTHON:-python3}")

unset TRYTOND_CONFIG
export TRYTOND_DATABASE__URI=sqlite://
export TRYTOND_DATABASE__PATH="$database_dir"
# Keep attachment bytes inside SQLite because fixture restore copies only the database.
export TRYTOND_ATTACHMENT__FILESTORE=False
export TRYTOND_WEB__LISTEN="127.0.0.1:${FIXTURE_PORT:-8000}"
export TZ=UTC
export PATH="$venv/bin:$PATH"

report_event() {
    local suite=${1:?provide a fixture report suite}
    local source_state=${2:?provide a fixture source state}
    "$venv/bin/python" - "$work_dir/report.json" "$suite" "$source_state" <<'PY'
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

path = Path(sys.argv[1])
suite = sys.argv[2]
source = json.loads(sys.argv[3])
if path.exists():
    report = json.loads(path.read_text())
else:
    report = {"suites": []}
report.setdefault("suites", []).append({
    "suite": suite,
    "status": "passed",
    "finishedAt": datetime.now(timezone.utc).isoformat(),
    "source": source,
})
path.write_text(json.dumps(report, indent=2) + "\n")
PY
}

setup() {
    rm -f -- "$work_dir/report.json"
    local version_script='import sys; print(sys.version_info[:2])'
    local requested_version installed_version
    requested_version=$("$python" -c "$version_script")
    installed_version=$requested_version
    if [[ -d "$venv" ]]; then
        installed_version=$("$venv/bin/python" -c "$version_script" 2>/dev/null) || installed_version=
    fi
    if [[ "$installed_version" != "$requested_version" ]]; then
        "$python" -m venv --clear "$venv"
    else
        "$python" -m venv "$venv"
    fi
    bash "$rig_dir/fetch-tryton.sh" trytond "$work_dir/upstream"
    "$venv/bin/python" -m pip install --disable-pip-version-check -r "$fixture_dir/requirements.lock"
    "$venv/bin/python" -m pip install --disable-pip-version-check \
        --no-build-isolation --no-deps "$work_dir/upstream/trytond"
    "$venv/bin/python" -m pip check
}

setup_invoices() {
    local module
    local upstream="$work_dir/invoice-upstream"
    local modules=(country currency party company product account account_product account_invoice)
    local sources=()
    if [[ ! -x "$venv/bin/trytond-admin" ]]; then
        setup
    fi
    for module in "${modules[@]}"; do
        bash "$rig_dir/fetch-tryton.sh" "modules/$module" "$upstream"
        sources+=("$upstream/modules/$module")
    done
    "$venv/bin/python" -m pip install --disable-pip-version-check -r "$fixture_dir/invoices-requirements.lock"
    "$venv/bin/python" -m pip install --disable-pip-version-check \
        --no-build-isolation --no-deps "${sources[@]}"
    "$venv/bin/python" -m pip check
}

seed() {
    local seed_dir seed_source_state
    seed_source_state=$("$python" "$rig_dir/parity/source_state.py")
    seed_dir=$(mktemp -d "$work_dir/seed.XXXXXXXX")
    (
        trap 'rm -rf -- "$seed_dir"' EXIT
        export TRYTOND_DATABASE__PATH="$seed_dir"
        export TRYTONPASSFILE="$seed_dir/password"
        "$venv/bin/python" "$fixture_dir/fixture.py" prepare-seed
        printf '\n' | "$venv/bin/trytond-admin" -d seed --all
        "$venv/bin/python" "$fixture_dir/fixture.py" populate-seed
        "$venv/bin/python" "$fixture_dir/fixture.py" copy "$seed_dir/seed.sqlite" "$snapshot"
        "$venv/bin/python" - "$snapshot" "$work_dir/seed-manifest.json" "$rig_dir/tryton-revision" "$seed_source_state" <<'PY'
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

snapshot = Path(sys.argv[1])
manifest = Path(sys.argv[2])
data = snapshot.read_bytes()
manifest.write_text(json.dumps({
    "file": snapshot.name,
    "sha256": hashlib.sha256(data).hexdigest(),
    "bytes": len(data),
    "trytonRevision": Path(sys.argv[3]).read_text().strip(),
    "createdAt": datetime.now(timezone.utc).isoformat(),
    "source": json.loads(sys.argv[4]),
}, indent=2) + "\n")
PY
    )
    printf 'Created Tryton seed: %s\n' "$snapshot"
}

seed_invoices() {
    local seed_dir
    seed_dir=$(mktemp -d "$work_dir/invoices.XXXXXXXX")
    (
        trap 'rm -rf -- "$seed_dir"' EXIT
        export TRYTOND_DATABASE__PATH="$seed_dir"
        export TRYTONPASSFILE="$seed_dir/password"
        "$venv/bin/python" "$fixture_dir/fixture.py" prepare-seed
        printf '\n' | "$venv/bin/trytond-admin" -d seed -u account_invoice --activate-dependencies
        "$venv/bin/python" -B "$fixture_dir/invoices_seed.py"
        "$venv/bin/python" "$fixture_dir/fixture.py" copy "$seed_dir/seed.sqlite" "$invoices_snapshot"
    )
    printf 'Created Tryton invoice seed: %s\n' "$invoices_snapshot"
}

database_path() {
    local name=${1:?provide a fixture database name}
    if [[ ! "$name" =~ ^[a-z][a-z0-9_-]*$ ]]; then
        printf 'Invalid fixture database name: %s\n' "$name" >&2
        return 1
    fi
    printf '%s/%s.sqlite\n' "$database_dir" "$name"
}

restore() {
    local target source="$snapshot"
    target=$(database_path "$1")
    if [[ "$1" == invoices ]]; then
        source="$invoices_snapshot"
    fi
    mkdir -p -- "$database_dir"
    "$venv/bin/python" "$fixture_dir/fixture.py" copy "$source" "$target"
    printf 'Restored Tryton database: %s\n' "$1"
}

install_sales_modules() {
    local module
    local upstream="$work_dir/sales-upstream"
    local modules=(country currency party company product stock account account_product
        account_invoice account_invoice_stock sale)
    local sources=()
    for module in "${modules[@]}"; do
        bash "$rig_dir/fetch-tryton.sh" "modules/$module" "$upstream"
        sources+=("$upstream/modules/$module")
    done
    "$venv/bin/python" -m pip install --disable-pip-version-check -r "$fixture_dir/sales-requirements.lock"
    "$venv/bin/python" -m pip install --disable-pip-version-check \
        --no-build-isolation --no-deps "${sources[@]}"
    "$venv/bin/python" -m pip check
}

visual_baseline() {
    local repo_dir
    repo_dir=$(dirname -- "$rig_dir")
    if [[ ! -f "$snapshot" ]]; then
        seed
    fi
    install_sales_modules
    export PYTHONDONTWRITEBYTECODE=1
    (
        cd -- "$repo_dir"
        pnpm --dir packages/client exec vite build --outDir "$work_dir/visual-dist" --emptyOutDir
    )
    restore visual-baseline
    "$venv/bin/trytond-admin" -d visual-baseline -u sale --activate-dependencies
    "$venv/bin/python" "$fixture_dir/sales.py" populate visual-baseline
    "$venv/bin/python" "$fixture_dir/visual.py" populate visual-baseline
    TRYTOND_WEB__ROOT="$work_dir/visual-dist" \
        "$venv/bin/python" "$fixture_dir/visual.py" test visual-baseline "$@"
}

case "${1:-}" in
    setup) setup ;;
    setup-invoices) setup_invoices ;;
    seed) seed ;;
    seed-invoices) seed_invoices ;;
    restore) restore "${2:-}" ;;
    serve)
        target=$(database_path "${2:-}")
        test -f "$target"
        exec "$venv/bin/trytond" -d "$2"
        ;;
    handshake)
        source_state=$("$python" "$rig_dir/parity/source_state.py")
        repo_dir=$(dirname -- "$rig_dir")
        (
            cd -- "$repo_dir"
            pnpm --dir packages/client exec vite build --ssr "$repo_dir/test-rig/fixture/handshake.ts" \
                --outDir "$work_dir/client" --emptyOutDir
        )
        if [[ ! -f "$snapshot" ]]; then
            seed
        fi
        restore protocol-handshake
        "$venv/bin/python" "$fixture_dir/fixture.py" probe protocol-handshake handshake
        report_event handshake "$source_state"
        ;;
    csv)
        source_state=$("$python" "$rig_dir/parity/source_state.py")
        repo_dir=$(dirname -- "$rig_dir")
        (
            cd -- "$repo_dir"
            pnpm --dir packages/client exec vite build --ssr "$repo_dir/test-rig/fixture/csv.ts" \
                --outDir "$work_dir/client" --emptyOutDir
        )
        if [[ ! -f "$snapshot" ]]; then
            seed
        fi
        restore csv-roundtrip
        "$venv/bin/python" "$fixture_dir/fixture.py" probe csv-roundtrip csv
        report_event csv "$source_state"
        ;;
    email)
        source_state=$("$python" "$rig_dir/parity/source_state.py")
        repo_dir=$(dirname -- "$rig_dir")
        (
            cd -- "$repo_dir"
            pnpm --dir packages/client exec vite build --ssr "$repo_dir/test-rig/fixture/email.ts" \
                --outDir "$work_dir/client" --emptyOutDir
        )
        if [[ ! -f "$snapshot" ]]; then
            seed
        fi
        restore email-compose
        "$venv/bin/python" "$fixture_dir/fixture.py" probe email-compose email
        report_event email "$source_state"
        printf 'Tryton email fixture passed: SMTP sink verified recipients, body and attachments.\n'
        ;;
    smoke)
        source_state=$("$python" "$rig_dir/parity/source_state.py")
        seed
        restore oracle-smoke
        "$venv/bin/python" "$fixture_dir/fixture.py" probe oracle-smoke mutate
        restore oracle-smoke
        "$venv/bin/python" "$fixture_dir/fixture.py" probe oracle-smoke
        [[ ! -e "$snapshot-wal" && ! -e "$snapshot-shm" ]]
        report_event smoke "$source_state"
        printf 'Tryton fixture smoke passed: authenticated RPC mutation removed by restore.\n'
        ;;
    sales)
        source_state=$("$python" "$rig_dir/parity/source_state.py")
        repo_dir=$(dirname -- "$rig_dir")
        if [[ ! -f "$snapshot" ]]; then
            seed
        fi
        install_sales_modules
        export PYTHONDONTWRITEBYTECODE=1
        (
            cd -- "$repo_dir"
            pnpm --dir packages/client exec vite build --outDir "$work_dir/sales-dist" --emptyOutDir
        )
        restore sales-e2e
        "$venv/bin/trytond-admin" -d sales-e2e -u sale --activate-dependencies
        "$venv/bin/python" "$fixture_dir/sales.py" populate sales-e2e
        TRYTOND_WEB__ROOT="$work_dir/sales-dist" \
            "$venv/bin/python" "$fixture_dir/sales.py" test sales-e2e
        report_event sales "$source_state"
        printf 'Tryton sales E2E passed against the pinned backend.\n'
        ;;
    production-smoke)
        source_state=$("$python" "$rig_dir/parity/source_state.py")
        repo_dir=$(dirname -- "$rig_dir")
        if [[ ! -f "$snapshot" ]]; then
            seed
        fi
        (
            cd -- "$repo_dir"
            pnpm --dir packages/client exec vite build --base=/sao/ --outDir "$work_dir/production-dist" --emptyOutDir
        )
        restore production-smoke
        "$venv/bin/python" "$fixture_dir/fixture.py" probe production-smoke production-smoke
        node "$rig_dir/parity/annotate-report.mjs" --report "$work_dir/production-smoke-report.json" --source-json "$source_state"
        report_event production-smoke "$source_state"
        printf 'Tryton production smoke passed: packaged client authenticated through the pinned backend.\n'
        ;;
    invoices)
        repo_dir=$(dirname -- "$rig_dir")
        if [[ ! -f "$invoices_snapshot" ]]; then
            seed_invoices
        fi
        (
            cd -- "$repo_dir"
            pnpm --dir packages/client exec vite build --outDir "$work_dir/invoices-dist" --emptyOutDir
        )
        restore invoices
        "$venv/bin/python" "$fixture_dir/fixture.py" probe invoices invoices
        ;;
    visual)
        shift
        visual_baseline "$@"
        ;;
    *) printf 'Usage: %s {setup|setup-invoices|seed|seed-invoices|restore NAME|serve NAME|handshake|csv|email|smoke|sales|production-smoke|invoices|visual}\n' "$0" >&2; exit 1 ;;
esac
