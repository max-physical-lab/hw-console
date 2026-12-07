#!/bin/sh
# hwc ops backup: the state directory -> a cold drive (the table's backup.dest, or BACKUP_DEST), daily (a launchd job; launch it through a
# program that holds the Full Disk Access a launchd /bin/sh lacks for a removable volume). Three jobs (old deploys: prune-deploys.sh, run by
# each deploy):
#   1. the mirror: rsync -rt (local to local: macOS's openrsync copies locally, it cannot push to a host) of everything but run/
#      (owner files, sockets) and *.part, to the destination; MANIFEST.sha256 in the state dir is brought up to date first (files changed
#      since the last one are hashed again; gone ones dropped) and goes with it; a file that vanishes while the run goes on is not a failure
#      (a hub rotates its records during a long copy): skipped in the manifest (when it is gone before hashing, or when its copy finds it
#      gone: its line goes, the drive's copy of the manifest follows) and counted in backup.log. openrsync reports each such source as one
#      "rsync(PID): error: SRC: open (2) in CWD: No such file or directory" line and exits 23; GNU rsync (Linux) prints `file has vanished:
#      "SRC"` per source, its summary `rsync warning: some files vanished ...` and exits 24. Both wordings count; the run fails on any
#      other error line, and on any other exit code;
#   2. logs over BACKUP_LOG_MAX_MB (backup.log_max_mb, 100) in logs/*.log are copied to .1 (.1 -> .2 -> .3) and truncated (launchd holds
#      them open with O_APPEND);
#   3. after a mirror that held: the closed records (backup.archive.globs under the state dir: raw files that grow large) last written over
#      ARCHIVE_LOCAL_H (backup.archive.local_h, 24) h ago leave the state dir once their drive copy hashes to the manifest's line; the
#      line goes on to backup.archive.index (mirrored too), so the hash of every record outlives its local copy. The records stay on the drive.
# A missing cold drive is exit 3 (nothing is written); every run appends one line to backup.log in the state dir.
# Knobs (HWC_<KEY> or <PREFIX>_<KEY>): STATE_DIR, BACKUP_DEST, BACKUP_LOG_MAX_MB, BACKUP_RSYNC_OPTS, ARCHIVE_LOCAL_H.
set -u
tool=backup
here=$(cd "$(dirname "$0")" && pwd)
HWC_OPS_SH=$here
export HWC_OPS_SH
. "$here/plat.sh"
ops_need || exit 78
_hwc_pfx=$(ops_prefix)
state=$(ops_state)
dest=$(hwc_env BACKUP_DEST "$(ops_path .backup.dest)")
[ -n "$dest" ] || { echo "backup: no destination (backup.dest in the ops table, or BACKUP_DEST)" >&2; exit 78; }
t0=$(date +%s)
note() {  # note <step> <msg>: one backup.log line; jq escapes quotes and backslashes in paths
  jq -nc --arg utc "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg step "$1" --arg msg "$2" --argjson el "$(( $(date +%s) - t0 ))" \
    '{utc: $utc, step: $step, msg: $msg, elapsed_s: $el}' >> "$state/backup.log"; echo "backup: $1: $2"
}

[ -d "$state" ] || { echo "backup: no $state" >&2; exit 2; }
[ -d "$(dirname "$dest")" ] || { note skipped "$(dirname "$dest") is not mounted"; exit 3; }
mkdir -p "$state/run" || { echo "backup: cannot create $state/run" >&2; exit 2; }

