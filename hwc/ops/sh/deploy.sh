#!/bin/sh
# hwc ops deploy <service> <sha|main> [--build-assets] [--assets-from <lane dir>] [--force-human '<reason>']
# On the service's host, from the main checkout: put commit <sha> (main: origin/main) behind the service's launchd label. Each sha is its own
# worktree, <deploys>/<slug>-<sha12>; the service's symlink <deploys>/<service> says which one runs, so a rollback is `deploy <service> <prev>`
# (the previous directory is kept). Every step is one line of <state>/deploy.log (JSONL). A live switch also makes the annotated tag
# deploy/<UTC>-<sha12> (pushed to origin): a rollback can name that tag as its <ref>. What is the project's lives in its ops table
# (deploy/ops.json: `deploy`, `assets`, the services' `not_ahead_of` and `post_deploy`), read from the staged commit when it has one.
#   0 one deploy at a time (lockf on <state>/run/deploy.lock)
#   1 fetch, resolve the sha                          (the service's host only: the services run there, not on this machine)
#   2 `not_ahead_of`: refused when the sha is neither the named service's commit (what it serves) nor an ancestor of it (real lags sim)
#   3 the worktree (reused if there), uv sync --frozen into the shared environment of its uv.lock (venv.sh); the gate (deploy.gated services: deploy.gate_cmd, default `hwc ops gate`); it must be
#     clean (a dirty one would serve a `-dirty` commit)
#   4 assets (when the table has `assets`): --assets-from (harvest-assets.sh), else an APFS clone of a running deploy's (assets.clone_from;
#     $svc is this service); stale -> exit 4 (rerun with --build-assets: assets.build_cmd in the background in the staged checkout; call
#     again when it is done). Judged by assets.fresh_cmd alone (0 fresh, 1 stale, else it crashed; it may repair a cheap staleness itself, in the staged checkout, and says so)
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
# Exit: 0 live (or staged, not installed) | 2 refused by the gate or no rollback target | 4 stale assets | 5 check failed | 6 rolled back |
#       7 dirty | 8 rolled back, but the previous version does not answer | 64 usage | 78 no table
# Knobs (HWC_<KEY> or <PREFIX>_<KEY>): STATE_DIR, DEPLOY_DIR (the table's deploy_dir, else ~/deploy), REPO (the main checkout), POLL_S.
set -u
tool=deploy
here=$(cd "$(dirname "$0")" && pwd)
HWC_OPS_SH=$here
export HWC_OPS_SH
. "$here/plat.sh"  # plat_lockf_cmd, plat_machine, plat_clone (and ops-lib.sh): the lock below runs before the rest of this file
. "$here/venv.sh"  # venv_dir: the release's shared environment (step 3)
ops_need || exit 78
_hwc_pfx=$(ops_prefix)
state=$(ops_state)
mkdir -p "$state/run" "$state/logs"
if [ -z "${HWC_DEPLOY_LOCKED:-}" ]; then  # 0: one at a time (-t 0: a second one says so at once instead of queueing)
  HWC_DEPLOY_LOCKED=1 exec $(plat_lockf_cmd "$here") -k -t 0 "$state/run/deploy.lock" sh "$0" "$@"
fi
svc=${1:-} ref=${2:-}
services=$(ops_services)
ops_has "$services" "$svc" || { echo "usage: hwc ops deploy $services <sha|main> [--build-assets] [--assets-from DIR] [--force-human REASON]" >&2; exit 64; }
[ -n "$ref" ] || { echo "deploy: which commit? <sha|main>" >&2; exit 64; }
shift 2
build=0 from= force=
while [ $# -gt 0 ]; do
  case $1 in
    --build-assets) build=1 ;;
    --assets-from) from=${2:?--assets-from <lane dir>}; shift ;;
    --force-human) force=${2:-}; [ -n "$force" ] || { echo "deploy: --force-human needs the reason" >&2; exit 64; }; shift ;;
    *) echo "deploy: unknown option $1" >&2; exit 64 ;;
  esac
  shift
