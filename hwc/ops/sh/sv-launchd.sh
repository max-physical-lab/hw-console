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