# 2. logs
logmax=$(hwc_env BACKUP_LOG_MAX_MB "$(ops_get .backup.log_max_mb)")
for f in "$state"/logs/*.log; do
  [ -e "$f" ] || continue
  if [ "$(plat_size "$f")" -gt $((${logmax:-100} * 1048576)) ]; then
    [ ! -e "$f.2" ] || mv -f "$f.2" "$f.3"
    [ ! -e "$f.1" ] || mv -f "$f.1" "$f.2"
    cp -p "$f" "$f.1" && : > "$f" && note rotated "${f#"$state"/}"
  fi
done

# 1. the manifest, then the mirror
man="$state/MANIFEST.sha256"
new="$state/run/MANIFEST.sha256.part"  # in run/: find below must not list the manifest's own temp files
(
  cd "$state" || exit 1
  if [ -e MANIFEST.sha256 ]; then
    find . -type f ! -path './run/*' ! -name '*.part' ! -name MANIFEST.sha256 -newer MANIFEST.sha256 -print | sed 's|^\./||' > "$new.changed"
  else
    find . -type f ! -path './run/*' ! -name '*.part' ! -name MANIFEST.sha256 -print | sed 's|^\./||' > "$new.changed"
  fi
  { [ ! -e MANIFEST.sha256 ] || cat MANIFEST.sha256; } | while IFS= read -r line; do
    p=${line#*  }
    [ -f "$p" ] && ! grep -qxF "$p" "$new.changed" && printf '%s\n' "$line"
  done > "$new"
  hashed=0 gone=0
  while IFS= read -r p; do
    if h=$(plat_sha256 "$p" 2>/dev/null); then printf '%s\n' "$h" >> "$new"; hashed=$((hashed + 1))
    elif [ -e "$p" ]; then echo "backup: cannot hash $p" >&2; exit 1  # unreadable: the mirror would fail on it too
    else gone=$((gone + 1)); fi  # removed after the listing: no line for it (the next run would drop it anyway)
  done < "$new.changed"
  sort -k2 "$new" > "$new.sorted" && mv -f "$new.sorted" MANIFEST.sha256
  rm -f "$new" "$new.changed"
  echo "$hashed $gone"
) > "$state/run/backup.hashed" || { note failed "the manifest"; exit 1; }
read -r hashed gone < "$state/run/backup.hashed"
note manifest "$hashed file(s) hashed, $gone vanished before hashing (skipped)"

mkdir -p "$dest" || { note failed "cannot create $dest"; exit 1; }
err="$state/run/backup.rsync.err"
rc=0
rsync -rt $(hwc_env BACKUP_RSYNC_OPTS) --exclude 'run/' --exclude '*.part' "$state/" "$dest/" 2> "$err" || rc=$?
cat "$err" >&2
gone_list="$state/run/backup.vanished"
: > "$gone_list"
vanished=0 other=0
while IFS= read -r line; do
  case $line in
    '') ;;
    "rsync("*"): error: $state/"*"No such file or directory")  # the source vanished after its listing: "rsync(PID): error: SRC: open (2) in CWD: ..."
      p=${line#*error: "$state"/}; printf '%s\n' "${p%%: *}" >> "$gone_list"; vanished=$((vanished + 1)) ;;
    "file has vanished: \"$state/"*\")  # GNU rsync's wording of the same event: file has vanished: "SRC"
      p=${line#*"$state/"}; printf '%s\n' "${p%\"}" >> "$gone_list"; vanished=$((vanished + 1)) ;;
    'rsync warning: some files vanished before they could be transferred'*) ;;  # GNU's summary of those (exit 24): counted per file above
    *) other=$((other + 1)) ;;
  esac
done < "$err"
if [ "$rc" -ne 0 ] && { [ "$rc" -ne 23 ] && [ "$rc" -ne 24 ] || [ "$vanished" -eq 0 ] || [ "$other" -ne 0 ]; }; then
  note failed "rsync exited $rc: $vanished vanished source(s), $other other error line(s)"
  exit 1
fi
if [ "$vanished" -gt 0 ]; then
  # the manifest hashed them before their copy: their lines go, and the drive's copy of the manifest follows
  (
    cd "$state" || exit 1
    while IFS= read -r line; do
      grep -qxF "${line#*  }" "$gone_list" || printf '%s\n' "$line"
    done < MANIFEST.sha256 > "$state/run/MANIFEST.sha256.vanished" && mv -f "$state/run/MANIFEST.sha256.vanished" MANIFEST.sha256
  ) && rsync -t "$man" "$dest/" || { note failed "the manifest after vanished sources"; exit 1; }
fi
if [ "$vanished" -eq 0 ]; then
  note mirrored "$state -> $dest"
else
  note mirrored "$state -> $dest; $vanished file(s) vanished during the copy, not mirrored (rsync exited $rc, list in run/backup.vanished)"
fi

# 3. closed records: their drive copy is checked against the manifest, then the local copy goes
globs=$(ops_get '(.backup.archive.globs // []) | join(" ")')
index=$(ops_get .backup.archive.index)
if [ -n "$globs" ] && [ -n "$index" ]; then
  archived=0 kept=0
  cutoff=$(( $(date +%s) - $(hwc_env ARCHIVE_LOCAL_H "$(ops_get .backup.archive.local_h)" | sed 's/^$/24/') * 3600 ))
  mkdir -p "$(dirname "$state/$index")"
  for g in $globs; do
    for f in "$state"/$g; do
      [ -f "$f" ] || continue
      rel=${f#"$state"/}
      [ "$(plat_mtime "$f")" -lt "$cutoff" ] || continue
      line=$(awk -v p="$rel" 'substr($0, 67) == p { print; exit }' "$man")  # "<64 hex>  <path>": the path field, matched whole
      [ -n "$line" ] || { kept=$((kept + 1)); continue; }
      if [ "$(plat_sha256 "$dest/$rel" 2>/dev/null | cut -d' ' -f1)" = "${line%%  *}" ]; then
        printf '%s\n' "$line" >> "$state/$index" && rm -f "$f" && archived=$((archived + 1))
      else
        kept=$((kept + 1))
      fi
    done
  done
  [ "$archived" -eq 0 ] && [ "$kept" -eq 0 ] || note archive "$archived record(s) archived to $dest (hash checked), $kept kept"
fi
note done ok
