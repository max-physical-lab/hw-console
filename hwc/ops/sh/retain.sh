#!/bin/sh
# hwc ops retain [--apply|--dry-run] <state dir> <drive dir>: the retention rules of the table's backup.retain, plus the one rule the globs of
# backup.archive stand for ({"glob": <the globs>, "older_than_days": 0}: closed records leave once proven, after archive.local_h hours).
# Dry run by default: it prints what each rule would remove, the bytes, and why the rest stays; nothing is removed. --apply (backup.sh's last
# job) removes what the rules name. The one way a file leaves the state dir for the drive: its manifest line goes to the ledger
# (backup.archive.index, else RETAINED.sha256 in the state dir; the mirror copies it) BEFORE the removal, so the hash of every file the state
# dir let go outlives its local copy (the manifest drops a line when its file is gone). A ledger line that cannot be written stops that removal.
# A rule is {"glob": "<shell glob under the state dir>"} with one of: "older_than_days": N (its entries not changed for N days),
# "keep_newest": N (its entries beyond the N newest by mtime), "cap_mb": N (its files, oldest first, until their total is N MiB).
# An entry is a file or a directory (then every file under it is judged). Nothing changed within ARCHIVE_LOCAL_H (24) h is removed, whatever the
# rule. A file is proven when its line of MANIFEST.sha256 (in the state dir, brought up to date by backup.sh) exists and its drive copy hashes
# to that line; an entry goes only when every file in it is proven and nothing else sits in it. Age alone proves nothing.
# Exit: 0 done (a dry run or an apply), 1 a removal failed, 2 bad arguments or no manifest, 3 no drive directory (nothing proven, nothing removed).
set -u
here=$(cd "$(dirname "$0")" && pwd)
HWC_OPS_SH=$here
export HWC_OPS_SH
. "$here/plat.sh"
ops_need || exit 78
apply=
case ${1:-} in --apply) apply=1; shift ;; --dry-run) shift ;; esac
state=${1:?usage: retain.sh [--apply|--dry-run] <state dir> <drive dir>}
dest=${2:?usage: retain.sh [--apply|--dry-run] <state dir> <drive dir>}
man="$state/MANIFEST.sha256"
[ -r "$man" ] || { echo "retain: no $man (backup.sh writes it)" >&2; exit 2; }
[ -d "$dest" ] || { echo "retain: $dest is not there: nothing is proven, nothing is removed" >&2; exit 3; }
why=$(ops_volume_why) || { echo "retain: $why: nothing is proven, nothing is removed" >&2; exit 3; }
tab=$(printf '\t')
now=$(date +%s)
local_h=$(hwc_env ARCHIVE_LOCAL_H "$(ops_get .backup.archive.local_h)"); local_h=${local_h:-24}
cutoff=$((now - local_h * 3600))
mkdir -p "$state/run"
lines="$state/run/retain.lines"  # one line per entry judged: verdict, rule, entry, bytes, reason (tab-separated)
files="$state/run/retain.files"  # the files of the entry being judged
: > "$lines"

# hashes_to <file> <sha256>
hashes_to() { [ "$(plat_sha256 "$1" 2>/dev/null | cut -d' ' -f1)" = "$2" ]; }

# repair <rel> <sha256>: the drive copy differs while the file here is still what the manifest says. The mirror compares size and time only, so
# it would never copy it again. The bad copy stays beside it; the entry itself is judged again by the next run.
repair() {
  hashes_to "$state/$1" "$2" || return 0
  bad="$dest/$1.corrupt-$(date -u +%Y%m%dT%H%M%SZ)"
  [ ! -e "$dest/$1" ] || mv "$dest/$1" "$bad" || return 0
  mkdir -p "$(dirname "$dest/$1")" && cp "$state/$1" "$dest/$1" && touch -r "$state/$1" "$dest/$1"
  if hashes_to "$dest/$1" "$2"; then msg="the drive copy of $1 differed; copied again, hash checked"
  else msg="the drive copy of $1 differs and copying it again did not mend it"; fi
  echo "retain: $msg" >&2
  printf '%s\n' "$1" >> "$state/run/mirror-recheck.list"  # the cold mirror's copy of it is as suspect: backup.sh step 3 reads it by content
  jq -nc --arg utc "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg msg "$msg" '{utc: $utc, step: "repair", msg: $msg}' >> "$state/backup.log"
}

# proven <rel>: the file has its manifest line and its drive copy hashes to it
proven() {
  line=$(awk -v p="$1" 'substr($0, 67) == p { print; exit }' "$man")  # "<64 hex>  <path>": the path field, matched whole
  [ -n "$line" ] || return 1
  hashes_to "$dest/$1" "${line%%  *}" && return 0
  [ -z "$apply" ] || repair "$1" "${line%%  *}"
  return 1
}

# judge <entry>: sets verdict (remove|keep), bytes (its files' total) and reason
judge() {
  verdict=remove bytes=0 reason=proven
  if [ -d "$state/$1" ]; then
    if [ -n "$(find "$state/$1" ! -type f ! -type d -print -quit)" ]; then verdict=keep reason="something other than files inside"; return; fi
    (cd "$state" && find "$1" -type f) > "$files"
  else
    printf '%s\n' "$1" > "$files"
  fi
  [ -s "$files" ] || { verdict=keep reason="no file in it"; return; }
  while IFS= read -r f; do
    if [ "$(plat_mtime "$state/$f")" -gt "$cutoff" ]; then verdict=keep reason="changed within ${local_h} h"; return; fi
    if ! proven "$f"; then verdict=keep reason="not proven on the drive"; return; fi
    bytes=$((bytes + $(plat_size "$state/$f")))
  done < "$files"
}

