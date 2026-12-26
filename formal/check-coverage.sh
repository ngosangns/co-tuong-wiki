#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p formal/.cache
profile=formal/.cache/go-coverage.out
go test -coverprofile="$profile" ./apps/api/... >/dev/null
total=$(go tool cover -func="$profile" | awk '/^total:/ {gsub("%","",$3); print $3}')
rm -f "$profile"
if [ -z "$total" ]; then
  echo "FAIL  could not read Go coverage total"
  exit 1
fi
awk -v total="$total" 'BEGIN {
  if (total + 0 < 90) {
    printf "FAIL  Go statement coverage %.1f%% is below 90%%\n", total
    exit 1
  }
  printf "ok    Go statement coverage %.1f%% (floor 90%%)\n", total
}'
