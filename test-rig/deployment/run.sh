#!/usr/bin/env bash
set -euo pipefail

deployment_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo_dir=$(cd -- "$deployment_dir/../.." && pwd)
base=${SAO_DEPLOY_BASE:-/sao/}
work_dir="$repo_dir/.artifacts/deployment"
dist="$work_dir/dist"
repeat_dist="$work_dir/dist-repeat"
stage="$work_dir/package"
repeat_stage="$work_dir/package-repeat"
package="$work_dir/sao-vue-dist.tar.gz"
repeat_package="$work_dir/sao-vue-dist-repeat.tar.gz"
source_state=$(node "$deployment_dir/../parity/print-source-state.mjs")

rm -rf -- "$dist" "$repeat_dist" "$stage" "$repeat_stage"
rm -f -- "$package" "$repeat_package" "$work_dir/artifact-report.json" "$work_dir/package-report.json" "$work_dir/smoke-report.json"
mkdir -p -- "$dist" "$repeat_dist" "$stage" "$repeat_stage"

(
    cd -- "$repo_dir"
    pnpm --dir packages/client exec vite build --base="$base" --outDir "$dist" --emptyOutDir
    pnpm --dir packages/client exec vite build --base="$base" --outDir "$repeat_dist" --emptyOutDir
)
diff -qr -- "$dist" "$repeat_dist"
node "$deployment_dir/check-artifacts.mjs" --dist "$dist" --base "$base" --report "$work_dir/artifact-report.json"
node "$deployment_dir/../parity/annotate-report.mjs" --report "$work_dir/artifact-report.json" --source-json "$source_state"

cp -a -- "$dist/." "$stage/"
cp -a -- "$repeat_dist/." "$repeat_stage/"
cp -- "$repo_dir/LICENSE" "$repo_dir/COPYRIGHT" "$stage/"
cp -- "$repo_dir/LICENSE" "$repo_dir/COPYRIGHT" "$repeat_stage/"
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='@0' \
    -czf "$package" -C "$stage" .
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='@0' \
    -czf "$repeat_package" -C "$repeat_stage" .
node "$deployment_dir/write-artifact-manifest.mjs" \
    --package "$package" --repeat-package "$repeat_package" --base "$base" --report "$work_dir/package-report.json"
node "$deployment_dir/../parity/annotate-report.mjs" --report "$work_dir/package-report.json" --source-json "$source_state"
node "$deployment_dir/smoke.mjs" --dist "$dist" --base "$base" --report "$work_dir/smoke-report.json"
node "$deployment_dir/../parity/annotate-report.mjs" --report "$work_dir/smoke-report.json" --source-json "$source_state"
printf 'Deployment closure passed: artifacts, package and browser smoke under %s.\n' "$base"