done
host=$(ops_svc "$svc" host)
m=$(plat_machine)
[ "$m" = "$host" ] || { echo "deploy: $svc runs on $host, this is $m: run it there, from the main checkout" >&2; exit 64; }
slug=$(ops_get .slug)
deploys=$(hwc_env DEPLOY_DIR "$(ops_path .deploy_dir)")
deploys=${deploys:-$HOME/deploy}
repo=$(hwc_env REPO "$(ops_root)")
label=$(ops_svc "$svc" label)
probe=$(ops_probe "$svc")
url=$(ops_url "$svc")
poll=$(hwc_env POLL_S 90)
t0=$(date +%s)
who=agent
[ -z "$force" ] || who=human
tget() { jq -r "$1 // empty" "$tbl"; }  # the project's table, the staged commit's own once it is staged (below)
tbl=$hwc_ops
asset_flag=; [ "$build" = 1 ] && asset_flag=--assets
est=$(tget .deploy.estimate_cmd)  # the time to expect (best effort)
[ -z "$est" ] || (cd "$repo" && eval "$est") >&2 2>/dev/null || true
prev_dir=$(readlink "$deploys/$svc" 2>/dev/null | sed 's|.*/||')  # the version the switch replaces, by its directory
if [ -z "$prev_dir" ]; then  # the first deploy replaces the checkout an older unit ran, when there is one
  prev_dir=$(tget ".deploy.legacy.\"$svc\""); [ -d "$deploys/$prev_dir" ] || prev_dir=
fi
prev=
if [ -n "$prev_dir" ] && [ -d "$deploys/$prev_dir" ]; then prev=$(git -C "$deploys/$prev_dir" rev-parse --short=12 HEAD 2>/dev/null); fi
sha12=

