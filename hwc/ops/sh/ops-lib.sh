# Sourced (`. "$HWC_OPS_SH/ops-lib.sh"`, not run) by every shell tool of hwc.ops: the project's ops table (deploy/ops.json, hwc.ops/1,
# hwc/ops/config.py) and its environment variables, read the one way. Needs jq only where it reads the table; sourcing costs nothing.
#   The table: $HWC_OPS_FILE, else $HWC_ROOT/deploy/ops.json when that exists, else none. A HWC_OPS_FILE that does not read (or no jq to
#   read it with) is exit 78 at once, never a silent fallback to defaults: a tool that guessed the table would act on the wrong machine.
#   ops_need                  0 when a table is read; else a line on stderr and status 78 (callers: `ops_need || exit 78`)
#   ops_get <jq path>         the value, or nothing (`ops_get .slug`); strings unquoted
#   q <string>                one shell word, quotes and all
#   ops_root                  the project's checkout: $HWC_ROOT, else the parent of the table's directory
#   ops_prefix                the environment prefix (HWC_ENV_PREFIX, else the table's env_prefix, else its slug upper-cased)
#   hwc_env <KEY> [DEFAULT]   HWC_<KEY>, else <PREFIX>_<KEY>, else DEFAULT; an empty variable is unset
#   ops_path <jq path>        a path value with a leading ~ made $HOME (a launchd plist does not expand it)
#   ops_state                 the deployed services' state directory: <PREFIX>_STATE_DIR (HWC_STATE_DIR first), else the table's
#                             state_dir, else $HOME/<slug>-state
#   ops_services              the services with a launchd label, joined by |      ops_jobs   the table's jobs (launchd, no port), joined by |
#   ops_probe <svc>           the path that answers the service's sha (its `probe`, default /api/deploy)
#   ops_svc <svc> <key>       a service's field                    ops_host_ip <host>   a host's tailnet ip (endpoints.host_ip; empty: unknown here)
#   ops_url <svc>             http://<bind address>:<port>: loopback is 127.0.0.1, tailnet is its host's ip
#   ops_has <|-list> <name>   is <name> one of them (a name holding a | never is)
#   ops_service_env <svc> <state>   the environment a service runs with (below)
# One reading of the environment for every tool, so a service and the deploy's check see the same: ops_service_env drops the caller's
# <PREFIX>_* variables (launchd gives a service none), sources <state>/env/<svc>.env (stdout discarded: a stray echo must not become part
# of a value), sets <PREFIX>_STATE_DIR (the service's state_subdir under <state>, else <state>), <PREFIX>_SERVICE, then sources the project's own deploy/hooks/env.sh when it has one. A build cache the caller's shell moved onto
# a removable volume is dropped too: a service never depends on a removable disk (camd's `uv run` blocked 3 h on a permission prompt nobody
# could click, with no listener and nothing in the log). Status 78 when the env file or the table cannot be read.
hwc_ops=${HWC_OPS_FILE:-}
if [ -z "$hwc_ops" ] && [ -n "${HWC_ROOT:-}" ] && [ -r "$HWC_ROOT/deploy/ops.json" ]; then hwc_ops=$HWC_ROOT/deploy/ops.json; fi
if [ -n "${HWC_OPS_FILE:-}" ]; then
  command -v jq >/dev/null 2>&1 && [ -r "$HWC_OPS_FILE" ] || { echo "${tool:-hwc}: needs jq and the ops table HWC_OPS_FILE=$HWC_OPS_FILE (readable)" >&2; exit 78; }
