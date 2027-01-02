# hwc ops deploy when the table has `deploy.ship` (sourced by deploy.sh on the machine that has the repository; not run): the services' hosts
# build nothing (a host with `sync` installs its own Python environment from the release's uv.lock). The same three commands, run from any machine that reaches them by ssh (prepare and status go to every host a
# service runs on, a switch to its service's; a host may set its own `deploy_dir` and `state_dir`):
#   --prepare-only <sha|main>  the commit (one a pushed branch holds) is packed: `git archive` of ship.paths, then ship.pack_cmd (run in that tree,
#                              $SHIP_REPO the checkout, $SHIP_SHA the commit) adds what git does not hold and verifies it; COMMIT, the shell tools (.hwc-ops) and
#                              release.sha256 go with it over ssh (only the files the host lacks: shipstore.py); the host checks it and names it <deploys>/<slug>-<sha12>
#   <service> <sha|main>       the release's own deploy.sh switches on the host (a lost connection does not stop it); a live one is tagged here
#   status                     the host's answer, against HEAD here: this checkout's tools and hooks are sent to a temporary directory and removed
hosts=$(jq -r '(.deploy.ship.hosts // [.services[] | select(.label) | .host] | unique) | .[]' "$hwc_ops")  # deploy.ship.hosts, else every host a service runs on
at_host() {  # at_host <name>: aim `remote` at that host; its own deploy_dir and state_dir when the table gives it one
  hname=$1
  target=$(jq -r --arg h "$hname" '.hosts[$h].ssh // empty' "$hwc_ops")
  [ -n "$target" ] || { echo "deploy: no ssh address for the host '$hname'" >&2; exit 78; }
  sudo=; [ "$(jq -r --arg h "$hname" '.hosts[$h].sudo // false' "$hwc_ops")" != true ] || sudo='sudo -n '
  hdeploys=$(jq -r --arg h "$hname" '.hosts[$h].deploy_dir // empty' "$hwc_ops")
  hstate=$(jq -r --arg h "$hname" '.hosts[$h].state_dir // empty' "$hwc_ops")
  dirs=
  [ -z "$hdeploys" ] || dirs="HWC_DEPLOY_DIR=$(q "$hdeploys") "
  [ -z "$hstate" ] || dirs="${dirs}HWC_STATE_DIR=$(q "$hstate") "
  [ -n "$hdeploys" ] || hdeploys=$(host_deploys) || { echo "deploy: cannot reach $hname: nothing was changed" >&2; exit 1; }
}
host_deploys() {  # the table's deploy_dir as the host reads it: its ~ is that account's home, not the one here (a Linux host beside a Mac)
  _hd=$(hwc_env DEPLOY_DIR "$(ops_get .deploy_dir)")
  _hd=${_hd:-\~/deploy}
  case $_hd in
    "~" | "~/"*) _home=$(remote 'printf %s "$HOME"' </dev/null) && [ -n "$_home" ] || return 1; printf %s "$_home${_hd#"~"}" ;;
    *) printf %s "$_hd" ;;
  esac
}
remote() { ssh -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 "$target" "${sudo}sh -c $(q "$1")"; }
bake_ip() {  # bake_ip <ops.json to send>: an address the table leaves to ssh's config is written into it (the host binds that ip)
  [ -z "$(jq -r --arg h "$hname" '.hosts[$h].ip // empty' "$1")" ] || return 0
  ip=$(hwc_ops=$1 ops_host_ip "$hname")
  [ -n "$ip" ] || { say "no address for $hname: give '$target' a numeric HostName in ~/.ssh/config"; exit 78; }
  jq --arg h "$hname" --arg ip "$ip" '.hosts[$h].ip = $ip' "$1" >"$1.ip" && mv "$1.ip" "$1"
}
release_deploy() {  # release_deploy <release dir> <arguments…>: that release's deploy.sh, on the host
  _rd=$1; shift
  _cmd="${dirs}HWC_SHIPPED=1 HWC_PLAT_MACHINE=$(q "$hname") HWC_OPS_FILE=$(q "$_rd/deploy/ops.json") sh $(q "$_rd/.hwc-ops/deploy.sh")"
  for _a in "$@"; do _cmd="$_cmd $(q "$_a")"; done
  printf '%s' "$_cmd"
}