log() {  # log <phase> [key json]...: one deploy.log line
  phase=$1; shift
  extra='{}'
  while [ $# -ge 2 ]; do extra=$(printf '%s' "$extra" | jq -c --arg k "$1" --argjson v "$2" '. + {($k): $v}'); shift 2; done
  jq -nc --arg utc "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg svc "$svc" --arg sha "$sha12" --arg prev "$prev" --arg phase "$phase" \
    --arg who "$who" --arg force "$force" --argjson el "$(( $(date +%s) - t0 ))" --argjson x "$extra" \
    '{utc: $utc, svc: $svc, sha: $sha, prev: $prev, phase: $phase, who: $who, force_reason: (if $force == "" then null else $force end), elapsed_s: $el} + $x' \
    >> "$state/deploy.log"
}
say() { echo "deploy[$svc]: $*"; }
gate() {  # gate <dir>: the gate in that checkout for the services that have one; 0 ok, else logs `refused` and exits 2
  ops_has "$(tget '(.deploy.gated // []) | join("|")')" "$svc" || return 0
  cmd=$(tget .deploy.gate_cmd); cmd=${cmd:-uv run --frozen hwc ops gate}
  out=$(cd "$1" && HWC_OPS_FILE=$tbl eval "$cmd \"\$svc\" \${force:+--force-human \"\$force\"}") && return 0
  why=$(printf '%s' "$out" | jq -c . 2>/dev/null); log refused gate "${why:-null}"  # no or bad output: null, never an empty --argjson
  say "refused by the gate: $out"
  exit 2
}

# 1
git -C "$repo" fetch -q origin || { say "git fetch failed"; exit 1; }
[ "$ref" = main ] && ref=origin/main
sha=$(git -C "$repo" rev-parse --verify -q "$ref^{commit}") || { say "no commit $ref"; exit 64; }
sha12=$(printf '%s' "$sha" | cut -c1-12)
staging="$deploys/$slug-$sha12"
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
mkdir -p "$deploys"
if [ ! -d "$staging" ]; then
  git -C "$repo" worktree add -q --detach "$staging" "$sha" || { say "worktree add failed"; exit 1; }
fi
[ ! -r "$staging/deploy/ops.json" ] || tbl=$staging/deploy/ops.json  # (a commit from before the table: this one's)
venv=$(venv_dir "$staging" "$deploys") || { say "no uv.lock in $staging"; exit 1; }
export UV_PROJECT_ENVIRONMENT=$venv  # every uv call of this deploy (the gate, the sync, the check, the assets) uses the shared environment
log staged
gate "$staging"
(cd "$staging" && uv sync --frozen -q) || { say "uv sync failed in $venv"; exit 1; }
if [ -n "$(git -C "$staging" status --porcelain)" ]; then
  say "$staging is not clean (git status): it would serve a -dirty commit"
  git -C "$staging" status --short | head -n 20
  exit 7
fi

# 4
marker=$(tget .assets.marker)
assets=none
if [ -n "$marker" ]; then
  adirs=$(tget '(.assets.dirs // []) | join(" ")')
  if [ -n "$from" ]; then
    sh "$here/harvest-assets.sh" "$from" "$sha12"
    rc=$?
    if [ "$rc" -ne 0 ]; then
      log refused gate "$(jq -nc --arg f "$from" --argjson rc "$rc" '{code: "harvest_refused", msg: ("harvest-assets.sh " + $f + " exited " + ($rc | tostring))}')"
      exit "$rc"
    fi
    assets=harvested
  elif [ "$build" = 1 ]; then
    bcmd=$(tget .assets.build_cmd)
    [ -n "$bcmd" ] || { say "the table has no assets.build_cmd"; exit 64; }
    log building
    say "$bcmd in the background: $state/logs/assets-$sha12.log; deploy again when it is done"
    (cd "$staging" && nohup sh -c "$bcmd" > "$state/logs/assets-$sha12.log" 2>&1 < /dev/null &)
    exit 0
  else
    assets=kept
    if [ ! -e "$staging/$marker" ]; then
      for n in $(tget '(.assets.clone_from // []) | join(" ")'); do
        [ "$n" != '$svc' ] || n=$svc
        src=$deploys/$n
        [ -e "$src/$marker" ] || continue
        say "assets: an APFS clone of $(cd "$src" && pwd -P)"
        for d in $adirs; do
          [ -d "$src/$d" ] || continue
          plat_clone "$src/$d" "$staging/$(dirname "$d")/" || exit 1
        done
        assets=cloned
        break
      done
    fi
  fi
  fcmd=$(tget .assets.fresh_cmd)
  rc=0
  if [ -n "$fcmd" ]; then
    fresh=$(cd "$staging" || { echo "no staged checkout: $staging"; exit 2; }; eval "$fcmd" 2>&1) || rc=$?  # a failed cd is a crash (2), not a stale verdict
  fi
  case $rc in
    0) stale=; [ -z "$fresh" ] || [ "$fresh" = fresh ] || say "assets: $(printf '%s' "$fresh" | tr '\n' ' ')" ;;  # (a judge that repaired what it could says so)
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
    # a product that costs minutes (one the judge names) has its own command; the judge repairs what is cheap by itself
    say "stale assets (the lines below name what): --build-assets runs the FULL rebuild '$(tget .assets.build_cmd)'; use it only when a stale line asks for the whole set, and get its estimate first"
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
  say "the check failed:"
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
  while [ "$(date +%s)" -lt "$until_t" ]; do
    got=$(curl -sf -m 3 "$url$probe" | jq -r '.sha // empty' 2>/dev/null)
    [ "$got" = "$1" ] && return 0
    sleep 2
  done
  return 1
}
restart_after() {  # restart_after <service> <sha12>: a service whose supervisor (launchd or a terminal loop) restarts it only when it exits
  # runs a deploy's code: end the process listening on its port and wait for the supervisor's new one to answer the sha
  rport=$(ops_svc "$1" port); rprobe=$(ops_probe "$1"); rurl=$(ops_url "$1")
  rpid=$(lsof -tnP -iTCP:"$rport" -sTCP:LISTEN 2>/dev/null | head -1)
  if [ -z "$rpid" ]; then say "$1: nothing listens on $rport (is its supervisor running?)"; log "$1" restarted false; return 0; fi
  kill "$rpid"
  until_t=$(( $(date +%s) + poll ))
  while [ "$(date +%s)" -lt "$until_t" ]; do
    [ "$(curl -sf -m 3 "$rurl$rprobe" | jq -r '.sha // empty' 2>/dev/null)" = "$2" ] && { say "$1: restarted at $2"; log "$1" restarted true; return 0; }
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
  HWC_DEPLOY_LEGACY=$(tget '(.deploy.legacy // {}) | [.[]] | join("|")') sh "$here/prune-deploys.sh" "$deploys" | while IFS= read -r line; do say "$line"; done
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
