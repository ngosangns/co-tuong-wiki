#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== Formal property/corpus tests"
bash formal/run-tests.sh

echo "== TLA+ models (TLC)"
bash formal/run-specs.sh

echo "== Full web test suite with coverage thresholds"
npm --prefix apps/web run test:coverage
