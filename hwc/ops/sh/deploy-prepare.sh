# hwc ops deploy --prepare-only (sourced by deploy.sh, which has parsed the arguments and holds prepare.lock; not run).
# ---- --prepare-only -----------------------------------------------------------------------------------------------------------------------
# (its log lines are phases of their own, `preparing` `prepared` `prepare_refused` `tried` `trial_refused`: a reader that counts a deploy from `staged` to `live` skips them)
start_build() {  # deploy.build_cmd: needs only the release and its environment; finish_prepare waits for it
  bcmd=$(tget .deploy.build_cmd)
  [ -z "$bcmd" ] || { : > "$staging/.hwc-ops/unbuilt"; (cd "$staging" && eval "$bcmd") > "$state/logs/build-$sha12.log" 2>&1 < /dev/null & bpid=$!; }
}
trials() {  # the trial boot of each service this host runs a release of, side by side; a gated one is tried by its switch alone
  gated=$(tget '(.deploy.gated // []) | join("|")')
  for s in $(printf '%s' "$services" | tr '|' ' '); do
    [ "$(ops_svc "$s" host)" = "$(plat_machine)" ] && ! ops_has "$gated" "$s" || continue
    l=$(ops_svc "$s" link)
    [ -L "$deploys/${l:-$s}" ] || continue
    (
      svc=$s link=${l:-$s} label=$(ops_svc "$s" label) refused=trial_refused mark=$state/run/trial/$s
      mkdir -p "$state/run/trial" && rm -f -- "$mark" || exit 1
      trial_render "$state/run/trial/$s.unit"
      key=$(trial_key)
      trial
      printf '%s\n%s\n%s\n' "$key" "$assets" "$checked" > "$mark" && log tried
    ) &
  done
  wait  # a failed trial refuses nothing here: it left no mark, so the switch tries again, and refuses there while the old release serves
}
finish_prepare() {  # try, prune, say; ends in an exit
  if [ -n "$bpid" ] && ! wait "$bpid"; then
    log prepare_refused gate '{"code": "build_failed", "msg": "deploy.build_cmd failed"}'
    say "deploy.build_cmd failed: tail of $state/logs/build-$sha12.log:"
    tail -n 20 "$state/logs/build-$sha12.log"
    exit 1
  fi
  [ -z "$bpid" ] || { rm -f -- "$staging/.hwc-ops/unbuilt"; log built; }
  (export UV_NO_SYNC=1; trials)
  log prepared assets "\"$assets\""

  # the releases a prepare leaves behind. Never the one just prepared, never one a service runs (prune-deploys.sh); it holds deploy.lock for
  # the removal, so a switch is never racing it (a running switch: this prune is skipped, the next prepare's does it)
  HWC_DEPLOY_PROTECT="$slug-$sha12" HWC_DEPLOY_LEGACY=$(tget '(.deploy.legacy // {}) | [.[]] | join("|")') \
    $(plat_lockf_cmd "$here") -k -s -t 0 "$state/run/deploy.lock" sh "$here/prune-deploys.sh" "$deploys" | while IFS= read -r line; do say "$line"; done
  say "prepared $sha12 (assets: $assets); switch with: hwc ops deploy <service> $sha12"
  exit 0
}
bpid=
fetch_resolve
say "prepare $ref = $sha12"
for l in "$deploys"/*; do  # a sha a service runs is prepared by being run: nothing under a running release is touched
  if [ -L "$l" ] && [ "$(readlink "$l" | sed 's|.*/||')" = "$slug-$sha12" ]; then
    say "${l##*/} runs $sha12 now: already prepared"
    [ -z "$shipped" ] || { incoming=$(hwc_env INCOMING); rm -rf -- "${incoming:?}"; }
    exit 0
  fi
done
mkdir -p "$deploys"
if [ -n "$shipped" ]; then  # the files arrived: checked whole, then they take the release's name
  incoming=$(hwc_env INCOMING)
  (cd "$incoming" && plat_sha256 -c --status release.sha256) || { say "the release did not arrive whole (release.sha256)"; rm -rf -- "${incoming:?}"; exit 7; }
  rm -rf -- "${deploys:?}/${slug:?}-${sha12:?}"
  mv "$incoming" "$staging" || exit 1
  here=$staging/.hwc-ops  # these tools ran from the directory that just moved
  HWC_OPS_SH=$here
  tbl=$staging/deploy/ops.json HWC_OPS_FILE=$tbl hwc_ops=$tbl assets=shipped  # (ops-lib.sh reads hwc_ops, prune-deploys.sh HWC_OPS_FILE)
  sync_args=$(jq -r --arg h "$(plat_machine)" '.hosts[$h].sync // empty' "$tbl")
  if [ -n "$sync_args" ]; then  # this host installs for itself: <release>/.venv is the shared environment of its uv.lock (venv.sh)
    venv=$(venv_dir "$staging" "$deploys") || { say "no uv.lock in $staging"; exit 1; }
    uv=$(command -v uv) || uv=$HOME/.local/bin/uv
    (cd "$staging" && UV_PROJECT_ENVIRONMENT=$venv "$uv" sync --frozen --no-install-project -q $sync_args) ||
      { say "uv sync failed in $venv"; rm -rf -- "${staging:?}"; exit 1; }
    ln -sfn "$venv" "$staging/.venv"
  fi
  log synced
  : > "$staging/.hwc-ops/prepared"  # a prune leaves it for its switch
  mkdir -p "$state/logs"
  start_build
  finish_prepare
