#!/usr/bin/env bash
#
# Design-system sync guard.
#
# The customer-app and pandit-app mobile clients share ONE design system. Their
# src/design/tokens.ts files are the single source of truth and must ship
# byte-identical (see docs/mobile/DESIGN-SYSTEM.md). This script fails CI the
# moment they drift, so the two copies can never silently diverge again.
#
# Dependency-free: plain bash + diff. Runs correctly from any working directory.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

A="$ROOT/customer-app/src/design/tokens.ts"
B="$ROOT/pandit-app/src/design/tokens.ts"

for f in "$A" "$B"; do
  if [ ! -f "$f" ]; then
    echo "::error::Design token file missing: $f"
    exit 1
  fi
done

if diff -u "$A" "$B"; then
  echo "OK — customer-app and pandit-app design tokens are byte-identical."
else
  echo ""
  echo "::error::Design tokens have drifted: customer-app/src/design/tokens.ts and"
  echo "pandit-app/src/design/tokens.ts are NOT byte-identical. They are the single"
  echo "source of truth and must be mirrored exactly. Re-sync them (copy one copy"
  echo "over the other) and commit. See docs/mobile/DESIGN-SYSTEM.md."
  exit 1
fi
