#!/usr/bin/env bash
set -euo pipefail

rig_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
revision=$(<"$rig_dir/tryton-revision")
component=${1:?usage: fetch-tryton.sh sao|trytond|modules/NAME destination}
destination=${2:?usage: fetch-tryton.sh sao|trytond|modules/NAME destination}

if [[ "$component" != sao && "$component" != trytond && ! "$component" =~ ^modules/[a-z][a-z0-9_]*$ ]]; then
    printf 'Unsupported Tryton component: %s\n' "$component" >&2; exit 1
fi
[[ "$revision" =~ ^[a-f0-9]{40}$ ]]

filename="tryton-${component//\//-}-${revision}.tar.gz"
expected=$(awk -v filename="$filename" '$2 == filename {print $1; exit}' "$rig_dir/tryton-checksums.sha256")
if [[ ! "$expected" =~ ^[a-f0-9]{64}$ ]]; then
    printf 'Missing or invalid SHA-256 checksum for %s\n' "$filename" >&2
    exit 1
fi

work_dir=$(mktemp -d)
trap 'rm -rf -- "$work_dir"' EXIT
archive="$work_dir/$filename"
if [[ -n "${TRYTON_ARCHIVE_DIR:-}" && -f "$TRYTON_ARCHIVE_DIR/$filename" ]]; then
    cp -- "$TRYTON_ARCHIVE_DIR/$filename" "$archive"
elif [[ "$component" != modules/* && "${TRYTON_ARCHIVE_SOURCE:-}" != heptapod ]] && command -v gh >/dev/null; then
    repo=${TRYTON_ARCHIVE_REPO:-${GITHUB_REPOSITORY:-grasbauer/sao-vue}}
    gh release download "tryton-upstream-$revision" --repo "$repo" --pattern "$filename" --output "$archive"
else
    curl --fail --silent --show-error --location --retry 3 --output "$archive" \
        "https://foss.heptapod.net/api/v4/projects/tryton%2Ftryton/repository/archive.tar.gz?sha=$revision&path=${component//\//%2F}"
fi

actual=$(sha256sum < "$archive")
if [[ "${actual%% *}" != "$expected" ]]; then
    printf 'SHA-256 mismatch for %s: expected %s, got %s\n' "$filename" "$expected" "${actual%% *}" >&2
    exit 1
fi

mkdir -p -- "$destination"
tar -xzf "$archive" --strip-components=1 -C "$destination"
test -d "$destination/$component"
