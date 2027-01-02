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
sv_plist() { echo "$HOME/Library/LaunchAgents/$1.plist"; }
sv_render() {  # sv_render <release dir> <label> <svc> <out>: the release's template, filled in; 1 when it ships none
  [ -r "$1/deploy/launchd/$2.plist.in" ] && sed -e "s|@HOME@|$HOME|g" -e "s|@SVC@|$3|g" "$1/deploy/launchd/$2.plist.in" > "$4"
}
sv_load() {  # sv_load <label> <plist>: install it and (re)start the label from it
  launchctl bootout "gui/$(id -u)/$1" 2>/dev/null || :
  _sv_i=0  # bootout returns while the old process is still ending, and a bootstrap then fails (5: Input/output error)
  while [ "$_sv_i" -lt 60 ] && launchctl print "gui/$(id -u)/$1" >/dev/null 2>&1; do sleep 0.5; _sv_i=$((_sv_i + 1)); done
  mkdir -p "$HOME/Library/LaunchAgents" && cp "$2" "$(sv_plist "$1")" && chmod 644 "$(sv_plist "$1")" || return 1
  launchctl bootstrap "gui/$(id -u)" "$(sv_plist "$1")"
}
