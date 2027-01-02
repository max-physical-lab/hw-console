#!/bin/sh
# hwc ops prune [<deploy dir>]: the releases a deploy leaves behind. Keeps every <deploys>/<service> symlink's target, each service's one to go back
# to (<deploys>/.previous-<service>, written by the switch), the directories the table's deploy.legacy names (an older unit's rollback;
# $HWC_DEPLOY_LEGACY, joined by |, when deploy.sh passes them), the ones named in $HWC_DEPLOY_PROTECT (joined by |), whatever a running process uses,
# the releases prepared after $HWC_DEPLOY_SINCE (a file: they wait for their switch), and the newest DEPLOY_KEEP (2) others. The rest go, with
# the shared environments no kept release names. A healthy switch runs it (SINCE the release just switched to, KEEP 0) and so does a prepare
# (under deploy.lock). One line per thing removed (or refused) on stdout; exit 0 even when one cannot be removed (a live deploy never fails on it).
set -u
tool=prune
here=$(cd "$(dirname "$0")" && pwd)
HWC_OPS_SH=$here
export HWC_OPS_SH
. "$here/ops-lib.sh"
. "$here/plat.sh"
. "$here/venv.sh"  # venv_dir: which shared environments the releases left in place name
ops_need || exit 78
_hwc_pfx=$(ops_prefix)
slug=$(ops_get .slug)
deploys=${1:-$(hwc_env DEPLOY_DIR "$(ops_path .deploy_dir)")}
deploys=${deploys:-$HOME/deploy}
keep=$(hwc_env DEPLOY_KEEP 2)
since=${HWC_DEPLOY_SINCE:-}
legacy=${HWC_DEPLOY_LEGACY:-$(jq -r '(.deploy.legacy // {}) | [.[]] | join("|")' "$hwc_ops")}
protect=${HWC_DEPLOY_PROTECT:-}
[ -d "$deploys" ] || exit 0
live=$(for l in "$deploys"/* "$deploys"/.previous-*; do [ -L "$l" ] && readlink "$l" | sed 's|.*/||'; done)
used=$(plat_used "$deploys")
ls -dt "$deploys/$slug"-* 2>/dev/null | while IFS= read -r d; do
  name=${d##*/}
  [ -L "$d" ] && continue
  ops_has "$legacy" "$name" && continue
  ops_has "$protect" "$name" && continue
  printf '%s\n' "$live" "$used" | grep -qxF "$name" && continue
  [ -n "$since" ] && [ "$d/.hwc-ops/prepared" -nt "$since" ] && continue
  echo "$d"
done | tail -n +"$((keep + 1))" | while IFS= read -r d; do
  repo=$(git -C "$d" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
  if [ -n "$repo" ] && git -C "$repo" worktree remove --force "$d"; then echo "pruned ${d##*/}"
  elif [ -f "$d/release.sha256" ] && rm -rf -- "${d:?}"; then echo "pruned ${d##*/}"  # a shipped release: files, not a worktree
  else echo "could not remove $d"; fi
done
# the shared environments (venv.sh) that no release left in place names: a release's is kept while the release is (a live one always is);
# any directory under the deploys dir counts (a legacy unit's directory too), not only the worktrees of this slug
names=$(for w in "$deploys"/*; do [ -d "$w" ] && [ ! -L "$w" ] && venv_dir "$w" "$deploys" 2>/dev/null; done)
for v in "$deploys"/venv-*; do
  [ -d "$v" ] || continue
  printf '%s\n' "$names" | grep -qxF "$v" && continue
  printf '%s\n' "$used" | grep -qxF "${v##*/}" && continue
  rm -rf "$v" && echo "pruned ${v##*/}" || echo "could not remove $v"
done
# a shipped release that never arrived whole
find "$deploys" -maxdepth 1 -name '.incoming-*' -mmin +1440 -exec rm -rf -- {} +
exit 0