fi
if [ ! -d "$staging" ]; then
  git -C "$repo" worktree add -q --detach "$staging" "$sha" || { say "worktree add failed"; exit 1; }
fi
[ ! -r "$staging/deploy/ops.json" ] || tbl=$staging/deploy/ops.json  # (a commit from before the table: this one's)
venv=$(venv_dir "$staging" "$deploys") || { say "no uv.lock in $staging"; exit 1; }
export UV_PROJECT_ENVIRONMENT=$venv  # every uv call of this prepare (the sync, the judge, the build) uses the shared environment
log preparing
(cd "$staging" && uv sync --frozen -q) || { say "uv sync failed in $venv"; exit 1; }
log synced
if [ -n "$(dirty "$staging")" ]; then
  say "$staging is not clean (git status): it would serve a -dirty commit"
  git -C "$staging" status --short -- . ':(exclude).hwc-ops' | head -n 20
  exit 7
fi
release_tools "$staging" || exit 1  # the tools of the environment just synced, not of whatever runs this prepare
touch "$staging" "$staging/.hwc-ops/prepared"  # the newest release: a prune leaves it for its switch
start_build  # beside the assets

marker=$(tget .assets.marker)
assets=none
if [ -n "$marker" ]; then
  adirs=$(tget '(.assets.dirs // []) | join(" ")')
  if [ -n "$from" ]; then
    sh "$here/harvest-assets.sh" "$from" "$sha12"
    rc=$?
    if [ "$rc" -ne 0 ]; then
      log prepare_refused gate "$(jq -nc --arg f "$from" --argjson rc "$rc" '{code: "harvest_refused", msg: ("harvest-assets.sh " + $f + " exited " + ($rc | tostring))}')"
      exit "$rc"
    fi
    assets=harvested
  elif [ "$build" = 1 ]; then
    bcmd=$(tget .assets.build_cmd)
    [ -n "$bcmd" ] || { say "the table has no assets.build_cmd"; exit 64; }
    say "building: $bcmd (log: $state/logs/assets-$sha12.log)"
    log building
    if ! (cd "$staging" && sh -c "$bcmd" > "$state/logs/assets-$sha12.log" 2>&1 < /dev/null); then
      log prepare_refused gate "$(jq -nc '{code: "build_failed", msg: "assets.build_cmd failed"}')"
      say "the build failed: tail of $state/logs/assets-$sha12.log:"
      tail -n 20 "$state/logs/assets-$sha12.log"
      exit 1
    fi
    assets=built
  else
    assets=kept
    if [ ! -e "$staging/$marker" ]; then
      clone_from=$(tget '(.assets.clone_from // []) | join(" ")')
      for n in $clone_from; do
        if [ "$n" = '$svc' ]; then cands=$(printf '%s' "$services" | tr '|' ' '); else cands=$n; fi  # $svc: each service's running deploy in turn
        for c in $cands; do
          src=$deploys/$c
          [ -e "$src/$marker" ] || continue
          say "assets: an APFS clone of $(cd "$src" && pwd -P)"
          for d in $adirs; do
            [ -d "$src/$d" ] || continue
            plat_clone "$src/$d" "$staging/$(dirname "$d")/" || exit 1
          done
          assets=cloned
          break 2
        done
      done
    fi
  fi
  fcmd=$(tget .assets.repair_cmd); fcmd=${fcmd:-$(tget .assets.fresh_cmd)}
  rc=0
  if [ -n "$fcmd" ]; then
    fresh=$(cd "$staging" || { echo "no staged checkout: $staging"; exit 2; }; eval "$fcmd" 2>&1) || rc=$?  # a failed cd is a crash (2), not a stale verdict
  fi
  case $rc in
    0) [ -z "$fresh" ] || [ "$fresh" = fresh ] || say "assets: $(printf '%s' "$fresh" | tr '\n' ' ' | cut -c1-300)" ;;  # (a judge that repaired what it could says so)
    1)
      log prepare_refused gate "$(jq -nc --arg m "${fresh:-the freshness check exited 1 without output}" '{code: "stale_assets", msg: $m}')"
      say "stale assets (the lines below name what): --build-assets is the FULL rebuild '$(tget .assets.build_cmd)'; use it only when a stale line asks for the whole set, and get its estimate first"
      printf '%s\n' "${fresh:-the freshness check exited 1 without output}"
      exit 4 ;;
    *)  # the judge crashed: not a stale product, so no rebuild
      log prepare_refused gate "$(jq -nc --arg m "$fresh" --arg rc "$rc" '{code: "freshness_check_failed", msg: ("the freshness check exited " + $rc + ": " + $m)}')"
      say "the freshness check failed (exit $rc, not a stale product): fix it, then prepare again"
      printf '%s\n' "$fresh"
      exit 1 ;;
  esac
fi
finish_prepare
