#!/bin/sh
# hwc ops install <service|job> [--uninstall|status]: (re)load the unit under its host's supervisor (hosts.<h>.supervisor: launchd, this user's
# domain; systemd, sv-systemd.sh) from its template (sv_render: launchd deploy/launchd/<label>.plist.in, systemd deploy/units/<label>.service.in or
# hwc's default one). A service's label is the table's `label`; a job's is <launchd_prefix>.<job>. Idempotent: an installed unit equal to the
# rendering, running, is left alone. A service in deploy.gated passes the deploy gate first (the same one as deploy.sh: starting it starts a hub
# that owns a device). --uninstall stops it and moves the unit file to <state>/legacy/ (kept, not deleted). status prints whether the unit file
# is installed and whether it is loaded.
# The project's own steps are its deploy/hooks/install.sh, sourced with $svc, $action, $phase (uninstalled: after the stop; install:
# before the render), $state set; `exit N` in it stops this with N ($root: the checkout). Run on the unit's host from a checkout that has the template.
set -u
tool=install
svc=${1:-} action=${2:-install}
here=$(cd "$(dirname "$0")" && pwd)
HWC_OPS_SH=$here
export HWC_OPS_SH
. "$here/ops-lib.sh"
ops_need || exit 78
_hwc_pfx=$(ops_prefix)
names=$(ops_services) jobs=$(ops_jobs)
ops_has "$names|$jobs" "$svc" || { echo "usage: hwc ops install $names|$jobs [--uninstall|status]" >&2; exit 64; }
case $action in install | --uninstall | status) ;; *) echo "install: unknown option $action" >&2; exit 64 ;; esac
root=$(ops_root)
label=$(ops_svc "$svc" label)
[ -n "$label" ] || label=$(ops_get .launchd_prefix).$svc
state=$(ops_state)
deploys=$(hwc_env DEPLOY_DIR "$(ops_path .deploy_dir)") deploys=${deploys:-$HOME/deploy}
supervisor=$(jq -r --arg h "$(ops_svc "$svc" host)" '.hosts[$h].supervisor // "launchd"' "$hwc_ops")
. "$here/sv-$supervisor.sh"
dest=$(sv_unit "$label")
hook=$root/deploy/hooks/install.sh
phase=

if [ "$action" = status ]; then
  if [ -e "$dest" ]; then echo "installed: $dest"; else echo "installed: no"; fi
  if sv_active "$label"; then echo "loaded: yes"; else echo "loaded: no"; fi
  exit 0
fi

if [ "$action" = --uninstall ]; then
  sv_stop "$label" 2>/dev/null || true
  phase=uninstalled
  [ ! -r "$hook" ] || . "$hook"
  if [ -e "$dest" ]; then
    mkdir -p "$state/legacy"
    sv_remove "$label" "$state/legacy/${dest##*/}.$(date -u +%Y%m%d-%H%M%S)" || exit 1
  fi
  echo "install: $label unloaded; its unit file is in $state/legacy/"
  exit 0
fi

phase=install
[ ! -r "$hook" ] || . "$hook"
if ops_has "$(jq -r '(.deploy.gated // []) | join("|")' "$hwc_ops")" "$svc"; then
  gcmd=$(jq -r '.deploy.gate_cmd // empty' "$hwc_ops"); gcmd=${gcmd:-uv run --frozen hwc ops gate}
  (cd "$root" && HWC_OPS_FILE=$hwc_ops eval "$gcmd \"\$svc\"") || { echo "install: the deploy gate refuses $svc (above)" >&2; exit 2; }
fi
tmp=$(mktemp "${TMPDIR:-/tmp}/hwc-unit.XXXXXX")
trap 'rm -f "$tmp"' EXIT
mkdir -p "$state/logs"
sv_render "$root" "$label" "$svc" "$tmp" || { echo "install: no unit template for $label ($supervisor)" >&2; exit 1; }
if [ "$supervisor" = launchd ] && command -v plutil >/dev/null 2>&1; then  # (a host without plutil cannot load the plist anyway)
  plutil -lint "$tmp" >/dev/null || { echo "install: the rendered $label plist does not lint" >&2; exit 1; }
fi
if cmp -s "$tmp" "$dest" && sv_active "$label"; then
  echo "install: $label is installed and loaded as rendered: nothing to do"
  exit 0
fi
[ ! -e "$dest" ] || diff -u "$dest" "$tmp" || true
sv_load "$label" "$tmp" || { echo "install: $supervisor did not load $label" >&2; exit 1; }
echo "install: $label loaded ($dest)"