if [ -n "$status" ]; then  # this checkout's tools and hooks read whatever runs there, whichever tool installed it; nothing is left behind
  head=$(git -C "$repo" rev-parse HEAD)
  tree=$(mktemp -d "${TMPDIR:-/tmp}/$slug-status.XXXXXX") || exit 1
  trap 'rm -rf -- "${tree:?}"' EXIT
  git -C "$repo" archive -o "$tree/commit.tar" "$head" -- deploy && mkdir "$tree/tools" && tar -xf "$tree/commit.tar" -C "$tree/tools" &&
    cp -R "$here" "$tree/tools/.hwc-ops" || { say "cannot pack the status tools"; exit 1; }
  want=$head  # the commit the services are compared with: the one named, else HEAD
  [ -z "$ref" ] || want=$(git -C "$repo" rev-parse -q --verify "$ref^{commit}") || { say "no such commit: $ref"; exit 64; }
  rc=0
  for h in $hosts; do
    at_host "$h"
    bake_ip "$tree/tools/deploy/ops.json" || exit 1
    there="${dirs}HWC_SHIPPED=1 HWC_PLAT_MACHINE=$(q "$hname") HWC_OPS_FILE=\"\$d/deploy/ops.json\" sh \"\$d/.hwc-ops/deploy.sh\" status $(printf '%s' "$want" | cut -c1-12)"
    COPYFILE_DISABLE=1 tar --no-xattrs -C "$tree/tools" -cf - . | remote "d=\$(mktemp -d) || exit 1; trap 'rm -rf -- \"\${d:?}\"' EXIT; tar -xf - -C \"\$d\" && $there" || rc=$?
  done
  exit $rc
fi

fetch_resolve
if [ "$prepare" = 1 ]; then
  if [ -n "$only" ]; then
    printf '%s\n' $hosts | grep -qxF -- "$only" || { say "no host '$only' to prepare: $(echo $hosts)"; exit 64; }
    hosts=$only
  fi
  ! git -C "$repo" remote get-url origin >/dev/null 2>&1 || [ -n "$(git -C "$repo" branch -r --contains "$sha")" ] || { say "refused: $sha12 is on no pushed branch"; exit 2; }
  work=$(mktemp -d "${TMPDIR:-/tmp}/$slug-ship.XXXXXX") || exit 1
  trap 'rm -rf -- "${work:?}"' EXIT
  git -C "$repo" show "$sha:deploy/ops.json" > "$work/.table" || { say "$sha12 has no deploy/ops.json: this tool cannot ship it"; exit 64; }
  tbl=$work/.table
  paths=$(tget '(.deploy.ship.paths // []) | join(" ")')
  pack=$(tget .deploy.ship.pack_cmd)
  git -C "$repo" archive -o "$work/commit.tar" "$sha" -- $paths || { say "git archive failed"; exit 1; }
  for h in $hosts; do  # packed once per host: what the pack step adds may be the host's own (wheels), $SHIP_HOST names it
    at_host "$h"
    tree=$work/$h
    mkdir -p "$tree" && tar -xf "$work/commit.tar" -C "$tree" || { say "git archive failed"; exit 1; }
    if [ -n "$pack" ] && ! (cd "$tree" && SHIP_REPO=$repo SHIP_HOST=$h SHIP_SHA=$sha && export SHIP_REPO SHIP_HOST SHIP_SHA && eval "$pack"); then
      say "the pack step refused: $pack"
      exit 4
    fi
    say "packed for $hname: $(( $(date +%s) - t0 )) s"
    bake_ip "$tree/deploy/ops.json" || exit 1
    echo "$sha" > "$tree/COMMIT"
    cp -R "$here" "$tree/.hwc-ops" || exit 1
    incoming=$hdeploys/.incoming-$sha12-$$ store=$hdeploys/.store
    remote "mkdir -p $(q "$store") && ls $(q "$store")" > "$work/.have" || { say "cannot reach $hname: nothing was changed"; exit 1; }
    python3 -I "$here/shipstore.py" pack "$tree" "$work/.have" |
      remote "mkdir -p $(q "$incoming/.ship") && tar -xzf - -C $(q "$incoming/.ship") && python3 -I $(q "$incoming/.ship/shipstore.py") assemble $(q "$incoming") $(q "$store") && HWC_INCOMING=$(q "$incoming") $(release_deploy "$incoming" --prepare-only "$sha12")" || exit $?
  done
  exit 0
fi

at_host "$(ops_svc "$svc" host)"
staging=$hdeploys/$slug-$sha12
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
  git -C "$repo" tag -a "$tag" -m "$svc: $sha12" "$sha" && { ! git -C "$repo" remote get-url origin >/dev/null 2>&1 || git -C "$repo" push -q origin "$tag"; } && say "tagged $tag" || say "live, but the tag $tag was not made or pushed"
elif [ "$rc" = 255 ]; then
  say "the connection was lost: the switch goes on at $hname; read it with: hwc ops deploy status"
fi
exit $rc
