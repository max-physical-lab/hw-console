# hwc ops venv helpers (sourced by deploy.sh, service-host.sh and prune-deploys.sh, after plat.sh; not run). A release used to carry a
# .venv of its own (a full environment per deploy, hundreds of MB, deleted with the release). Now the releases that share a uv.lock and
# a .python-version share one environment, <deploys>/venv-<key>: deploy.sh exports UV_PROJECT_ENVIRONMENT to it before its first uv
# call, service-host.sh before the service's uv run, and prune-deploys.sh keeps every environment a release directory left in place names.
venv_key() {  # venv_key <release dir>: <12 hex of uv.lock>-py<the digits of .python-version as 3_13, or any>
  _vk_lock=$(plat_sha256 "$1/uv.lock" 2>/dev/null | cut -c1-12) || return 1
  [ -n "$_vk_lock" ] || return 1
  _vk_py=$({ tr -cd '0-9.' < "$1/.python-version"; } 2>/dev/null | tr '.' '_')
  printf '%s-py%s' "$_vk_lock" "${_vk_py:-any}"
}
venv_dir() {  # venv_dir <release dir> <deploys dir>: the environment that release runs in (it may not exist yet)
  _vd_key=$(venv_key "$1") || return 1
  printf '%s/venv-%s\n' "$2" "$_vd_key"
}
venv_for_service() {  # venv_for_service <deploys dir>: when the cwd is a release under it, exports its UV_PROJECT_ENVIRONMENT (a dev checkout: nothing)
  _vs_deploys=$(cd "$1" 2>/dev/null && pwd -P) || return 0
  case $(pwd -P) in
    "$_vs_deploys"/*) _vs_venv=$(venv_dir "$(pwd -P)" "$_vs_deploys") && export UV_PROJECT_ENVIRONMENT=$_vs_venv ;;
  esac
}
