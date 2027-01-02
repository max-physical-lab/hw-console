#!/bin/sh
# sh service-host.sh <service>: what every launchd unit of a service runs (the project's deploy/sp2-host.sh-style wrapper sets HWC_OPS_FILE and
# execs this), from the service's deploy directory (<deploys>/<service> -> <deploys>/<slug>-<sha12>). One place for what a service needs
# before its Python starts:
#   1. its environment: <state>/env/<service>.env (the only environment file), then <PREFIX>_STATE_DIR (the table's `state_subdir` under the
#      state dir), <PREFIX>_SERVICE, then the project's deploy/hooks/env.sh (ops-lib.sh ops_service_env);
#   2. its address: a tailnet service waits for its host's tailnet ip (every 2 s, at most WAIT_S=180 s). At boot launchd starts it before
#      Tailscale has the address; a server that died on bind every 10 s wrote a 52 MB traceback log. Not up in time -> exit 75 (EX_TEMPFAIL):
#      launchd retries after ThrottleInterval (KeepAlive SuccessfulExit=false);
#   3. its logs: <state>/logs/<service>.{out,err}.log over LOG_MAX_MB (50) are copied to .1 (.1 -> .2 -> .3) and truncated (launchd holds them
#      open, O_APPEND: a rename would leave it writing into .1);
#   4. run as a child (not exec: the crash reporter runs after it; <state>/crashes/<service>.run tells it this instance's start, where its
#      lines begin in the error log and its pids). launchd's TERM/INT/HUP are passed on to it (the server stops its devices and closes), and a
#      stop this way is no crash; a child still running STOP_GRACE_S (30 s) later is killed (KILL), as is one that stops answering its probe
#      (the liveness probe below: status 70, a crash; before the TERM, where `sample` exists, one picture of its stacks goes to
#      <state>/logs/<service>-silent-<utc>.txt, the newest 5 kept, and <svc>.run names it). What runs is the project's
#      deploy/hooks/launch.sh, sourced with $svc, $ip, $port and $state set: it sets `module` (run as `uv run --frozen python -m $module`) and the arguments with `set --`.
#      A release with no hook runs the table's `services.<svc>.run` module (else `hwc.cli sim`) as `--port P --bind IP --state-dir DIR`.
#      Exit status: 128+N with N a stop signal (1, 2, 15) = a stop, logged by crashreport.sh, never filed; any other non-zero status without a
#      stop from launchd is a crash (a crash signal such as 134 or 139 included): crashreport.sh counts it and reports it to GitHub (crash /
#      severity:high); 137 (KILLed after the stop grace) and 70 (stopped by the liveness probe) are crashes too. The status itself is passed
#      on unchanged: launchd's KeepAlive {SuccessfulExit = false} restarts it.
# Knobs (HWC_<KEY>, or <PREFIX>_<KEY>): STOP_GRACE_S, PROBE_S (10), PROBE_FAILS (6), WAIT_S, LOG_MAX_MB; whole numbers of at least 1.
set -u
tool=service-host svc=${1:-}
here=$(cd "$(dirname "$0")" && pwd)
HWC_OPS_SH=$here
export HWC_OPS_SH
. "$here/ops-lib.sh"
# jq is required here (first use: ops_services reads the table through it); launchd's PATH must include /opt/homebrew/bin, where Homebrew's jq is.
ops_need || exit 78
services=$(ops_services) || exit 78
ops_has "$services" "$svc" || { echo "usage: sh service-host.sh $services" >&2; exit 64; }
root=$(ops_root)
cd "$root" || exit 78
_hwc_pfx=$(ops_prefix)
. "$here/plat.sh"
. "$here/venv.sh"  # venv_for_service: a release's uv runs in its shared environment
state=$(ops_state)
envfile="$state/env/$svc.env"
hook="$root/deploy/hooks/launch.sh"
[ -r "$hook" ] || { mkdir -p "$state/env" && [ -e "$envfile" ] || : > "$envfile"; }  # a default machine has no environment of its own
[ -r "$envfile" ] || { echo "service-host: no $envfile (the service's environment file, sourced as sh)" >&2; exit 78; }
ops_service_env "$svc" "$state" || { echo "service-host: needs jq and $hwc_ops, and a readable $envfile" >&2; exit 78; }
_hwc_pfx=$(ops_prefix)
eval "mkdir -p \"\$${_hwc_pfx}_STATE_DIR\""
port=$(ops_svc "$svc" port) bind=$(ops_svc "$svc" bind) host=$(ops_svc "$svc" host)
if [ "$bind" = tailnet ]; then ip=$(ops_host_ip "$host"); else ip=127.0.0.1; fi
[ -n "$ip" ] || { echo "service-host: no address for the host '$host'" >&2; exit 78; }

grace=$(hwc_env STOP_GRACE_S 30) every=$(hwc_env PROBE_S 10) most=$(hwc_env PROBE_FAILS 6)
for k in grace every most; do  # (checked before the tailnet wait: a bad knob is told at once; whole seconds/counts of at least 1: a 0 or a word would break the arithmetic below)
  eval "v=\$$k"; case $v in ''|*[!0-9]*|0) echo "service-host: $k=$v is not a whole number >= 1" >&2; exit 78;; esac
done

has_ip() { ifconfig 2>/dev/null | grep -q "inet $ip "; }  # this machine has the service's address now
waited=0 limit=$(hwc_env WAIT_S 180)
until has_ip; do
  if [ "$waited" -ge "$limit" ]; then
    echo "service-host: $ip is not up after ${limit} s (Tailscale?); exit 75, launchd tries again" >&2
    exit 75
  fi
  sleep 2
  waited=$((waited + 2))
done

