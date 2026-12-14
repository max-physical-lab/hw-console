#!/bin/sh
# hwc ops deploy <service> <sha|main> [--force-human '<reason>']                                the switch: seconds, no CPU of its own
# hwc ops deploy --prepare-only <sha|main> [--build-assets] [--assets-from <lane dir>]          the slow part, run beforehand (jobdesk)
# On the service's host, from the main checkout: put commit <sha> (main: origin/main) behind the service's launchd label. Each sha is its own
# worktree, <deploys>/<slug>-<sha12>; the service's symlink <deploys>/<service> says which one runs, so a rollback is `deploy <service> <prev>`
# (the previous directory is kept). Every step is one line of <state>/deploy.log (JSONL). A live switch also makes the annotated tag
# deploy/<UTC>-<sha12> (pushed to origin): a rollback can name that tag as its <ref>. What is the project's lives in its ops table
# (deploy/ops.json: `deploy`, `assets`, the services' `not_ahead_of` and `post_deploy`), read from the staged commit when it has one.
# Build, release and run are apart (the Capistrano / Kamal split): the switch only points a symlink at what --prepare-only made ready, so
# it costs the same whatever the commit changed, and a refusal says so at once and names the prepare command to run.
#
# THE SWITCH (one at a time: lockf on <state>/run/deploy.lock). It never syncs, builds, repairs, harvests or prunes: UV_NO_SYNC=1 holds for
# every uv call it makes, the freshness judge runs without its repair, and a worktree or environment that is missing is exit 3.
#   1 fetch, resolve the sha                          (the service's host only: the services run there, not on this machine)
#   2 `not_ahead_of`: refused when the sha is neither the named service's commit (what it serves) nor an ancestor of it (real lags sim)
#   3 prepared? the worktree, its shared environment (venv.sh) and the assets marker must be there (else exit 3); the gate (deploy.gated
#     services: deploy.gate_cmd, default `hwc ops gate`); the worktree must be clean (a dirty one would serve a `-dirty` commit)
#   4 assets (when the table has `assets`): judged by assets.fresh_cmd alone, read-only (0 fresh, 1 stale -> exit 4, else it crashed)
#   5 deploy.check_cmd in the staged directory with the environment the service will run with (no port, no session)
#   6 a rollback target before the switch: the directory the symlink points at now (`prev_dir`; deploy.legacy.<service> the first time), or
#     none. A target that is gone is refused (exit 2): nothing is switched that cannot go back
#   7 gate again, just before the switch; the symlink, launchctl kickstart -k (not installed yet: stop here, `hwc ops install <service>`)
#   8 poll the service's probe (curl -f, so a 503 is no answer) until it answers with the new sha (POLL_S, 90 s); then the service named by
#     `post_deploy` is restarted at it (the process listening on its port is ended, its supervisor restarts it, polled for the sha); tag it
#     (a failed tag is logged as tag "none" and the deploy stays live); otherwise roll back to prev_dir and kickstart, polled for the previous
#     sha the same way (logged as live true|false); with no prev_dir stop the label (bootout: a failed first version is not left serving).
#     Once live, `deploy.live_cmd` (the project's own step) runs in the staged checkout: its output is printed; a failure is said and
#     logged (live_cmd rc), never a rollback. Then the post_deploy restart.
#
# --PREPARE-ONLY (deploy-prepare.sh, sourced; helpers in deploy-lib.sh) (one at a time: lockf on <state>/run/prepare.lock; the switch is never blocked by it; no service is named, nothing is restarted)
#   1 fetch, resolve the sha                          2 the worktree (reused if there), uv sync --frozen into the shared environment of its uv.lock
#   3 assets: --assets-from (harvest-assets.sh), else --build-assets (assets.build_cmd, in the staged checkout, in the foreground: the caller
#     runs this under a job manager), else an APFS clone of a running deploy's (assets.clone_from; $svc is each service in turn); then judged by
#     assets.repair_cmd (else fresh_cmd): it may repair a cheap staleness itself, in the staged checkout, and says so; stale -> exit 4
#   4 the worktree must be clean (exit 7)             5 deploy.warm_cmd (fills the caches a first run of a release makes)   6 prune the releases (prune-deploys.sh), never the one just prepared or one a service runs;
#     it takes deploy.lock without waiting, so a switch that is running skips it (the next prepare prunes)
#   A sha a service runs now is already prepared: said, exit 0, nothing touched.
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
mkdir -p "$state/run" "$state/logs"
prepare=0 lk=deploy
if [ "${1:-}" = --prepare-only ]; then prepare=1 lk=prepare; shift; fi
if [ -z "${HWC_DEPLOY_LOCKED:-}" ]; then  # one at a time (-t 0: a second one says so at once instead of queueing)
  HWC_DEPLOY_LOCKED=1 exec $(plat_lockf_cmd "$here") -k -t 0 "$state/run/$lk.lock" sh "$0" $( [ "$prepare" = 1 ] && echo --prepare-only ) "$@"