fi
ops_need() {
  { [ -n "$hwc_ops" ] && [ -r "$hwc_ops" ] && command -v jq >/dev/null 2>&1; } || { echo "${tool:-hwc}: needs jq and the ops table (HWC_OPS_FILE, or deploy/ops.json under HWC_ROOT)" >&2; return 78; }
}
q() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
ops_get() { jq -r "$1 // empty" "$hwc_ops"; }
ops_root() { if [ -n "${HWC_ROOT:-}" ]; then echo "$HWC_ROOT"; else (cd "$(dirname "$hwc_ops")/.." && pwd); fi; }
ops_prefix() {
  if [ -n "${HWC_ENV_PREFIX:-}" ]; then echo "$HWC_ENV_PREFIX"; return; fi
  [ -n "$hwc_ops" ] && [ -r "$hwc_ops" ] || return 0
  jq -r '.env_prefix // (.slug // "" | ascii_upcase | gsub("-"; "_"))' "$hwc_ops"
}
hwc_env() {
  eval "_hwc_v=\${HWC_$1:-}"
  if [ -z "$_hwc_v" ]; then
    _hwc_p=${_hwc_pfx-$(ops_prefix)}  # the prefix is read once per process when the caller sets _hwc_pfx; else per call
    [ -z "$_hwc_p" ] || eval "_hwc_v=\${${_hwc_p}_$1:-}"
  fi
  printf '%s' "${_hwc_v:-${2:-}}"
}
ops_path() { _hwc_v=$(ops_get "$1"); case $_hwc_v in "~"|"~/"*) _hwc_v=$HOME${_hwc_v#"~"} ;; esac; printf '%s' "$_hwc_v"; }
ops_state() {
  _hwc_v=$(hwc_env STATE_DIR)
  case $_hwc_v in "~"|"~/"*) _hwc_v=$HOME${_hwc_v#"~"} ;; esac
  [ -n "$_hwc_v" ] || _hwc_v=$(ops_path .state_dir)
  [ -n "$_hwc_v" ] || _hwc_v=$HOME/$(ops_get .slug)-state
  printf '%s' "$_hwc_v"
}
ops_services() { jq -r '[.services | to_entries[] | select(.value.label) | .key] | join("|")' "$hwc_ops"; }
ops_jobs() { jq -r '[(.jobs // {}) | to_entries[] | .key] | join("|")' "$hwc_ops"; }
ops_probe() { jq -r --arg s "$1" '.services[$s].probe // "/api/deploy"' "$hwc_ops"; }
ops_svc() { jq -r --arg s "$1" --arg k "$2" '.services[$s][$k] // empty' "$hwc_ops"; }
ops_host_ip() {  # the table's `ip`, else the numeric HostName ssh's config gives its `ssh`
  _hwc_ip=$(jq -r --arg h "$1" '.hosts[$h].ip // empty' "$hwc_ops")
  if [ -z "$_hwc_ip" ]; then
    _hwc_at=$(jq -r --arg h "$1" '.hosts[$h].ssh // empty' "$hwc_ops")
    [ -z "$_hwc_at" ] || _hwc_ip=$(ssh -G "$_hwc_at" 2>/dev/null | awk '$1 == "hostname" {print $2}')
    case $_hwc_ip in *[!0-9a-f.:]*) _hwc_ip= ;; *.*.*.* | *:*) ;; *) _hwc_ip= ;; esac
  fi
  printf '%s' "$_hwc_ip"
}
ops_url() {  # status 1 and a line on stderr when the service's host has no address here
  [ -n "$(ops_svc "$1" port)" ] || return 0
  _hwc_u=127.0.0.1
  [ "$(ops_svc "$1" bind)" = loopback ] || _hwc_u=$(ops_host_ip "$(ops_svc "$1" host)")
  [ -n "$_hwc_u" ] || { echo "${tool:-hwc}: no address for the host of $1: give its ssh name a numeric HostName in ~/.ssh/config" >&2; return 1; }
  printf 'http://%s:%s\n' "$_hwc_u" "$(ops_svc "$1" port)"
}
ops_has() { case $2 in '' | *'|'*) return 1 ;; esac; case "|$1|" in *"|$2|"*) return 0 ;; esac; return 1; }
ops_service_env() {
  _hwc_pfx=$(ops_prefix)
  [ -n "$_hwc_pfx" ] || { echo "${tool:-hwc}: the ops table has no env_prefix or slug" >&2; return 78; }
  [ -z "$_hwc_pfx" ] || for _hwc_v in $(env | sed -n "s/^\\(${_hwc_pfx}_[A-Za-z0-9_]*\\)=.*/\\1/p"); do unset "$_hwc_v"; done
  for _hwc_v in UV_CACHE_DIR PIP_CACHE_DIR npm_config_cache npm_config_store_dir GOMODCACHE HOMEBREW_CACHE; do
    eval "_hwc_d=\${$_hwc_v:-}"
    case $_hwc_d in /Volumes/*) unset "$_hwc_v" ;; esac
  done
  _hwc_file="$2/env/$1.env"
  [ -r "$_hwc_file" ] || return 78
  set -a
  . "$_hwc_file" >/dev/null || { set +a; return 78; }
  set +a
  _hwc_sub=$(ops_svc "$1" state_subdir)
  _hwc_dir=$2${_hwc_sub:+/$_hwc_sub}
  eval "${_hwc_pfx}_STATE_DIR=\$_hwc_dir ${_hwc_pfx}_SERVICE=\$1; export ${_hwc_pfx}_STATE_DIR ${_hwc_pfx}_SERVICE"
  _hwc_hook=$(ops_root)/deploy/hooks/env.sh
  [ ! -r "$_hwc_hook" ] || { svc=$1 state=$2; . "$_hwc_hook"; }
}
# ops_volume_why: backup.volume.sentinel (BACKUP_VOLUME_SENTINEL replaces it) names a JSON file at the root of the drive ({"volume_uuid": "…"}, written when the volume was claimed).
# Status 0 when the drive is that volume (or no sentinel is named); else 1 with the reason on stdout. A mount point's folder can exist without the
# drive (an unmounted /Volumes/X that something created: copies would fill the boot disk), and a copied sentinel proves nothing, so where
# diskutil exists the live Volume UUID of the sentinel's folder must be the one it names (a plain folder has none: refused). Without diskutil
# (Linux) the sentinel's presence is all there is to check. A test puts a `diskutil` shim on PATH.
# `ops_volume_why <sentinel>` checks that file instead (backup.mirror's drive: its own sentinel, `-` for none; no env override).
ops_volume_why() {
  if [ $# -gt 0 ]; then _hwc_s=$1; else _hwc_s=$(hwc_env BACKUP_VOLUME_SENTINEL "$(ops_path .backup.volume.sentinel)"); fi
  case $_hwc_s in ''|-) return 0 ;; esac  # BACKUP_VOLUME_SENTINEL=- : a run to another destination (a test, a manual copy) names no drive
  [ -r "$_hwc_s" ] || { echo "the sentinel $_hwc_s is not there (the drive is not the one backup.volume names)"; return 1; }
  _hwc_want=$(jq -r '.volume_uuid // empty' "$_hwc_s" 2>/dev/null)
  [ -n "$_hwc_want" ] || { echo "the sentinel $_hwc_s has no volume_uuid"; return 1; }
  command -v diskutil >/dev/null 2>&1 || return 0
  _hwc_have=$(diskutil info "$(dirname "$_hwc_s")" 2>/dev/null | awk -F: '/Volume UUID/ { gsub(/ /, "", $2); print $2; exit }')
  [ "$_hwc_have" = "$_hwc_want" ] || { echo "$(dirname "$_hwc_s") has Volume UUID '${_hwc_have:-none}', the sentinel names $_hwc_want"; return 1; }
}
