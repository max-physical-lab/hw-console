#!/bin/sh
# hwc ops deploy <service> <sha|main> [--force-human '<reason>']                                the switch: seconds, no CPU of its own
# hwc ops deploy --prepare-only <sha|main> [--host NAME] [--build-assets] [--assets-from <lane dir>]   the slow part, run beforehand (jobdesk);
#   --host: of a shipped table's hosts, send to this one only
# On the service's host, from the main checkout: put commit <sha> (main: origin/main) behind the service's launchd label. Each sha is its own
# worktree, <deploys>/<slug>-<sha12>; the service's symlink <deploys>/<service> says which one runs, so a rollback is `deploy <service> <prev>`
# (the previous directory is kept). Every step is one line of <state>/deploy.log (JSONL). A live switch also makes the annotated tag
# deploy/<UTC>-<sha12> (pushed to origin): a rollback can name that tag as its <ref>. What is the project's lives in its ops table
# (deploy/ops.json: `deploy`, `assets`, the services' `not_ahead_of` and `post_deploy`), read from the staged commit when it has one.
# Build, release and run are apart (the Capistrano / Kamal split): the switch only points a symlink at what --prepare-only made ready, so
# it costs the same whatever the commit changed, and a refusal says so at once and names the prepare command to run.
#
# THE SWITCH (one at a time: lockf on <state>/run/deploy.lock). It never syncs, builds, repairs or harvests: UV_NO_SYNC=1 holds for
# every uv call it makes, the freshness judge runs without its repair, and a worktree or environment that is missing is exit 3.
#   1 fetch, resolve the sha                          (the service's host only: the services run there, not on this machine)
#   2 `not_ahead_of`: refused when the sha is neither the named service's commit (what it serves) nor an ancestor of it (real lags sim)
#   3 prepared? the worktree, its shared environment (venv.sh) and the assets marker must be there (else exit 3); the gate (deploy.gated
#     services: deploy.gate_cmd, default `hwc ops gate`); the worktree must be clean (a dirty one would serve a `-dirty` commit)
#   4 the trial boot (deploy-trial.sh), unless the prepare's mark still holds (same release, same release serving, same env file and unit):
#     assets judged by assets.fresh_cmd alone, read-only (0 fresh, 1 stale -> exit 4, else it crashed)
#   5 then deploy.check_cmd in the staged directory with the environment the service will run with (no port, no session)
#   6 a rollback target before the switch: the directory the symlink points at now (`prev_dir`; deploy.legacy.<service> the first time), or
#     none. A target that is gone is refused (exit 2): nothing is switched that cannot go back
#   7 gate again, just before the switch; the symlink, then restart. The release's unit template (sv_render: launchd
#     deploy/launchd/<label>.plist.in, systemd deploy/units/<label>.service.in, else hwc's default one), rendered, is
#     installed when it differs (a rollback puts the previous one back), else kickstart -k; with deploy.check_unit its command was first run
#     with --check from the staged release (in the trial). A release with no template on a host where the label is not loaded: stop here, `hwc ops install`
#   8 poll the service's probe (curl -f, so a 503 is no answer) until it answers with the new sha (POLL_S, 90 s); then the service named by
#     `post_deploy` is restarted at it (the process listening on its port is ended, its supervisor restarts it, polled for the sha); tag it
#     (a failed tag is logged as tag "none" and the deploy stays live); otherwise roll back to prev_dir and kickstart, polled for the previous
#     sha the same way (logged as live true|false); with no prev_dir stop the label (bootout: a failed first version is not left serving).
#     Once live, `deploy.live_cmd` (the project's own step) runs in the staged checkout: its output is printed; a failure is said and
#     logged (live_cmd rc), never a rollback. Then the post_deploy restart, and the prune (prune-deploys.sh): what runs,
#     one release to go back to per service and the ones prepared since stay; the rest and their environments go
#
# --PREPARE-ONLY (deploy-prepare.sh, sourced; helpers below) (one at a time: lockf on <state>/run/prepare.lock; the switch is never blocked by it; no service is named, nothing is restarted)
#   1 fetch, resolve the sha                          2 the worktree (reused if there), uv sync --frozen into the shared environment of its uv.lock,
#   then deploy.build_cmd starts beside what follows (waited for before the trial boots; the switch refuses a release whose build did not succeed, exit 3)
#   3 assets: --assets-from (harvest-assets.sh), else --build-assets (assets.build_cmd, in the staged checkout, in the foreground: the caller
#     runs this under a job manager), else an APFS clone of a running deploy's (assets.clone_from; $svc is each service in turn); then judged by
#     assets.repair_cmd (else fresh_cmd): it may repair a cheap staleness itself, in the staged checkout, and says so; stale -> exit 4
#   4 the worktree must be clean (exit 7)             5 the trial boot (deploy-trial.sh) of each ungated service that runs a release here, side by side, leaving a mark   6 prune the releases (prune-deploys.sh), never the one just prepared or one a service runs;
#     it takes deploy.lock without waiting, so a switch that is running skips it (the next prepare prunes)
#   A sha a service runs now is already prepared: said, exit 0, nothing touched.
#
# The supervisor is the host's (hosts.<h>.supervisor: launchd, sv-launchd.sh; systemd, sv-systemd.sh). A table with `deploy.ship` packs the
# release here and sends it (deploy-ship.sh). `deploy status [<sha>]` says what each service runs (deploy-status.sh).
#
# Exit: 0 live (or staged, not installed; or prepared) | 2 refused by the gate or no rollback target | 3 not prepared | 4 stale assets |
#       5 check failed | 6 rolled back | 7 dirty | 8 rolled back, but the previous version does not answer | 64 usage | 78 no table
# Knobs (HWC_<KEY> or <PREFIX>_<KEY>): STATE_DIR, DEPLOY_DIR (the table's deploy_dir, else ~/deploy), REPO (the main checkout), POLL_S.
set -u
tool=deploy
here=$(cd "$(dirname "$0")" && pwd)
HWC_OPS_SH=$here
export HWC_OPS_SH
. "$here/plat.sh"  # plat_lockf_cmd, plat_machine, plat_clone (and ops-lib.sh): the lock below runs before the rest of this file
. "$here/venv.sh"  # venv_dir: the release's shared environment
ops_need || exit 78
_hwc_pfx=$(ops_prefix)
state=$(ops_state)
shipped=$(hwc_env SHIPPED)  # set on the target of a shipped release (deploy-ship.sh)
ship=  # this machine packs and sends: nothing runs or is locked here
[ -n "$shipped" ] || ship=$(jq -r '.deploy.ship // empty' "$hwc_ops")
reads=; [ "${1:-}" != status ] || reads=1  # status writes nothing and takes no lock
[ -n "$ship$reads" ] || mkdir -p "$state/run" "$state/logs"
[ -z "$shipped" ] || export UV_NO_SYNC=1  # the prepare synced what hosts.<h>.sync names: a later `uv run` adds no default group
[ -z "$shipped" ] || trap '' HUP PIPE  # the connection that started it may go: the switch still finishes, or is undone
prepare=0 lk=deploy
if [ "${1:-}" = --prepare-only ]; then prepare=1 lk=prepare; shift; fi
if [ -z "$ship$reads${HWC_DEPLOY_LOCKED:-}" ]; then  # one at a time (-t 0: a second one says so at once instead of queueing)
  HWC_DEPLOY_LOCKED=1 exec $(plat_lockf_cmd "$here") -k -t 0 "$state/run/$lk.lock" sh "$0" $( [ "$prepare" = 1 ] && echo --prepare-only ) "$@"
