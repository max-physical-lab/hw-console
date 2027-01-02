#!/bin/sh
# hwc ops remove <name>: take a machine off its hosts, from the machine's folder (or the folder above it). Per host of the table: each
# service and job is stopped and its unit file removed, the deploy folder is deleted (a deploy rebuilds it), the state folder is moved
# to ~/.hwc/removed/ (kept), and the host's lab list forgets the machine. The machine's folder here is not touched. A machine with a
# gated or a `real` service drives hardware and is refused.
set -u
tool=remove
here=$(cd "$(dirname "$0")" && pwd)
HWC_OPS_SH=$here
export HWC_OPS_SH
. "$here/ops-lib.sh"
ops_need || exit 78
name=${1:-} project=$(ops_get .project)
[ -n "$name" ] && [ "$name" = "$project" ] || { echo "usage: hwc ops remove $project   (the table here is of $project)" >&2; exit 64; }
[ "$(jq '((.deploy.gated // []) | length) > 0 or (.services | has("real"))' "$hwc_ops")" = false ] ||
  { echo "remove: $name has hardware (a gated or real service): not removed by this" >&2; exit 2; }
_hwc_pfx=$(ops_prefix)

on_host() {  # on_host <host name>: this machine has that host's services
  deploys=$(ops_path .deploy_dir) deploys=${deploys:-$HOME/deploy}
  state=$(ops_state)
  supervisor=$(jq -r --arg h "$1" '.hosts[$h].supervisor // "launchd"' "$hwc_ops")
  . "$here/sv-$supervisor.sh"
  kept=$HOME/.hwc/removed/$name-$(date -u +%Y%m%dT%H%M%SZ)
  mkdir -p "$kept" || return 1
  for label in $(jq -r --arg h "$1" '.launchd_prefix as $p | (.services | to_entries[] | select(.value.host == $h) | .value.label // empty),
      ((.jobs // {}) | keys[] | "\($p).\(.)")' "$hwc_ops"); do
    sv_stop "$label" 2>/dev/null || :
    [ ! -e "$(sv_unit "$label")" ] || sv_remove "$label" "$kept/$label.unit" || return 1
    echo "remove: $label stopped, its unit file moved to $kept/"
  done
  case $deploys in "$HOME"/?*/?*) rm -rf -- "$deploys" && echo "remove: $deploys deleted" ;;
    *) echo "remove: $deploys is not this machine's own folder (two deep under \$HOME): left alone" >&2 ;; esac
  [ ! -d "$state" ] || { mv "$state" "$kept/state" && echo "remove: state kept in $kept/state"; }
  lab=${HWC_LAB_FILE:-$HOME/.hwc/lab.json}
  if [ -r "$lab" ]; then
    jq --arg id "$name" '.machines |= map(select(.id != $id))' "$lab" > "$lab.$$" && mv "$lab.$$" "$lab" && echo "remove: $name is off the console's list"
  fi
}

if [ -n "${HWC_REMOVE_HOST:-}" ]; then on_host "$HWC_REMOVE_HOST"; exit; fi
rc=0
for h in $(jq -r '[.services[].host] | unique | .[]' "$hwc_ops"); do
  target=$(jq -r --arg h "$h" '.hosts[$h].ssh // empty' "$hwc_ops")
  if [ -z "$target" ]; then on_host "$h" || rc=$?; continue; fi
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/hwc-remove.XXXXXX") || exit 1
  cp -R "$here/." "$tmp/" && cp "$hwc_ops" "$tmp/ops.json" || exit 1
  there="HWC_REMOVE_HOST=$(q "$h") HWC_OPS_FILE=\"\$d/ops.json\" sh \"\$d/remove.sh\" $(q "$name")"
  sudo=; [ "$(jq -r --arg h "$h" '.hosts[$h].sudo // false' "$hwc_ops")" != true ] || sudo='sudo -n '
  COPYFILE_DISABLE=1 tar --no-xattrs -C "$tmp" -cf - . | ssh -o BatchMode=yes -o ConnectTimeout=10 "$target" \
    "${sudo}sh -c $(q "d=\$(mktemp -d) || exit 1; tar -xf - -C \"\$d\" && $there; rc=\$?; rm -rf -- \"\$d\"; exit \$rc")" || rc=$?
  rm -rf -- "$tmp"
done
exit $rc