fi
services=$(ops_services)
svc= build=0 from= force= fresh=
if [ "$prepare" = 1 ]; then
  ref=${1:-}
  [ -n "$ref" ] || { echo "usage: hwc ops deploy --prepare-only <sha|main> [--build-assets] [--assets-from DIR]" >&2; exit 64; }
  shift
  while [ $# -gt 0 ]; do
    case $1 in
      --build-assets) build=1 ;;
      --assets-from) from=${2:?--assets-from <lane dir>}; shift ;;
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
if [ "$prepare" = 1 ]; then  # the host the services run on: the table's primary one (a table with none: any Mac)
  host=$(jq -r '[.hosts // {} | to_entries[] | select(.value.role == "primary") | .key][0] // empty' "$hwc_ops")
else
  host=$(ops_svc "$svc" host)
fi
m=$(plat_machine)
what="the services run"; [ -z "$svc" ] || what="$svc runs"
[ -z "$host" ] || [ "$m" = "$host" ] || { echo "deploy: $what on $host, this is $m: run it there, from the main checkout" >&2; exit 64; }
slug=$(ops_get .slug)
deploys=$(hwc_env DEPLOY_DIR "$(ops_path .deploy_dir)")
deploys=${deploys:-$HOME/deploy}
repo=$(hwc_env REPO "$(ops_root)")
t0=$(date +%s)
who=agent
[ -z "$force" ] || who=human
. "$here/deploy-lib.sh"  # tget, log, say, prepare_cmd, gate, fetch_resolve
tbl=$hwc_ops
prev_dir= prev= sha12=

