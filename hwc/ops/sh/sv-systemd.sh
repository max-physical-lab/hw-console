# The systemd half of the supervisor seam (sourced by deploy.sh and install.sh; the same names as sv-launchd.sh). A unit is a system unit: a
# caller that is not root goes through `sudo -n` (hosts.<h>.sudo runs the whole switch as root instead). A release whose table has
# deploy.files_cmd installs its unit files itself; else the unit is rendered here and installed by the switch, as launchd's plist is.
_sv_su() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo -n "$@"; fi; }
sv_ready() { systemctl cat "$1" >/dev/null 2>&1; }  # can the switch start it: the host has the unit
sv_hold() {  # stop before files and the link change; a unit the host does not have yet is named on stderr and skipped
  _sv_su systemctl stop "$@" 2>/dev/null
  _sv_rc=0
  for _sv in "$@"; do
    case $(systemctl is-active "$_sv") in active | activating | deactivating | reloading) say "$_sv did not stop"; _sv_rc=1 ;; esac
  done
  return $_sv_rc
}
sv_start() {
  _sv_su systemctl daemon-reload
  _sv_su systemctl reset-failed "$@" 2>/dev/null
  _sv_rc=0
  for _sv in "$@"; do _sv_su systemctl start "$_sv" || _sv_rc=1; done
  return $_sv_rc
}
sv_stop() { _sv_su systemctl stop "$@"; }
sv_active() { systemctl is-active --quiet "$1"; }
sv_enable() { [ $# -eq 0 ] || _sv_su systemctl enable "$@"; }
sv_enabled() { systemctl is-enabled --quiet "$1"; }
sv_disable() { _sv_su systemctl disable "$@"; }
sv_pid() { systemctl show -P MainPID "$1"; }
sv_port_pid() { ss -tlnpH "sport = :$1" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1; }
sv_unit() { echo "$(hwc_env HOST_ROOT)/etc/systemd/system/${1%.service}.service"; }
sv_remove() { sv_disable "$1" 2>/dev/null; _sv_su mv -f "$(sv_unit "$1")" "$2" && _sv_su systemctl daemon-reload; }
sv_render() {  # sv_render <release dir> <label> <svc> <out>: the release's deploy/units/<label>.service.in, else the default one; 1: neither
  _sv_t=$1/deploy/units/${2%.service}.service.in
  if [ ! -r "$_sv_t" ]; then
    [ -z "$(jq -r '.deploy.files_cmd // empty' "$1/deploy/ops.json" 2>/dev/null)" ] || return 1
    _sv_t=$1/.hwc-ops/default.service.in
    [ -r "$_sv_t" ] || _sv_t=$HWC_OPS_SH/default.service.in
    [ -r "$_sv_t" ] || return 1
  fi
  # systemd would make a missing log file as root: the service's user owns it from the start
  mkdir -p "${state:?}/logs" && : >> "$state/logs/$3.out.log" && : >> "$state/logs/$3.err.log" || return 1
  sed -e "s|@USER@|${SUDO_USER:-$(id -un)}|g" -e "s|@HOME@|$HOME|g" -e "s|@SVC@|$3|g" -e "s|@LABEL@|$2|g" -e "s|@DEPLOY@|${deploys:-}|g" -e "s|@STATE@|$state|g" "$_sv_t" > "$4"
}
sv_load() {  # sv_load <label> <unit file>: install it, start it at boot, (re)start it from it
  _sv_su cp "$2" "$(sv_unit "$1")" && _sv_su chmod 644 "$(sv_unit "$1")" && _sv_su systemctl daemon-reload || return 1
  _sv_su systemctl enable "$1" && _sv_su systemctl reset-failed "$1" 2>/dev/null
  _sv_su systemctl restart "$1"
}
