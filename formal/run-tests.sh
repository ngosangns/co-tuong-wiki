#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== TypeScript property/corpus tests (fast-check on the real code)"
npm --prefix apps/web exec -- vitest run src/formal

echo "== Go property/reference tests"
go test ./apps/api/internal/analysis/... ./apps/api/internal/cacheutil/... \
  ./apps/api/internal/engine/... ./apps/api/internal/httpapi/... ./apps/api/internal/lessons/...

echo "== Python corpus and script tests"
python3 -m unittest discover -s scripts/tests