if [ "$prepare" = 0 ]; then
  # ---- the switch -----------------------------------------------------------------------------------------------------------------------
  label=$(ops_svc "$svc" label)
  probe=$(ops_probe "$svc")
  url=$(ops_url "$svc")
  poll=$(hwc_env POLL_S 90)
  asset_flag=  # (an older table's estimate_cmd may still name it: the build is the prepare step's now)
  est=$(tget .deploy.estimate_cmd)  # the time to expect (best effort)
  [ -z "$est" ] || (cd "$repo" && eval "$est") >&2 2>/dev/null || true
  prev_dir=$(readlink "$deploys/$svc" 2>/dev/null | sed 's|.*/||')  # the version the switch replaces, by its directory
  if [ -z "$prev_dir" ]; then  # the first deploy replaces the checkout an older unit ran, when there is one
    prev_dir=$(tget ".deploy.legacy.\"$svc\""); [ -d "$deploys/$prev_dir" ] || prev_dir=
  fi
  if [ -n "$prev_dir" ] && [ -d "$deploys/$prev_dir" ]; then prev=$(git -C "$deploys/$prev_dir" rev-parse --short=12 HEAD 2>/dev/null); fi

  # 1
  fetch_resolve
  say "$ref = $sha12 (now: ${prev:-none})"

  # 2
  ahead=$(ops_svc "$svc" not_ahead_of)
  if [ -n "$ahead" ]; then  # may lag $ahead, never lead it. Its commit is what it serves (its probe), not a directory name: a checkout
    # switched but not restarted is not what runs
    asha=$(curl -s -m 5 "$(ops_url "$ahead")$(ops_probe "$ahead")" | jq -r '.sha // empty' 2>/dev/null)
    if [ -z "$force" ] && { [ -z "$asha" ] || ! git -C "$repo" merge-base --is-ancestor "$sha" "$asha"; }; then
      log refused gate "$(jq -nc --arg c "${svc}_ahead_of_$ahead" --arg s "${asha:-none}" '{code: $c, msg: ("serves " + $s)}')"
      say "refused: $sha12 is not $ahead's commit (${asha:-none}) or an ancestor of it: deploy $ahead first"
      exit 2
    fi
  fi

  # 3
  [ ! -r "$staging/deploy/ops.json" ] || tbl=$staging/deploy/ops.json  # (a commit from before the table: this one's)
  log staged
  notready() {  # notready <what is missing>: exit 3, logged, with the line that makes it ready
    log refused gate "$(jq -nc --arg m "$1" '{code: "not_prepared", msg: $m}')"
    say "not prepared: $1"
    say "prepare it first (slow; give it to the job manager): $(prepare_cmd)"
    exit 3
  }
  [ -d "$staging" ] || notready "no worktree $staging"
  venv=$(venv_dir "$staging" "$deploys") || notready "no uv.lock in $staging"
  [ -x "$venv/bin/python" ] || notready "no environment $venv"
  marker=$(tget .assets.marker)
  [ -z "$marker" ] || [ -e "$staging/$marker" ] || notready "no $marker in $staging"
  export UV_PROJECT_ENVIRONMENT=$venv UV_NO_SYNC=1  # every uv call below uses the prepared environment and never changes it
  # a release prepared before .hwc-ops existed (a rollback target) gets its tools now, from its own environment: a rollback is never refused for them
  [ -r "$staging/.hwc-ops/ops-lib.sh" ] || release_tools "$staging" || notready "no hwc tools in $staging, and its environment has none to copy"
  gate "$staging"
  if [ -n "$(dirty "$staging")" ]; then
    say "$staging is not clean (git status): it would serve a -dirty commit"
    git -C "$staging" status --short -- . ':(exclude).hwc-ops' | head -n 20
    exit 7
  fi

  # 4
  assets=none
  if [ -n "$marker" ]; then
    assets=kept
    fcmd=$(tget .assets.fresh_cmd)
    rc=0
    if [ -n "$fcmd" ]; then
      fresh=$(cd "$staging" || { echo "no staged checkout: $staging"; exit 2; }; eval "$fcmd" 2>&1) || rc=$?  # a failed cd is a crash (2), not a stale verdict
    fi
    case $rc in
      0) stale=; [ -z "$fresh" ] || [ "$fresh" = fresh ] || say "assets: $(printf '%s' "$fresh" | tr '\n' ' ')" ;;
      1) stale=${fresh:-"the freshness check exited 1 without output"} ;;  # a stale verdict with no words still refuses
      *)  # the judge crashed: not a stale product, so no rebuild; the deploy stops before the switch
        log refused gate "$(jq -nc --arg m "$fresh" --arg rc "$rc" '{code: "freshness_check_failed", msg: ("the freshness check exited " + $rc + ": " + $m)}')"
        say "the freshness check failed (exit $rc, not a stale product): fix it, then deploy again"
        printf '%s\n' "$fresh"
        exit 1 ;;
    esac
    if [ -n "$stale" ]; then
      log refused gate "$(jq -nc --arg m "$stale" '{code: "stale_assets", msg: $m}')"
      # --build-assets is the full rebuild (assets.build_cmd, an hour or more): say so, and send the reader to the stale lines first —
      # a product that costs minutes (one the judge names) is the prepare step's repair; the switch repairs nothing
      say "stale assets (the lines below name what): prepare again, '$(prepare_cmd)'; add --build-assets (the FULL rebuild '$(tget .assets.build_cmd)') only when a stale line asks for the whole set"
      printf '%s\n' "$stale"
      exit 4
    fi
  fi

  # 5
  # the environment service-host.sh gives this service (ops_service_env, the same reading, from the staged commit's table and hooks): the check
  # judges what the service will run with
  ccmd=$(tget .deploy.check_cmd)
  check=; rc=0
  if [ -n "$ccmd" ]; then
    check=$(hwc_ops=$tbl HWC_ROOT=$staging; cd "$staging" && { ops_service_env "$svc" "$state" || { echo "no environment for $svc: $state/env/$svc.env"; exit 78; }; } && eval "$ccmd")
    rc=$?
  fi
  checked=$(printf '%s' "$check" | jq -c . 2>/dev/null); checked=${checked:-null}  # jq exits 0 on empty input
  if [ "$rc" -ne 0 ]; then
    log refused check "$checked"
    say "the check failed (an environment that was not prepared fails here too: $(prepare_cmd)):"
    printf '%s\n' "$check"
    exit 5
  fi
  log checked check "$checked" assets "\"$assets\""

  # 6
  if [ -n "$prev_dir" ] && [ ! -d "$deploys/$prev_dir" ]; then
    log refused gate "$(jq -nc --arg d "$prev_dir" '{code: "no_rollback_target", msg: ($d + " is gone")}')"
    say "refused: $deploys/$prev_dir is gone: a failed switch could not be rolled back"
    exit 2
  fi

  # 7
  gate "$staging"
  ln -sfn "$slug-$sha12" "$deploys/$svc"
  if ! launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1; then
    say "$deploys/$svc -> $slug-$sha12; $label is not installed: hwc ops install $svc"
    exit 0
  fi
  launchctl kickstart -k "gui/$(id -u)/$label" || say "kickstart failed (launchd will retry)"

  # 8
  answers() {  # answers <sha12>: poll $url$probe until it reports <sha12> (POLL_S); 0 when it does, 1 at the deadline (no sha: 1 at once)
    [ -n "$1" ] || return 1
    until_t=$(( $(date +%s) + poll ))
    while :; do  # (asks at least once: a second that ticks over between the two date calls must not skip the poll)
      got=$(curl -sf -m 3 "$url$probe" | jq -r '.sha // empty' 2>/dev/null)
      [ "$got" = "$1" ] && return 0
      [ "$(date +%s)" -lt "$until_t" ] || return 1
      sleep 2
    done
  }
  restart_after() {  # restart_after <service> <sha12>: a service whose supervisor (launchd or a terminal loop) restarts it only when it exits
    # runs a deploy's code: end the process listening on its port and wait for the supervisor's new one to answer the sha
    rport=$(ops_svc "$1" port); rprobe=$(ops_probe "$1"); rurl=$(ops_url "$1")
    rpid=$(lsof -tnP -iTCP:"$rport" -sTCP:LISTEN 2>/dev/null | head -1)
    if [ -z "$rpid" ]; then say "$1: nothing listens on $rport (is its supervisor running?)"; log "$1" restarted false; return 0; fi
    kill "$rpid"
    until_t=$(( $(date +%s) + poll ))
    while :; do
      [ "$(curl -sf -m 3 "$rurl$rprobe" | jq -r '.sha // empty' 2>/dev/null)" = "$2" ] && { say "$1: restarted at $2"; log "$1" restarted true; return 0; }
      [ "$(date +%s)" -lt "$until_t" ] || break
      sleep 2
    done
    say "$1: not answering $2 within $poll s after its restart (see $state/logs/$1.out.log and $1.err.log)"; log "$1" restarted false
  }
  if answers "$sha12"; then
    tag="deploy/$(date -u +%Y%m%dT%H%M%SZ)-$sha12"  # the name a rollback takes
    if git -C "$repo" tag -a "$tag" -m "$svc: $sha12 (replaces ${prev:-nothing})" "$sha" && git -C "$repo" push -q origin "$tag"; then
      log live tag "\"$tag\""
      say "live: $url answers $sha12; tagged $tag"
    else
      log live tag '"none"'
      say "live: $url answers $sha12; the tag $tag was not made or pushed (git -C $repo push origin $tag)"
    fi
    lcmd=$(tget .deploy.live_cmd)
    if [ -n "$lcmd" ]; then  # the project's step once live (its launcher files, say): a failure is said and logged, the deploy stays live
      lout=$(cd "$staging" && eval "$lcmd" 2>&1); lrc=$?
      [ -z "$lout" ] || printf '%s\n' "$lout" | while IFS= read -r l; do say "$l"; done
      [ "$lrc" -eq 0 ] || { say "live_cmd exited $lrc: the deploy stays live (fix the step, then deploy again)"; log live_cmd rc "$lrc"; }
    fi
    after=$(ops_svc "$svc" post_deploy)
    [ -z "$after" ] || restart_after "$after" "$sha12"
    exit 0
  fi
  say "$url did not answer $sha12 within $poll s: rolling back to ${prev_dir:-nothing}"
  if [ -n "$prev_dir" ]; then
    ln -sfn "$prev_dir" "$deploys/$svc"
    launchctl kickstart -k "gui/$(id -u)/$label" || say "rollback: kickstart failed (launchd will retry)"
    if answers "$prev"; then  # the restored version is checked like the new one: a rollback is live only when it answers
      log rolled_back to "\"$prev_dir\"" live true
      say "rolled back: $url answers $prev (the previous version)"
      exit 6
    fi
    log rolled_back to "\"$prev_dir\"" live false
    say "rolled back to $prev_dir, but $url does not answer $prev either: nothing is serving"
    exit 8
  fi
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || say "rollback: $label was not loaded"
  say "no previous version: stopped $label (nothing to restore)"
  log rolled_back to '"none"' live false
  exit 6
fi
. "$here/deploy-prepare.sh"  # --prepare-only: what the switch above does not do; it ends in an exit
