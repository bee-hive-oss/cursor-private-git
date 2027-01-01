#!/usr/bin/env bash
# MCP stdio entry: install packages and build dist if missing, then run forgejo-mcp (cloud-safe cwd).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="${REPO_ROOT}/mcp/forgejo-mcp/dist/index.js"

# dist/ is committed, its packages are not. npm writes this file when an install is complete.
INSTALLED="${REPO_ROOT}/mcp/forgejo-mcp/node_modules/.package-lock.json"
if [[ ! -f "$INSTALLED" ]]; then
  echo "[run-forgejo-mcp] packages missing; installing" >&2
  (
    # Wait if the start hook is installing into the same folder. macOS has no flock and goes on without.
    flock 9 2>/dev/null || true
    [[ -f "$INSTALLED" ]] || npm ci --omit=dev --prefix "${REPO_ROOT}/mcp/forgejo-mcp" >&2
  ) 9<"${REPO_ROOT}/mcp/forgejo-mcp"
fi

if [[ ! -f "$DIST" ]]; then
  echo "[run-forgejo-mcp] dist missing; building" >&2
  bash "${REPO_ROOT}/scripts/install-agent-environment.sh"
fi

exec node "$DIST"