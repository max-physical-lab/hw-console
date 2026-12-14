# Sourced (`. "$HWC_OPS_SH/remote-lib.sh"`, not run) by a project's remote-run tools: what a throwaway checkout on another Mac needs of its
# script. The caller sets $tool (its name, for warnings), HWC_OPS_SH and the ops table (HWC_OPS_FILE: hosts, slug, checkout_rel), and for
# remote_hold / remote_cleanup $id (<sha>-<pid>) and $run (the run worktree's path, ending in $id).
# The hosts: the ops table's `hosts` (the one table; no fallback here, or there would be two). Sets:
#   target_name  the Mac a run goes to: <PREFIX>_REMOTE (HWC_REMOTE), else the host whose role is `primary`; one of the table's hosts
#   target       its ssh address                 repo   the checkout under that Mac's $HOME (the table's checkout_rel)
#   slug         the table's slug: the locks are /tmp/<slug>-lock-<id>, the hold's fifo <slug>-hold.*
#   ops_ssh <host>  a host's ssh address         ssh_ [host] …   ssh with the batch options ($ssh_timeout, default 10 s, is the connect timeout)
#   q <string>   one shell word, quotes and all
[ -n "${HWC_OPS_SH:-}" ] && [ -r "$HWC_OPS_SH/ops-lib.sh" ] || { echo "${tool:-remote}: HWC_OPS_SH must name hwc/ops/sh (hwc path ops)" >&2; exit 2; }
. "$HWC_OPS_SH/ops-lib.sh"
ops_need || exit 2
_hwc_pfx=$(ops_prefix)
slug=$(ops_get .slug) repo=$(ops_get .checkout_rel)
ops_ssh() { jq -r --arg h "$1" '.hosts[$h].ssh // empty' "$hwc_ops"; }
target_name=$(hwc_env REMOTE "$(jq -r '[.hosts | to_entries[] | select(.value.role == "primary") | .key][0] // empty' "$hwc_ops")")
target=$(ops_ssh "$target_name")
if [ -z "$target" ]; then
  echo "${tool:-remote}: ${_hwc_pfx:+${_hwc_pfx}_}REMOTE is one of $(jq -r '.hosts | keys | join(" or ")' "$hwc_ops"), not '$target_name'" >&2
  exit 2
fi
# One connection per host and per run serves every call of that run: a run makes ~20 ssh calls, and a TCP+key handshake to a far
# node is ~0.65 s each (measured to a Tokyo-region node: 14 of the run's 28 s of setup). The master lingers 60 s after its last call. Not one
# for all the runs at once: sshd refuses sessions past its MaxSessions (10) on one connection, and 101 of 251 runs to one node in a day hit it.
[ -d "$HOME/.ssh" ] || mkdir -m 700 "$HOME/.ssh"
# A connection can die without a word (the far end gone, no FIN arrives): without a keepalive the call never returns. git's own ssh gets
# the same one, so a push to the target ends too (a caller's own GIT_SSH_COMMAND is kept).
_alive="-o ServerAliveInterval=30 -o ServerAliveCountMax=6"
_mux="$HOME/.ssh/hwc-%C.$$"  # the one connection per host and run (this shell's pid; ssh keeps the whole socket path under 104 bytes)
export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o BatchMode=yes -o ConnectTimeout=10 $_alive -o ControlMaster=no -o ControlPath='$_mux'}"
ssh_() {
  ssh -o BatchMode=yes -o ConnectTimeout="${ssh_timeout:-10}" $_alive \
    -o ControlMaster=auto -o ControlPath="$_mux" -o ControlPersist=60 "$@"
}
q() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }  # one shell word, quotes and all

# remote_hold: /tmp/<slug>-lock-$id stays locked on the target from now until this shell
# ends, however it ends. The lock lives in an ssh session whose stdin is a fifo
# only this shell (fd 9, and the children that inherit it) holds open: when they
# are all gone the session reads EOF and lockf lets go. The project's garbage collector
# reads the lock — a run is live from here to its cleanup, including the gaps between
# its ssh sessions (checkout, tar, copy-back) where no process has $run in its
# command line. Returns once the lock is held.
remote_hold() {
  _fifo=$(mktemp -u "${TMPDIR:-/tmp}/$slug-hold.XXXXXX") && mkfifo "$_fifo" || return 1
  : >"$_fifo.out"
  # No -k: lockf removes the lock file when the session ends.
  ssh_ "$target" "lockf /tmp/$slug-lock-$id sh -c 'echo held; exec cat >/dev/null'" <"$_fifo" >"$_fifo.out" &
  _holder=$!
  exec 9>"$_fifo"  # opens once the ssh above has opened its end
  rm -f "$_fifo"
  _i=0
  until grep -qx held "$_fifo.out"; do
    if ! kill -0 "$_holder" 2>/dev/null || [ "$_i" -ge 100 ]; then
      echo "$tool: could not lock /tmp/$slug-lock-$id on $target_name ($target_name down?)" >&2
      rm -f "$_fifo.out"
      return 1
    fi
    _i=$((_i + 1)); sleep 0.2
  done
  rm -f "$_fifo.out"
}

# remote_cleanup: stop the run's whole process group on the target (its ssh session:
# the children's command lines do not hold $run — pytest, lockf's; not the
# cleanup's own group, which holds it too), then remove its worktree and refs.
# The pattern ends at the run's path: a pid that is another's prefix is not
# matched. A group already gone is not a failure. ps pads a pgid with spaces
# (`ps -o pgid= -p 901` prints "  901"): stripped, or `kill -- -  901` fails.
# A failed cleanup says so (the project's garbage collector sweeps what it left).
_cleanup_sh=$(cat <<'SH'
run=$1 id=$2 repo=$3 rc=0
own=$(ps -o pgid= -p $$ | tr -d ' ')
for g in $(for p in $(pgrep -f "$run(/| |\$)"); do ps -o pgid= -p "$p"; done | tr -d ' ' | sort -u); do
  [ "$g" != "$own" ] || continue
  kill -- "-$g" 2>/dev/null || ! kill -s 0 -- "-$g" 2>/dev/null || rc=1
done
cd ~/"$repo" || exit 1
{ [ ! -e "$run" ] || git worktree remove --force "$run"; } || rc=1
git for-each-ref --format='%(refname)' "refs/runs/$id" | xargs -r -n1 git update-ref -d || rc=1  # -r: GNU xargs runs the command once on empty input (a run with no ref yet); BSD already skips
exit $rc
SH
)
remote_cleanup() {
  ssh_ "$target" "sh -c $(q "$_cleanup_sh") sh $(q "$run") $(q "$id") $(q "$repo")" >/dev/null 2>&1 \
    || echo "$tool: cleanup of $run / refs/runs/$id on $target_name failed ($target_name down?); the garbage collector sweeps it" >&2
}