fi
services=$(ops_services)
svc= build=0 from= force= fresh= only=
status=
if [ "${1:-}" = status ] && [ "$prepare" = 0 ]; then
  status=1 ref=${2:-}
elif [ "$prepare" = 1 ]; then
  ref=${1:-}
  [ -n "$ref" ] || { echo "usage: hwc ops deploy --prepare-only <sha|main> [--host NAME] [--build-assets] [--assets-from DIR]" >&2; exit 64; }
  shift
  while [ $# -gt 0 ]; do
    case $1 in
      --build-assets) build=1 ;;
      --assets-from) from=${2:?--assets-from <lane dir>}; shift ;;
      --host) only=${2:?--host <name>}; shift ;;
      *) echo "deploy --prepare-only: unknown option $1" >&2; exit 64 ;;
    esac
    shift
  done
  [ "$build" = 0 ] || [ -z "$from" ] || { echo "deploy --prepare-only: --build-assets and --assets-from are two ways to get the assets: pick one" >&2; exit 64; }
else
  svc=${1:-} ref=${2:-}
  ops_has "$services" "$svc" || { echo "usage: hwc ops deploy $services <sha|main> [--force-human REASON]   |   hwc ops deploy --prepare-only <sha|main> [--build-assets] [--assets-from DIR]" >&2; exit 64; }
  [ -n "$ref" ] || { echo "deploy: which commit? <sha|main>" >&2; exit 64; }
  shift 2
  while [ $# -gt 0 ]; do
    case $1 in
      --force-human) force=${2:-}; [ -n "$force" ] || { echo "deploy: --force-human needs the reason" >&2; exit 64; }; shift ;;
      --build-assets|--assets-from) echo "deploy: $1 is the prepare step's: hwc ops deploy --prepare-only <sha|main> $1 ..., then the switch" >&2; exit 64 ;;
      *) echo "deploy: unknown option $1" >&2; exit 64 ;;
    esac
    shift
  done
fi
if [ "$prepare$status" != 0 ]; then  # the host the services run on: the table's primary one (a table with none: any Mac)
  host=$(jq -r '[.hosts // {} | to_entries[] | select(.value.role == "primary") | .key][0] // empty' "$hwc_ops")
else
  host=$(ops_svc "$svc" host)
