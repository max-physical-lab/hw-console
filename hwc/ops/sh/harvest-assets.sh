#!/bin/sh
# hwc ops harvest <lane dir> <sha12>: take the build products of a lane run (a checkout whose assets.dirs were built) into the staged deploy
# <deploys>/<slug>-<sha12>, instead of rebuilding them (the table's assets.build_cmd: about an hour for a big project). An APFS clone (cp -c: no
# extra disk). Then the staged checkout judges them with its own code (assets.repair_cmd, else fresh_cmd: 0 fresh, 1 stale, else it crashed): a stale product
# is exit 4, and nothing is switched. Run it before the lane dir is removed. deploy.sh --prepare-only calls it for --assets-from; it may be run by itself too.
# Refuses a deploy a service runs now. The table: the staged commit's deploy/ops.json when it has one, else the running one.
set -u
tool=harvest
lane=${1:-} sha12=${2:-}
[ -n "$lane" ] && [ -n "$sha12" ] || { echo "usage: hwc ops harvest <lane dir> <sha12>" >&2; exit 64; }
here=$(cd "$(dirname "$0")" && pwd)
HWC_OPS_SH=$here
export HWC_OPS_SH
. "$here/plat.sh"  # plat_clone: cp -c on macOS, reflinks on Linux
ops_need || exit 78
_hwc_pfx=$(ops_prefix)
state=$(ops_state)
slug=$(ops_get .slug)
deploys=$(hwc_env DEPLOY_DIR "$(ops_path .deploy_dir)")
deploys=${deploys:-$HOME/deploy}
dest="$deploys/$slug-$sha12"
tbl=$hwc_ops
[ ! -r "$dest/deploy/ops.json" ] || tbl=$dest/deploy/ops.json
tget() { jq -r "$1 // empty" "$tbl"; }
marker=$(tget .assets.marker)
[ -n "$marker" ] || { echo "harvest: the ops table has no assets.marker" >&2; exit 78; }
[ -e "$lane/$marker" ] || { echo "harvest: $lane has no $marker" >&2; exit 2; }
[ -d "$dest" ] || { echo "harvest: $dest is not staged (deploy.sh makes it)" >&2; exit 2; }
for l in "$deploys"/*; do
  if [ -L "$l" ] && [ "$(readlink "$l" | sed 's|.*/||')" = "$slug-$sha12" ]; then
    echo "harvest: ${l##*/} runs $dest now: not replacing its assets under it" >&2
    exit 2
  fi
done
# -H: a lane dir's products may be links to another checkout's: clone the files, never the link
for d in $(tget '(.assets.dirs // []) | join(" ")'); do
  [ -d "$lane/$d" ] || continue
  rm -rf "${dest:?}/$d" && plat_clone -H "$lane/$d" "$dest/$(dirname "$d")/" || exit 1
done
# the freshness judgement is assets.repair_cmd's (else fresh_cmd's) alone: the prepare step's judge, which may repair a cheap staleness. Exit 1 there is a stale product (exit 4 here: rebuild);
# any other failure is the judge crashing, which is not a reason to rebuild for an hour (exit 1)
rc=0 fresh=
fcmd=$(tget .assets.repair_cmd); fcmd=${fcmd:-$(tget .assets.fresh_cmd)}
if [ -n "$fcmd" ]; then
  fresh=$(cd "$dest" || { echo "no staged checkout: $dest"; exit 2; }; eval "$fcmd" 2>&1) || rc=$?  # a failed cd is a crash (2), not a stale verdict
fi
case $rc in
  0) ;;
  1)
    echo "harvest: stale for $sha12 (the lines below name what; --build-assets is the FULL rebuild '$(tget .assets.build_cmd)': only when a line asks for the whole set):" >&2
    printf '%s\n' "${fresh:-the freshness check exited 1 without output}" >&2
    exit 4 ;;
  *)
    echo "harvest: the freshness check failed for $sha12 (exit $rc, not a stale product):" >&2
    printf '%s\n' "$fresh" >&2
    exit 1 ;;
esac
mkdir -p "$state"
jq -nc --arg utc "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg sha "$sha12" --arg from "$(cd "$lane" && pwd -P)" \
  '{utc: $utc, sha: $sha, phase: "harvested", assets: "harvested", from: $from}' >> "$state/deploy.log"
echo "harvest: $lane -> $dest (fresh)"
