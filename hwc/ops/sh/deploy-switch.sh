# hwc ops deploy <service> <ref> (sourced by deploy.sh, which has parsed the arguments, holds deploy.lock and defines the helpers; not run).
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
