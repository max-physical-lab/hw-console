# The systemd half of the supervisor seam (sourced by deploy.sh; the same names as sv-launchd.sh). A unit is a system unit: the switch runs as
# root (hosts.<h>.sudo) and installs the release's unit files itself (deploy.files_cmd), so every unit is ready to start.
sv_ready() { :; }
sv_hold() {  # stop before files and the link change; a unit the host does not have yet is named on stderr and skipped
  systemctl stop "$@" 2>/dev/null
  _sv_rc=0
  for _sv in "$@"; do
    case $(systemctl is-active "$_sv") in active | activating | deactivating | reloading) say "$_sv did not stop"; _sv_rc=1 ;; esac
  done
  return $_sv_rc
}
sv_start() {
  systemctl daemon-reload
  systemctl reset-failed "$@" 2>/dev/null
  _sv_rc=0
  for _sv in "$@"; do systemctl start "$_sv" || _sv_rc=1; done
  return $_sv_rc
}
sv_stop() { systemctl stop "$@"; }
sv_active() { systemctl is-active --quiet "$1"; }
sv_enable() { [ $# -eq 0 ] || systemctl enable "$@"; }
sv_enabled() { systemctl is-enabled --quiet "$1"; }
sv_disable() { systemctl disable "$@"; }
sv_pid() { systemctl show -P MainPID "$1"; }
sv_port_pid() { ss -tlnpH "sport = :$1" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1; }