fi
[ -z "$shipped" ] || [ -n "$svc" ] || host=$(plat_machine)  # a shipped release is prepared and read on each host it was sent to
if [ -z "$ship" ]; then
  m=$(plat_machine)
  what="the services run"; [ -z "$svc" ] || what="$svc runs"
  [ -z "$host" ] || [ "$m" = "$host" ] || { echo "deploy: $what on $host, this is $m: run it there, from the main checkout" >&2; exit 64; }
  supervisor=$(jq -r --arg h "$host" '.hosts[$h].supervisor // "launchd"' "$hwc_ops")
  . "$here/sv-$supervisor.sh"  # sv_ready sv_hold sv_start sv_stop sv_active sv_enable sv_pid sv_port_pid
fi
slug=$(ops_get .slug)
deploys=$(hwc_env DEPLOY_DIR "$(ops_path .deploy_dir)")
deploys=${deploys:-$HOME/deploy}
repo=$(hwc_env REPO "$(ops_root)")
t0=$(date +%s)
who=agent
[ -z "$force" ] || who=human
tbl=$hwc_ops
prev_dir= prev= sha12=
# The table read, the one log line, the gate, the sha: used by both halves (they read the variables set above).
tget() { jq -r "$1 // empty" "$tbl"; }  # the project's table, the staged commit's own once it is staged (below)
log() {  # log <phase> [key json]...: one deploy.log line
  phase=$1; shift
  extra='{}'
  while [ $# -ge 2 ]; do extra=$(printf '%s' "$extra" | jq -c --arg k "$1" --argjson v "$2" '. + {($k): $v}'); shift 2; done
  jq -nc --arg utc "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg svc "$svc" --arg sha "$sha12" --arg prev "$prev" --arg phase "$phase" \
    --arg who "$who" --arg force "$force" --argjson el "$(( $(date +%s) - t0 ))" --argjson x "$extra" \
    '{utc: $utc, svc: $svc, sha: $sha, prev: $prev, phase: $phase, who: $who, force_reason: (if $force == "" then null else $force end), elapsed_s: $el} + $x' \
    >> "$state/deploy.log"
}
say() { echo "deploy${svc:+[$svc]}: $*"; }
# A release carries hwc's shell tools of the environment it was prepared with, `<release>/.hwc-ops`: what runs from a release (its launcher, a backup)
# finds them there and never in another checkout's environment. It is not part of the commit, so the clean check skips it.
dirty() { git -C "$1" status --porcelain -- . ':(exclude).hwc-ops'; }  # dirty <release dir>: what would make it serve a -dirty commit
release_tools() {  # release_tools <release dir>: its .hwc-ops, copied from the hwc of the environment it runs in ($UV_PROJECT_ENVIRONMENT), not of whatever runs this
  _rt=$(cd "$1" && uv run --frozen --no-sync hwc path ops 2>/dev/null)
  [ -r "$_rt/ops-lib.sh" ] && rm -rf "$1/.hwc-ops" && cp -R "$_rt" "$1/.hwc-ops" || { say "the environment ${UV_PROJECT_ENVIRONMENT:-of $1} has no hwc shell tools (hwc path ops: '$_rt')"; return 1; }
}
prepare_cmd() {  # the line to run to get this sha ready: the project's own (deploy.prepare_hint, {sha12} filled in), else hwc's
  h=$(tget .deploy.prepare_hint)
  printf '%s' "${h:-hwc ops deploy --prepare-only {sha12}}" | sed "s|{sha12}|$sha12|g"
}
gate() {  # gate <dir>: the gate in that checkout for the services that have one; 0 ok, else logs `refused` and exits 2
  ops_has "$(tget '(.deploy.gated // []) | join("|")')" "$svc" || return 0
  cmd=$(tget .deploy.gate_cmd); cmd=${cmd:-uv run --frozen hwc ops gate}
  out=$(cd "$1" && HWC_OPS_FILE=$tbl eval "$cmd \"\$svc\" \${force:+--force-human \"\$force\"}") && return 0
  why=$(printf '%s' "$out" | jq -c . 2>/dev/null); log refused gate "${why:-null}"  # no or bad output: null, never an empty --argjson
  say "refused by the gate: $out"
  exit 2
}
fetch_resolve() {  # fetch, then $sha, $sha12 and $staging for $ref (main: origin/main; a repository with no `origin`: its own main)
  if git -C "$repo" remote get-url origin >/dev/null 2>&1; then
    git -C "$repo" fetch -q origin || { say "git fetch failed"; exit 1; }
    [ "$ref" != main ] || ref=origin/main
  fi
  sha=$(git -C "$repo" rev-parse --verify -q "$ref^{commit}") || { say "no commit $ref"; exit 64; }
  sha12=$(printf '%s' "$sha" | cut -c1-12)
  staging="$deploys/$slug-$sha12"
}

[ -z "$ship" ] || . "$here/deploy-ship.sh"  # pack here, send, and run there; it ends in an exit
[ -z "$shipped" ] || fetch_resolve() { sha=$ref sha12=$ref staging="$deploys/$slug-$ref"; }  # there is no repository here: the sha was resolved where it is
[ -z "$status" ] || . "$here/deploy-status.sh"  # it ends in an exit
. "$here/deploy-trial.sh"
[ "$prepare" = 0 ] || . "$here/deploy-prepare.sh"  # --prepare-only; it ends in an exit
. "$here/deploy-switch.sh"
