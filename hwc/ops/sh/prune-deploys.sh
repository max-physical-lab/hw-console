#!/bin/sh
# hwc ops prune [<deploy dir>]: the releases a deploy leaves behind. Keeps every <deploys>/<service> symlink's target, the directories the
# table's deploy.legacy names (an older unit's rollback; $HWC_DEPLOY_LEGACY, joined by |, when deploy.sh passes them), the ones named in
# $HWC_DEPLOY_PROTECT (joined by |: the release a prepare has just made ready, which an old mtime must not get pruned), and the newest
# DEPLOY_KEEP (3) others: the last switches' rollback targets. The rest are git worktrees of the repo and go with `git worktree remove`.
# deploy.sh --prepare-only runs it (under deploy.lock, never in a switch): the one step that adds a release. One line per release removed (or refused) on stdout;
# exit 0 even when one cannot be removed (a deploy that went live does not fail on it).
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
keep=$(hwc_env DEPLOY_KEEP 3)
legacy=${HWC_DEPLOY_LEGACY:-$(jq -r '(.deploy.legacy // {}) | [.[]] | join("|")' "$hwc_ops")}
protect=${HWC_DEPLOY_PROTECT:-}
[ -d "$deploys" ] || exit 0
live=$(for l in "$deploys"/*; do [ -L "$l" ] && readlink "$l" | sed 's|.*/||'; done)
ls -dt "$deploys/$slug"-* 2>/dev/null | while IFS= read -r d; do
  name=${d##*/}
  [ -L "$d" ] && continue
  ops_has "$legacy" "$name" && continue
  ops_has "$protect" "$name" && continue
  printf '%s\n' "$live" | grep -qxF "$name" && continue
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
  rm -rf "$v" && echo "pruned ${v##*/}" || echo "could not remove $v"
done
exit 0
