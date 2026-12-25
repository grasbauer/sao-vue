#!/usr/bin/env bash
set -euo pipefail

oracle_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
rig_dir=$(dirname -- "$oracle_dir")
work_dir="$rig_dir/../.artifacts/oracle"
mkdir -p -- "$work_dir"
work_dir=$(cd -- "$work_dir" && pwd)
report="$work_dir/report.json"

rm -f -- "$report"
bash "$rig_dir/fetch-tryton.sh" sao "$work_dir/upstream"
cd -- "$work_dir/upstream/sao"
cp -- "$oracle_dir/package-lock.json" package-lock.json
cp -- "$oracle_dir/Gruntfile.cjs" OracleGruntfile.cjs

npm ci --no-audit --no-fund
export TRYTON_REVISION="$(<"$rig_dir/tryton-revision")"
export SAO_ORACLE_REPORT="$report"
export TZ=UTC
source_state=$(node "$rig_dir/parity/print-source-state.mjs")
./node_modules/.bin/grunt --gruntfile OracleGruntfile.cjs default qunit
node "$oracle_dir/check-report.mjs" "$report" "$PWD/tests/sao.js"
node "$rig_dir/parity/annotate-report.mjs" --report "$report" --source-json "$source_state"
