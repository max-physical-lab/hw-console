# hwc ops deploy when the table has `deploy.ship` (sourced by deploy.sh on the machine that has the repository; not run): the services' host
# builds and fetches nothing. The same three commands, run from any machine that reaches that host by ssh:
#   --prepare-only <sha|main>  the commit (origin/main or behind it) is packed: `git archive` of ship.paths, then ship.pack_cmd (run in that tree,
#                              $SHIP_REPO the checkout) adds what git does not hold and verifies it; COMMIT, the shell tools (.hwc-ops) and
#                              release.sha256 go with it over ssh; the host checks it and names it <deploys>/<slug>-<sha12>
#   <service> <sha|main>       the release's own deploy.sh switches on the host (a lost connection does not stop it); a live one is tagged here
#   status                     the host's answer, against HEAD here
hname=$(jq -r '[.hosts // {} | to_entries[] | select(.value.role == "primary") | .key][0] // empty' "$hwc_ops")
[ -z "$svc" ] || hname=$(ops_svc "$svc" host)
target=$(jq -r --arg h "$hname" '.hosts[$h].ssh // empty' "$hwc_ops")
[ -n "$target" ] || { echo "deploy: no ssh address for the host '$hname'" >&2; exit 78; }
sudo=; [ "$(jq -r --arg h "$hname" '.hosts[$h].sudo // false' "$hwc_ops")" != true ] || sudo='sudo -n '
remote() { ssh -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 "$target" "${sudo}sh -c $(q "$1")"; }
release_deploy() {  # release_deploy <release dir> <arguments…>: that release's deploy.sh, on the host
  _rd=$1; shift
  _cmd="HWC_SHIPPED=1 HWC_PLAT_MACHINE=$(q "$hname") HWC_OPS_FILE=$(q "$_rd/deploy/ops.json") sh $(q "$_rd/.hwc-ops/deploy.sh")"
  for _a in "$@"; do _cmd="$_cmd $(q "$_a")"; done
  printf '%s' "$_cmd"
}

if [ -n "$status" ]; then
  s=$(ops_services | cut -d'|' -f1); l=$(ops_svc "$s" link)
  head12=$(git -C "$repo" rev-parse --short=12 HEAD)
  cur=$deploys/${l:-$s}
  remote "[ -r $(q "$cur/.hwc-ops/deploy.sh") ] || { echo 'deploy: nothing deployed by this tool yet'; exit 1; }; $(release_deploy "$cur" status "$head12")"
  exit $?
fi

fetch_resolve
if [ "$prepare" = 1 ]; then
  git -C "$repo" merge-base --is-ancestor "$sha" origin/main || { say "refused: $sha12 is not on origin/main"; exit 2; }
  tree=$(mktemp -d "${TMPDIR:-/tmp}/$slug-ship.XXXXXX") || exit 1
  trap 'rm -rf -- "${tree:?}"' EXIT
  git -C "$repo" show "$sha:deploy/ops.json" > "$tree/.table" || { say "$sha12 has no deploy/ops.json: this tool cannot ship it"; exit 64; }
  tbl=$tree/.table
  paths=$(tget '(.deploy.ship.paths // []) | join(" ")')
  pack=$(tget .deploy.ship.pack_cmd)
  mkdir "$tree/release" || exit 1
  git -C "$repo" archive "$sha" -- $paths | tar -xf - -C "$tree/release" || { say "git archive failed"; exit 1; }
  if [ -n "$pack" ] && ! (cd "$tree/release" && SHIP_REPO=$repo eval "$pack"); then
    say "the pack step refused: $pack"
    exit 4
  fi
  echo "$sha" > "$tree/release/COMMIT"
  cp -R "$here" "$tree/release/.hwc-ops" || exit 1
  (cd "$tree/release" && find . -type f ! -name release.sha256 | LC_ALL=C sort | while IFS= read -r f; do plat_sha256 "$f"; done > release.sha256) || exit 1
  incoming=$deploys/.incoming-$sha12-$$
  COPYFILE_DISABLE=1 tar -C "$tree/release" -cf - . |
    remote "mkdir -p $(q "$incoming") && tar -xf - -C $(q "$incoming") && HWC_INCOMING=$(q "$incoming") $(release_deploy "$incoming" --prepare-only "$sha12")"
  exit $?
fi

staging=$deploys/$slug-$sha12
remote "[ -r $(q "$staging/.hwc-ops/deploy.sh") ]"
case $? in
  0) ;;
  1) say "not prepared: $hname has no $staging"; say "prepare it first: hwc ops deploy --prepare-only $sha12"; exit 3 ;;
  *) say "cannot reach $hname: nothing was changed"; exit 1 ;;
esac
if [ -n "$force" ]; then remote "$(release_deploy "$staging" "$svc" "$sha12" --force-human "$force")"
else remote "$(release_deploy "$staging" "$svc" "$sha12")"; fi
rc=$?
if [ "$rc" = 0 ]; then
  tag="deploy/$(date -u +%Y%m%dT%H%M%SZ)-$sha12"
  git -C "$repo" tag -a "$tag" -m "$svc: $sha12" "$sha" && git -C "$repo" push -q origin "$tag" && say "tagged $tag" || say "live, but the tag $tag was not made or pushed"
elif [ "$rc" = 255 ]; then
  say "the connection was lost: the switch goes on at $hname; read it with: hwc ops deploy status"
fi
exit $rc
