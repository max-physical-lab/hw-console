# The launchd half of the supervisor seam (sourced by deploy.sh; the same names as sv-systemd.sh, so the switch reads one way). A unit is a label
# of this user's domain. A unit's plist is installed once by `hwc ops install`, so the switch only restarts it.
sv_ready() { launchctl print "gui/$(id -u)/$1" >/dev/null 2>&1; }  # can the switch restart it: it is loaded
sv_hold() { :; }                                                    # nothing stops before the link moves (kickstart -k replaces the process)
sv_start() { _sv_rc=0; for _sv in "$@"; do launchctl kickstart -k "gui/$(id -u)/$_sv" || _sv_rc=1; done; return $_sv_rc; }
sv_stop() { _sv_rc=0; for _sv in "$@"; do launchctl bootout "gui/$(id -u)/$_sv" 2>/dev/null || _sv_rc=1; done; return $_sv_rc; }
sv_active() { sv_ready "$1"; }
sv_enable() { :; }                                                  # RunAtLoad is the plist's
sv_pid() { launchctl print "gui/$(id -u)/$1" 2>/dev/null | sed -n 's/^[[:space:]]*pid = //p' | head -n 1; }
sv_port_pid() { lsof -tnP -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1; }
# The unit file is the release's: the switch installs what its template renders to before it restarts the label (kickstart re-reads nothing).
sv_unit() { echo "$HOME/Library/LaunchAgents/$1.plist"; }
sv_remove() { mv -f "$(sv_unit "$1")" "$2"; }                # sv_remove <label> <to>: the unit file of a stopped label, out of the way
sv_render() {  # sv_render <release dir> <label> <svc> <out>: the release's template, else the default unit of a shipped `hwc sim`
  _sv_t=$1/deploy/launchd/$2.plist.in                           # machine (hwc.json `sim`, no launch hook: service-host.sh serves it); 1: neither
  if [ ! -r "$_sv_t" ]; then
    [ ! -r "$1/deploy/hooks/launch.sh" ] && [ -r "$1/.hwc-ops/default.plist.in" ] && jq -e .sim "$1/hwc.json" >/dev/null 2>&1 || return 1
    _sv_t=$1/.hwc-ops/default.plist.in
  fi
  sed -e "s|@HOME@|$HOME|g" -e "s|@SVC@|$3|g" -e "s|@LABEL@|$2|g" -e "s|@DEPLOY@|${deploys:-}|g" -e "s|@STATE@|${state:-}|g" "$_sv_t" > "$4"
}
sv_load() {  # sv_load <label> <plist>: install it and (re)start the label from it
  launchctl bootout "gui/$(id -u)/$1" 2>/dev/null || :
  _sv_i=0  # bootout returns while the old process is still ending, and a bootstrap then fails (5: Input/output error)
  while [ "$_sv_i" -lt 60 ] && launchctl print "gui/$(id -u)/$1" >/dev/null 2>&1; do sleep 0.5; _sv_i=$((_sv_i + 1)); done
  mkdir -p "$HOME/Library/LaunchAgents" && cp "$2" "$(sv_unit "$1")" && chmod 644 "$(sv_unit "$1")" || return 1
  launchctl bootstrap "gui/$(id -u)" "$(sv_unit "$1")"
}
