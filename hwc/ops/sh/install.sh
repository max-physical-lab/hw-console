#!/bin/sh
# hwc ops install <service|job> [--uninstall|status]: (re)load the unit's launchd label in this user's launchd from its template
# (deploy/launchd/<label>.plist.in, @HOME@ and @SVC@ filled in). A service's label is the table's `label`; a job's is <launchd_prefix>.<job>.
# Idempotent: an installed plist equal to the rendering, loaded, is left alone. A service in deploy.gated passes the deploy gate first (the
# same one as deploy.sh: bootstrapping it starts a hub that owns a device). --uninstall boots it out and moves the plist to <state>/legacy/
# (kept, not deleted). status prints whether the plist is installed and whether launchd has it loaded.
# The project's own steps are its deploy/hooks/install.sh, sourced with $svc, $action, $phase (uninstalled: after the bootout; install:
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
domain=gui/$(id -u)
state=$(ops_state)
dest="$HOME/Library/LaunchAgents/$label.plist"
hook=$root/deploy/hooks/install.sh
phase=

if [ "$action" = status ]; then
  if [ -e "$dest" ]; then echo "installed: $dest"; else echo "installed: no"; fi
  if launchctl print "$domain/$label" >/dev/null 2>&1; then echo "loaded: yes"; else echo "loaded: no"; fi
  exit 0
fi

if [ "$action" = --uninstall ]; then
  launchctl bootout "$domain/$label" 2>/dev/null || true
  phase=uninstalled
  [ ! -r "$hook" ] || . "$hook"
  if [ -e "$dest" ]; then
    mkdir -p "$state/legacy"
    mv -f "$dest" "$state/legacy/$label.plist.$(date -u +%Y%m%d-%H%M%S)"
  fi
  echo "install: $label unloaded; its plist is in $state/legacy/"
  exit 0
fi

phase=install
[ ! -r "$hook" ] || . "$hook"
if ops_has "$(jq -r '(.deploy.gated // []) | join("|")' "$hwc_ops")" "$svc"; then
  gcmd=$(jq -r '.deploy.gate_cmd // empty' "$hwc_ops"); gcmd=${gcmd:-uv run --frozen hwc ops gate}
  (cd "$root" && HWC_OPS_FILE=$hwc_ops eval "$gcmd \"\$svc\"") || { echo "install: the deploy gate refuses $svc (above)" >&2; exit 2; }
fi
tmp=$(mktemp "${TMPDIR:-/tmp}/hwc-plist.XXXXXX")
trap 'rm -f "$tmp"' EXIT
sed -e "s|@HOME@|$HOME|g" -e "s|@SVC@|$svc|g" "$root/deploy/launchd/$label.plist.in" > "$tmp" || exit 1
if command -v plutil >/dev/null 2>&1; then  # launchd is macOS only: a host without plutil cannot load the plist anyway, so there is nothing to lint
  plutil -lint "$tmp" >/dev/null || { echo "install: the rendered $label plist does not lint" >&2; exit 1; }
else
  echo "install: no plutil on this host: $label is not linted (launchd is macOS only)" >&2
fi
if cmp -s "$tmp" "$dest" && launchctl print "$domain/$label" >/dev/null 2>&1; then
  echo "install: $label is installed and loaded as rendered: nothing to do"
  exit 0
fi
[ ! -e "$dest" ] || diff -u "$dest" "$tmp" || true
mkdir -p "$state/logs" "$HOME/Library/LaunchAgents"
launchctl bootout "$domain/$label" 2>/dev/null || true
cp "$tmp" "$dest"
chmod 644 "$dest"
launchctl bootstrap "$domain" "$dest" || { echo "install: launchctl bootstrap $label failed" >&2; exit 1; }
echo "install: $label loaded ($dest)"
