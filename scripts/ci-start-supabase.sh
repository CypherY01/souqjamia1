#!/usr/bin/env bash
# CI only (task 5.5, item 0): starts local Supabase for the integration and E2E jobs, with one
# retry after `supabase stop`. The step failed twice before any test (tasks 5.1 and 5.4) with only
# "Error:" in the log, so a failed attempt writes a diagnosis to the run's summary page
# ($GITHUB_STEP_SUMMARY), even when the retry succeeds, and a warning annotation.
#
# The diagnosis has no secrets: `supabase status` without any line naming a key, secret or JWT
# (never `status -o env`), `docker ps -a`, and the last 40 log lines of each project container
# with JWT-like and secret-key-like strings masked. Since m2 (owner, 11 December 2026: an empty
# `docker ps -a` twice, so no container was made and the CLI's own error was missing), also
# the last 40 lines of the attempt's own `supabase start` output, with the same masking.
#
# After m2 (owner, 12 December 2026): the repeated failure was "failed to bind host port for
# 0.0.0.0:54322 ... address already in use" with no container of ours. So before each attempt the
# script checks the host ports the stack publishes (REQUIRED_PORTS, the enabled services of
# packages/db/supabase/config.toml; tests/unit/ci-start-supabase.test.ts keeps them equal). A busy
# port: its holder (ss -ltnp, and any container publishing it) goes to the summary, then
# `supabase stop` and `docker rm -f` of those containers, and up to 20 seconds for the port to
# free. Still busy: a clear warning names the port and its holder (the start then fails with the
# CLI's own error). No alternative ports for now (owner decision).
#
# Usage: scripts/ci-start-supabase.sh (from the repository root; extra env such as
# SUPABASE_AUTH_CAPTCHA_ENABLED passes through to the CLI).
set -uo pipefail

EXCLUDED="studio,postgres-meta,imgproxy"
# The host ports of the services CI starts: api, db, local_smtp (Mailpit). Studio is excluded;
# the pooler, analytics and edge runtime are disabled in config.toml.
REQUIRED_PORTS=(54321 54322 54324)
PROJECT_LABEL="com.supabase.cli.project=souqjamia1"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/stdout}"
START_LOG="$(mktemp)"
trap 'rm -f "${START_LOG}"' EXIT

supabase_cli() {
  pnpm --filter @souq/db exec supabase "$@"
}

mask() {
  sed -E \
    -e 's/eyJ[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+){0,2}/[masked-jwt]/g' \
    -e 's/sb_(secret|publishable)_[A-Za-z0-9_-]+/[masked-key]/g'
}

# Runs `supabase start`: its output goes to the job log as before and to START_LOG, so a
# failed attempt can show its last lines in the summary. Returns the CLI's exit status.
start_attempt() {
  supabase_cli start -x "${EXCLUDED}" 2>&1 | tee "${START_LOG}"
  return "${PIPESTATUS[0]}"
}

diagnose() {
  local attempt="$1"
  {
    echo "### Start local Supabase: attempt ${attempt} failed"
    echo
    echo "<details open><summary>supabase start (last 40 lines)</summary>"
    echo
    echo '```'
    tail -n 40 "${START_LOG}" | mask
    echo '```'
    echo "</details>"
    echo
    echo "<details><summary>supabase status (service addresses only)</summary>"
    echo
    echo '```'
    # An allow-list of the JSON fields: only the *_URL addresses, never DB_URL (it carries the
    # password) nor any key. Whatever the CLI says on stderr is masked too.
    supabase_cli status -o json 2> >(mask >&2) | node -e '
      let d = "";
      process.stdin.on("data", (c) => (d += c)).on("end", () => {
        try {
          const s = JSON.parse(d);
          for (const k of Object.keys(s).sort()) {
            if (/^[A-Z0-9_]+_URL$/.test(k) && k !== "DB_URL") console.log(`${k}=${s[k]}`);
          }
        } catch {
          console.log("(no JSON from supabase status)");
        }
      });'
    echo '```'
    echo "</details>"
    echo
    echo "<details><summary>docker ps -a</summary>"
    echo
    echo '```'
    docker ps -a --filter "label=${PROJECT_LABEL}" \
      --format '{{.Names}}  {{.Status}}  {{.Image}}' 2>&1 | mask
    echo '```'
    echo "</details>"
    echo
    for container in $(docker ps -a --filter "label=${PROJECT_LABEL}" --format '{{.Names}}'); do
      echo "<details><summary>${container} (last 40 lines)</summary>"
      echo
      echo '```'
      docker logs --tail 40 "${container}" 2>&1 | mask
      echo '```'
      echo "</details>"
      echo
    done
  } >> "${SUMMARY}"
}

# The required ports someone already listens on, one per line.
busy_ports() {
  local port
  for port in "${REQUIRED_PORTS[@]}"; do
    if [ -n "$(ss -Hltn "sport = :${port}" 2>/dev/null)" ]; then
      echo "${port}"
    fi
  done
}

# What holds a port: the listening socket with its process (sudo -n when allowed, as the
# runner's other users' processes are hidden otherwise), and any container publishing it.
port_holder() {
  local port="$1"
  if sudo -n true 2>/dev/null; then
    sudo -n ss -Hltnp "sport = :${port}" 2>&1
  else
    ss -Hltnp "sport = :${port}" 2>&1
  fi
  docker ps -a --filter "publish=${port}" --format 'container {{.Names}}  {{.Status}}  {{.Image}}' 2>&1
}

# Frees the required ports before an attempt. Returns 1 when one is still busy after 20 seconds.
free_ports() {
  local busy port container
  busy="$(busy_ports)"
  [ -z "${busy}" ] && return 0
  {
    echo "### Start local Supabase: busy ports before the start"
    echo
    for port in ${busy}; do
      echo "<details open><summary>port ${port}</summary>"
      echo
      echo '```'
      port_holder "${port}" | mask
      echo '```'
      echo "</details>"
      echo
    done
  } >> "${SUMMARY}"
  supabase_cli stop --no-backup >/dev/null 2>&1 || true
  for port in ${busy}; do
    for container in $(docker ps -aq --filter "publish=${port}"); do
      docker rm -f "${container}" >/dev/null 2>&1 || true
    done
  done
  for _ in $(seq 1 20); do
    busy="$(busy_ports)"
    [ -z "${busy}" ] && break
    sleep 1
  done
  if [ -n "${busy}" ]; then
    for port in ${busy}; do
      local holder
      holder="$(port_holder "${port}" | mask | head -n 3 | tr '\n' ' ')"
      echo "::warning title=Start local Supabase::port ${port} is still in use after supabase stop and 20 seconds, so the start cannot bind it. Holder: ${holder:-unknown (no process or container visible)}"
      {
        echo "> [!WARNING]"
        echo "> Port ${port} is still in use after \`supabase stop\`, \`docker rm -f\` of its containers and 20 seconds."
        echo "> Holder: \`${holder:-unknown (no process or container visible)}\`"
        echo
      } >> "${SUMMARY}"
    done
    return 1
  fi
  echo "Freed ports: none busy any more (summary has the holders)." >> "${SUMMARY}"
  return 0
}

free_ports || true
if start_attempt; then
  exit 0
fi

echo "::warning title=Start local Supabase::attempt 1 failed; diagnosis in the run summary, retrying once after supabase stop"
diagnose 1
supabase_cli stop --no-backup || true
free_ports || true

if start_attempt; then
  exit 0
fi

echo "::error title=Start local Supabase::attempt 2 failed; diagnosis in the run summary"
diagnose 2
exit 1
