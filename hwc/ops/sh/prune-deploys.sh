#!/bin/sh
# hwc ops prune [<deploy dir>]: the releases a deploy leaves behind. Keeps every <deploys>/<service> symlink's target, the directories the
# table's deploy.legacy names (an older unit's rollback; $HWC_DEPLOY_LEGACY, joined by |, when deploy.sh passes them), and the newest
# DEPLOY_KEEP (3) others: the last switches' rollback targets. The rest are git worktrees of the repo and go with `git worktree remove`.
# deploy.sh runs it after each switch that answers: the one step that adds a release. One line per release removed (or refused) on stdout;
# exit 0 even when one cannot be removed (a deploy that went live does not fail on it).
set -u
tool=prune
here=$(cd "$(dirname "$0")" && pwd)
HWC_OPS_SH=$here
export HWC_OPS_SH
. "$here/ops-lib.sh"
ops_need || exit 78
_hwc_pfx=$(ops_prefix)
slug=$(ops_get .slug)
deploys=${1:-$(hwc_env DEPLOY_DIR "$(ops_path .deploy_dir)")}
deploys=${deploys:-$HOME/deploy}
keep=$(hwc_env DEPLOY_KEEP 3)
legacy=${HWC_DEPLOY_LEGACY:-$(jq -r '(.deploy.legacy // {}) | [.[]] | join("|")' "$hwc_ops")}
[ -d "$deploys" ] || exit 0
live=$(for l in "$deploys"/*; do [ -L "$l" ] && readlink "$l" | sed 's|.*/||'; done)
ls -dt "$deploys/$slug"-* 2>/dev/null | while IFS= read -r d; do
  name=${d##*/}
  [ -L "$d" ] && continue
  ops_has "$legacy" "$name" && continue
  printf '%s\n' "$live" | grep -qxF "$name" && continue
  echo "$d"
done | tail -n +"$((keep + 1))" | while IFS= read -r d; do
  repo=$(git -C "$d" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
  if [ -n "$repo" ] && git -C "$repo" worktree remove --force "$d"; then echo "pruned ${d##*/}"; else echo "could not remove $d"; fi
done
exit 0