logs="$state/logs"
mkdir -p "$logs"
for f in "$logs/$svc.out.log" "$logs/$svc.err.log"; do
  if [ "$(plat_size "$f")" -gt $(($(hwc_env LOG_MAX_MB 50) * 1048576)) ]; then
    [ ! -e "$f.2" ] || mv -f "$f.2" "$f.3"
    [ ! -e "$f.1" ] || mv -f "$f.1" "$f.2"
    cp -p "$f" "$f.1" && : > "$f"
  fi
done

module=
if [ -r "$hook" ]; then . "$hook"  # it sets `module` and the arguments (set --) from $svc $ip $port $state
else
  eval "set -- --port \"\$port\" --bind \"\$ip\" --state-dir \"\$${_hwc_pfx}_STATE_DIR\""
  module=$(ops_svc "$svc" run)
  [ -n "$module" ] || { module=hwc.cli; set -- sim "$@"; }
fi
[ -n "$module" ] || { echo "service-host: $hook did not set \`module\`" >&2; exit 78; }
probe=$(ops_probe "$svc")
child= py= stopping= wedged= answered= fails=0
end_child() {  # TERM to the child; still running after $grace s (inside the plist's ExitTimeOut 60): KILL to it and its own child (uv's python)
  kill -TERM "$child" 2>/dev/null
  ( sleep "$grace"; kill -0 "$child" 2>/dev/null || exit 0; echo "wrapper_kill=$grace" >> "$run"; pkill -KILL -P "$child"; kill -KILL "$child" 2>/dev/null ) &
}
trap 'stopping=1; [ -z "$child" ] || end_child' TERM INT HUP
# this instance's record for crashreport.sh: where its lines start in the error log (the log holds earlier instances too: a report quoted an
# older instance's fatal line), its processes (a jetsam report names the pids it killed), and a KILL from end_child
run="$state/crashes/$svc.run"
mkdir -p "$state/crashes"
printf 'start=%s\nfrom=%s\n' "$(date +%s)" "$(plat_size "$logs/$svc.err.log")" > "$run"
deploys=$(hwc_env DEPLOY_DIR "$(ops_path .deploy_dir)"); deploys=${deploys:-$HOME/deploy}
[ ! -r release.sha256 ] || export UV_NO_SYNC=1  # a shipped release runs what its prepare synced
venv_for_service "$deploys" || { echo "no uv.lock in $(pwd -P): no shared environment" >&2; exit 78; }
uv run --frozen python -m "$module" "$@" &
child=$!
echo "pid=$child" >> "$run"
# picture: what the silent process is waiting for, while it still is. sample(1) gets PICTURE_S s and is then KILLed: it never holds up the stop
picture() {
  command -v sample >/dev/null 2>&1 || return 0
  shot="$logs/$svc-silent-$(date -u +%Y%m%dT%H%M%SZ).txt"
  sample "${py:-$child}" 1 -file "$shot" >/dev/null 2>&1 &
  sp=$! left=$PICTURE_S
  while kill -0 "$sp" 2>/dev/null && [ "$left" -gt 0 ]; do sleep 1; left=$((left - 1)); done
  kill -KILL "$sp" 2>/dev/null
  [ ! -s "$shot" ] || echo "picture=$shot" >> "$run"
  ls -t "$logs/$svc"-silent-*.txt 2>/dev/null | tail -n +6 | while IFS= read -r old; do rm -f "$old"; done
}
PICTURE_S=5
# the liveness probe: once the service has answered its probe (ops.json `probe`, as deploy.sh polls it), `most` misses in a row (every $every s)
# stop it the same way, and the wrapper's status is 70 (EX_SOFTWARE): a crash, filed (a hub stopped answering at 100% CPU for 9 min unseen;
# TERM did not stop it, launchd killed only this wrapper and the next server died on bind). A miss while the machine does not have the address says
# nothing about the service (an expired tailnet login took it at 02:13 on 2026-12-12 and both hubs were stopped and filed as crashes): it runs on,
# and its listener answers again when the address comes back (measured on macOS).
tick=0 gone=
while kill -0 "$child" 2>/dev/null; do
  sleep 1 & wait $!  # (1 s ticks: an exit is seen within one; wait: a trapped stop interrupts it)
  tick=$((tick + 1))
  if [ -z "$py" ]; then  # uv's python, once it runs
    py=$(pgrep -P "$child" 2>/dev/null | head -n 1)
    [ -z "$py" ] || echo "pid=$py" >> "$run"
  fi
  [ -z "$stopping$wedged" ] && [ $((tick % every)) -eq 0 ] && kill -0 "$child" 2>/dev/null || continue
  if curl -sf -m 5 -o /dev/null "http://$ip:$port$probe"; then
    answered=1 fails=0 gone=
  elif ! has_ip; then
    [ -n "$gone" ] || echo "service-host: $ip is gone from this machine (Tailscale?): $svc runs on, its probe waits for the address" >&2
    gone=1 fails=0
  elif [ -n "$answered" ] && fails=$((fails + 1)) && [ "$fails" -ge "$most" ]; then
    echo "service-host: $svc has not answered $probe for $((fails * every)) s: stopping it (TERM, KILL after ${grace} s)" >&2
    wedged=1
    echo "probe_missed=$((fails * every))" >> "$run"
    picture
    end_child
  fi
done
wait "$child"; rc=$?
[ -z "$wedged" ] || rc=70
# a stop by signal (128+N, the reporter decides) is logged and never filed; any other non-zero status is a crash unless launchd asked for the stop
if [ "$rc" -ne 0 ] && { [ -z "$stopping" ] || [ "$rc" -gt 128 ]; }; then
  sh "$here/crashreport.sh" "$svc" "$rc" "$state" "$root" || true
fi
exit "$rc"
