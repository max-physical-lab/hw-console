# The trial boot of a staged release as one service would run it (sourced by deploy.sh; not run): its assets judged read-only, deploy.check_cmd
# with the service's own environment, and (deploy.check_unit) its unit's command with --check. Nothing is installed or restarted. A prepare
# runs it and leaves a mark; the switch takes the mark in its place while what the trial judged is unchanged. The caller sets svc, label, link.
trial_render() {  # the service's env file (service-host.sh's) and the release's unit, rendered to <path>
  rendered=$1 has_unit=
  [ -r "$staging/deploy/hooks/launch.sh" ] || { mkdir -p "$state/env" && [ -e "$state/env/$svc.env" ] || : > "$state/env/$svc.env"; }
  ! sv_render "$staging" "$label" "$svc" "$rendered" || has_unit=1
}
trial_key() {  # what a trial judged: the release, the release serving now (it writes the state the trial read) and the service's settings
  printf '%s %s %s' "$sha12" "$(readlink "$deploys/$link" 2>/dev/null | sed 's|.*/||')" \
    "$(cat "$state/env/$svc.env" ${has_unit:+"$rendered"} 2>/dev/null | plat_sha256 | cut -c1-64)"
}
trial() {  # sets $assets and $checked; a release that fails ends the shell (1 the judge crashed, 4 stale, 5 check), logged as $refused
  assets=none
  if [ -n "$(tget .assets.marker)" ]; then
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
        log "$refused" gate "$(jq -nc --arg m "$fresh" --arg rc "$rc" '{code: "freshness_check_failed", msg: ("the freshness check exited " + $rc + ": " + $m)}')"
        say "the freshness check failed (exit $rc, not a stale product): fix it, then deploy again"
        printf '%s\n' "$fresh"
        exit 1 ;;
    esac
    if [ -n "$stale" ]; then
      log "$refused" gate "$(jq -nc --arg m "$stale" '{code: "stale_assets", msg: $m}')"
      # --build-assets is the full rebuild (assets.build_cmd, an hour or more): say so, and send the reader to the stale lines first —
      # a product that costs minutes (one the judge names) is the prepare step's repair; the switch repairs nothing
      say "stale assets (the lines below name what): prepare again, '$(prepare_cmd)'; add --build-assets (the FULL rebuild '$(tget .assets.build_cmd)') only when a stale line asks for the whole set"
      printf '%s\n' "$stale"
      exit 4
    fi
  fi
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
    log "$refused" check "$checked"
    say "the check failed (an environment that was not prepared fails here too: $(prepare_cmd)):"
    printf '%s\n' "$check"
    exit 5
  fi
  if [ -n "$has_unit" ] && [ "$supervisor" = launchd ] && [ "$(tget .deploy.check_unit)" = true ] &&
    ! uout=$(python3 -I "$here/unit-check.py" "$rendered" "$deploys/$link" "$staging" 2>&1); then
    log "$refused" check null
    say "the release cannot start as its unit runs it (nothing was changed):"
    printf '%s\n' "$uout" | tail -n 20
    exit 5
  fi
}
