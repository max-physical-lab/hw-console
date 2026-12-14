# hwc ops deploy helpers (sourced by deploy.sh, and through it by deploy-prepare.sh; not run): the table read, the one log line, the gate, the sha.
# They read the caller's variables: $tbl (the staged commit's table once staged), $svc, $sha12, $prev, $who, $force, $t0, $state, $repo, $deploys, $slug, $ref.
tget() { jq -r "$1 // empty" "$tbl"; }  # the project's table, the staged commit's own once it is staged (below)
log() {  # log <phase> [key json]...: one deploy.log line
  phase=$1; shift
  extra='{}'
  while [ $# -ge 2 ]; do extra=$(printf '%s' "$extra" | jq -c --arg k "$1" --argjson v "$2" '. + {($k): $v}'); shift 2; done
  jq -nc --arg utc "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg svc "$svc" --arg sha "$sha12" --arg prev "$prev" --arg phase "$phase" \
    --arg who "$who" --arg force "$force" --argjson el "$(( $(date +%s) - t0 ))" --argjson x "$extra" \
    '{utc: $utc, svc: $svc, sha: $sha, prev: $prev, phase: $phase, who: $who, force_reason: (if $force == "" then null else $force end), elapsed_s: $el} + $x' \
    >> "$state/deploy.log"
}
say() { echo "deploy${svc:+[$svc]}: $*"; }
# A release carries hwc's shell tools of the environment it was prepared with, `<release>/.hwc-ops`: what runs from a release (its launcher, a backup)
# finds them there and never in another checkout's environment. It is not part of the commit, so the clean check skips it.
dirty() { git -C "$1" status --porcelain -- . ':(exclude).hwc-ops'; }  # dirty <release dir>: what would make it serve a -dirty commit
release_tools() {  # release_tools <release dir>: its .hwc-ops, copied from the hwc of the environment it runs in ($UV_PROJECT_ENVIRONMENT), not of whatever runs this
  _rt=$(cd "$1" && uv run --frozen --no-sync hwc path ops 2>/dev/null)
  [ -r "$_rt/ops-lib.sh" ] && rm -rf "$1/.hwc-ops" && cp -R "$_rt" "$1/.hwc-ops" || { say "the environment ${UV_PROJECT_ENVIRONMENT:-of $1} has no hwc shell tools (hwc path ops: '$_rt')"; return 1; }
}
prepare_cmd() {  # the line to run to get this sha ready: the project's own (deploy.prepare_hint, {sha12} filled in), else hwc's
  h=$(tget .deploy.prepare_hint)
  printf '%s' "${h:-hwc ops deploy --prepare-only {sha12}}" | sed "s|{sha12}|$sha12|g"
}
gate() {  # gate <dir>: the gate in that checkout for the services that have one; 0 ok, else logs `refused` and exits 2
  ops_has "$(tget '(.deploy.gated // []) | join("|")')" "$svc" || return 0
  cmd=$(tget .deploy.gate_cmd); cmd=${cmd:-uv run --frozen hwc ops gate}
  out=$(cd "$1" && HWC_OPS_FILE=$tbl eval "$cmd \"\$svc\" \${force:+--force-human \"\$force\"}") && return 0
  why=$(printf '%s' "$out" | jq -c . 2>/dev/null); log refused gate "${why:-null}"  # no or bad output: null, never an empty --argjson
  say "refused by the gate: $out"
  exit 2
}
fetch_resolve() {  # fetch, then $sha, $sha12 and $staging for $ref (main: origin/main)
  git -C "$repo" fetch -q origin || { say "git fetch failed"; exit 1; }
  [ "$ref" = main ] && ref=origin/main
  sha=$(git -C "$repo" rev-parse --verify -q "$ref^{commit}") || { say "no commit $ref"; exit 64; }
  sha12=$(printf '%s' "$sha" | cut -c1-12)
  staging="$deploys/$slug-$sha12"
}