# entry_total <entry>: a file's size, or a directory's total
entry_total() {
  if [ -d "$state/$1" ]; then (cd "$state" && find "$1" -type f) | while IFS= read -r f; do plat_size "$state/$f"; done | awk '{s += $1} END {print s + 0}'
  else plat_size "$state/$1"; fi
}

# emit <verdict> <rule> <entry> <bytes> <reason>
emit() { printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$4" "$5" >> "$lines"; }

# each rule, one JSON object per line; its entries (oldest first) are judged, the verdicts go to $lines
jq -c '((.backup.retain // []) + (if ((.backup.archive.globs // []) | length) > 0 then [{glob: (.backup.archive.globs | join(" ")), older_than_days: 0}] else [] end))[]' "$hwc_ops" | {
  n=0
  while IFS= read -r rule; do
    n=$((n + 1))
    glob=$(printf '%s' "$rule" | jq -r '.glob // empty')
    days=$(printf '%s' "$rule" | jq -r '.older_than_days // empty')
    keep=$(printf '%s' "$rule" | jq -r '.keep_newest // empty')
    cap=$(printf '%s' "$rule" | jq -r '.cap_mb // empty')
    [ -n "$glob" ] || { echo "retain: rule $n has no glob" >&2; continue; }
    # a glob that matches nothing matches nothing (the [ -e ] skips its literal)
    ents=$(cd "$state" && for g in $glob; do [ -e "$g" ] && printf '%s\t%s\n' "$(plat_mtime "$g")" "$g"; done | sort -n | cut -f2-)
    if [ -n "$days" ]; then
      old=$((now - days * 86400))
      printf '%s\n' "$ents" | while IFS= read -r e; do
        [ -n "$e" ] || continue
        if [ "$(plat_mtime "$state/$e")" -lt "$old" ]; then judge "$e"; emit "$verdict" "$n" "$e" "$bytes" "$reason"
        else emit keep "$n" "$e" 0 "not older than $days days"; fi
      done
    elif [ -n "$keep" ]; then
      total=$(printf '%s\n' "$ents" | grep -c .)
      old_n=$((total - keep))  # the first old_n entries are beyond the newest `keep` (none when old_n <= 0)
      i=0
      printf '%s\n' "$ents" | while IFS= read -r e; do
        [ -n "$e" ] || continue
        i=$((i + 1))
        if [ "$i" -le "$old_n" ]; then judge "$e"; emit "$verdict" "$n" "$e" "$bytes" "$reason"
        else emit keep "$n" "$e" 0 "one of the $keep newest"; fi
      done
    elif [ -n "$cap" ]; then
      # the rule's total; oldest entries leave until it is within the cap (an entry that cannot leave still counts)
      total=$(printf '%s\n' "$ents" | while IFS= read -r e; do [ -n "$e" ] && entry_total "$e"; done | awk '{s += $1} END {print s + 0}')
      printf '%s\n' "$ents" | while IFS= read -r e; do
        [ -n "$e" ] || continue
        if [ "$total" -le $((cap * 1048576)) ]; then emit keep "$n" "$e" 0 "within the $cap MiB cap"; continue; fi
        judge "$e"; emit "$verdict" "$n" "$e" "$bytes" "$reason"
        [ "$verdict" = remove ] && total=$((total - bytes))
      done
    else
      echo "retain: rule $n ($glob) names none of older_than_days, keep_newest, cap_mb" >&2
    fi
  done
}

awk -F'\t' '
  $1 == "remove" { print "REMOVE rule" $2 "  " $3 "  " $4 " bytes  (" $5 ")"; nr[$2]++; nb[$2] += $4; tb += $4; next }
  { key = "KEEP   rule" $2 "  " $5; kc[key]++; if (!(key in ex)) ex[key] = $3 }
  END {
    for (k in kc) print k "  x" kc[k] "  e.g. " ex[k]
    for (r in nr) print "rule" r ": " nr[r] " to remove, " nb[r] " bytes"
    print "total to remove: " tb + 0 " bytes"
  }' "$lines" | sort

# ledger_add <entry>: the manifest line of every file of the entry, appended to the ledger (before the entry goes)
ledger_add() {
  if [ -d "$state/$1" ]; then (cd "$state" && find "$1" -type f); else printf '%s\n' "$1"; fi > "$files"
  while IFS= read -r f; do awk -v p="$f" 'substr($0, 67) == p { print; exit }' "$man"; done < "$files" >> "$state/$ledger"
}

if [ -n "$apply" ]; then
  ledger=$(ops_get '.backup.archive.index // "RETAINED.sha256"')
  mkdir -p "$(dirname "$state/$ledger")"
  removed=0 freed=0 failed=0
  while IFS="$tab" read -r verdict rule e bytes reason; do
    [ "$verdict" = remove ] || continue
    ledger_add "$e" || { failed=$((failed + 1)); continue; }
    if [ -d "$state/$e" ]; then rm -rf "$state/$e"; else rm -f "$state/$e"; fi
    if [ -e "$state/$e" ]; then failed=$((failed + 1)); else removed=$((removed + 1)); freed=$((freed + bytes)); fi
  done < "$lines"
  jq -nc --arg utc "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg msg "removed $removed entr(y/ies), $freed bytes, $failed failed" \
    '{utc: $utc, step: "retain", msg: $msg}' >> "$state/backup.log"
  echo "retain: removed $removed entr(y/ies), $freed bytes, $failed failed"
  [ "$failed" -eq 0 ] || exit 1
else
  echo "retain: dry run: nothing removed (--apply removes what is listed above)"
fi
exit 0
