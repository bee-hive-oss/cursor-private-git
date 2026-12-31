#!/usr/bin/env bash
# Cursor start: build the MCP server, then run git setup.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# install runs only on Cursor Environment Builds; start must be self-sufficient.
# A failed build must not leave the agent without its Forgejo remote.
built=0
bash "${REPO_ROOT}/scripts/install-agent-environment.sh" || built=$?

bash "${REPO_ROOT}/scripts/agent-git-setup.sh"
exit "$built"