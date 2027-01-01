#!/usr/bin/env bash
# Test the first clone (no network): an interrupted clone is repeated, a failed one keeps the files.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TEST_HOME="$(mktemp -d)"
trap 'rm -rf "$TEST_HOME"' EXIT

export HOME="$TEST_HOME" GIT_CONFIG_GLOBAL="${TEST_HOME}/.gitconfig"
export FORGEJO_URL="https://git.example.com" FORGEJO_TOKEN="t"
export FORGEJO_CF_ACCESS_CLIENT_ID="a" FORGEJO_CF_ACCESS_CLIENT_SECRET="b"
export FORGEJO_REPO_OWNER="acme" FORGEJO_REPO_NAME="app"
unset CURSOR_WORKSPACE AGENT_GIT_SETUP_SKIP_CLONE GIT_USER_NAME GIT_USER_EMAIL

SERVER="${TEST_HOME}/server"
WORKSPACE="${TEST_HOME}/workspace"

setup() { bash "${REPO_ROOT}/scripts/agent-git-setup.sh" >/dev/null 2>&1; }
fail() { echo "FAIL: $*" >&2; exit 1; }
# Local stand-ins for the server: one that never answers, and a repository.
answer_with() {
  export GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=protocol.ext.allow GIT_CONFIG_VALUE_0=always
  export GIT_CONFIG_KEY_1="url.$1.insteadOf" GIT_CONFIG_VALUE_1="https://git.example.com/"
}

printf '#!/bin/sh\nsleep 30\n' >"${TEST_HOME}/silent"
chmod +x "${TEST_HOME}/silent"
git init -q --bare "${SERVER}/acme/app.git"
git -C "${SERVER}/acme/app.git" symbolic-ref HEAD refs/heads/main
tree="$(git -C "${SERVER}/acme/app.git" mktree </dev/null)"
commit="$(git -C "${SERVER}/acme/app.git" -c user.name=t -c user.email=t@example.com commit-tree "$tree" -m first)"
git -C "${SERVER}/acme/app.git" update-ref refs/heads/main "$commit"

answer_with "ext::${TEST_HOME}/silent "
setsid bash "${REPO_ROOT}/scripts/agent-git-setup.sh" >/dev/null 2>&1 &
sleep 2
kill -9 -- "-$!"
wait 2>/dev/null || true
answer_with "file://${SERVER}/"
setup || fail "the start after an interrupted clone failed"
git -C "$WORKSPACE" rev-parse -q --verify HEAD >/dev/null || fail "an interrupted clone counted as a workspace"

rm -rf "$WORKSPACE" "${WORKSPACE}.bak"
mkdir "$WORKSPACE"
echo work >"${WORKSPACE}/file"
answer_with "file://${TEST_HOME}/missing/"
if setup; then fail "a failed clone reported success"; fi
[[ -f "${WORKSPACE}/file" ]] || fail "a failed clone moved the workspace away"
answer_with "file://${SERVER}/"
setup
[[ -f "${WORKSPACE}.bak/file" ]] || fail "the old workspace is not in workspace.bak"

CURSOR_WORKSPACE="${TEST_HOME}/slash/" setup || fail "a slash at the end of CURSOR_WORKSPACE broke the clone"
[[ -d "${TEST_HOME}/slash/.git" ]] || fail "no clone in a workspace given with a slash"

echo "PASS: agent-git-setup clone survives interruption and failure"
