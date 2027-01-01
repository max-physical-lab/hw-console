# hwc ops deploy status [<sha>] (sourced by deploy.sh on the services' host; not run): what each service of this host runs, by its probe. With a
# sha: exit 1 unless every one of them runs it.
rc=0
for svc in $(ops_services | tr '|' ' '); do
  [ "$(ops_svc "$svc" host)" = "$m" ] || continue
  link=$(ops_svc "$svc" link); d=$deploys/${link:-$svc}
  pcmd=$(tget .deploy.probe_cmd)
  # (a shipped host: the probe that came with these tools reads the running release, which may not carry one)
  if [ -n "$pcmd" ]; then at=$d; [ -z "$shipped" ] || at=$(ops_root); got=$(cd "$at" && eval "$pcmd ''" | jq -r '.sha // empty')
  else got=$(curl -sf -m 3 "$(ops_url "$svc")$(ops_probe "$svc")" | jq -r '.sha // empty' 2>/dev/null); fi
  say "runs ${got:-unknown (no healthy answer)} ($(readlink "$d" 2>/dev/null || echo 'no release'))"
  { [ -n "$got" ] && { [ -z "$ref" ] || [ "$got" = "$ref" ]; }; } || rc=1
done
exit $rc
