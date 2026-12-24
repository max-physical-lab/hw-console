#!/bin/sh
# hwc ops backup: the state directory -> a cold drive (the table's backup.dest, or BACKUP_DEST), daily (a launchd job; launch it through a
# program that holds the Full Disk Access a launchd /bin/sh lacks for a removable volume). Jobs, in order (old deploys: prune-deploys.sh, run
# by each deploy):
#   0. logs over backup.log_max_mb (20) in logs/*.log are copied to .1 (.1 -> .2 -> .3) and truncated (launchd holds them open with
#      O_APPEND). Before the drive check: the rotation is local and must not wait for the drive;
#   1. the mirror: rsync -rt (local to local: macOS's openrsync copies locally, it cannot push to a host) of everything but run/ (owner
#      files, sockets) and *.part, to the destination; MANIFEST.sha256 in the state dir is brought up to date first and goes with it: hashed are
#      the files newer than it and the files it has no line for (put there with an old mtime: cp -p, rsync -t), gone ones are dropped. Its own
#      mtime is when its listing began, so a file changed since then is newer than it. A line is sha256sum's: a path with a backslash or a
#      newline has them as \\ and \n and its line starts with a backslash. Two kinds of rsync error line are not failures:
#        - a source that vanished while the run goes on (a hub rotates its records during a long copy): openrsync's
#          "rsync(PID): error: SRC: open (2) in CWD: No such file or directory" with exit 23 (GNU rsync: `file has vanished: "SRC"`,
#          exit 24). Its line goes out of the manifest and into backup.log's count (measured on felix: exit 23 with 1 and with 16 vanished);
#        - one transient EINTR (macOS sandboxd wedged: every open of a protected path returned "open: Interrupted system call", 12-08..12-10,
#          with the "unexpected end of file" it leaves in the sender, and exit 1): the mirror is run once more after BACKUP_RETRY_S (10) s.
#      Any other error line, or any other exit code, fails the run.
#      Last, a copy that lacks nothing gets COMPLETE_TO: one line, the UTC time this run began to list the state dir. Every file closed before it
#      is in the copy, but for run/ and *.part (a record still being written); whether anything happened later, the copy cannot say. A run that
#      lost a source leaves the line as it was: the file may have been renamed after rsync listed its folder. It is written to copies only;
#   2. after a mirror that held, the retention rules (retain.sh --apply): backup.retain's, plus one for backup.archive.globs (closed records last
#      written over ARCHIVE_LOCAL_H (backup.archive.local_h, 24) h ago). What they name leaves the state dir only when the drive holds a copy
#      whose hash is the manifest's line; that line goes to the ledger (backup.archive.index, else RETAINED.sha256; mirrored too) first, so the
#      hash of every file the state dir let go outlives its local copy. The drive keeps every copy.
#   3. the cold mirror (backup.mirror.dest, with its own backup.mirror.sentinel): a pure backup, decoupled from everything above. rsync -rt of the
#      destination (what retention moved there) and then the state dir (its newer files win) into the mirror; never deletes there. The run never
#      waits for it, never fails because of it: a drive that is not there or not the volume the sentinel names is a `mirror-skipped` line, an rsync
#      error a `mirror-failed` line (backup.log), and the exit code is the same as without a mirror. Nothing reads the mirror but a person restoring.
#      rsync -t cannot see a copy that came out damaged at the same size and mtime, so the files a run creates are listed (run/mirror-new.list) and the
#      next run compares them by content (rsync -rcn: checksums only, a different mtime alone is not listed) and copies again any that differ, each copy flushed to the drive before it takes its name
#      (plat_copy_durable; `mirror-repaired` in backup.log). The run's own new files are flushed too (plat_fullsync) before they are read back.
#      The destination's COMPLETE_TO follows when every file did.
# A run that fails twice in a row (backup.log: the last two runs that ended, done or failed) calls backup.alert_cmd, a shell command the
# table names, with BACKUP_ALERT_TEXT set (e.g. a `desk alert`): the hook belongs to the project, nothing here names one.
# A missing cold drive is exit 3 (nothing is mirrored; the log rotation still ran); every run appends one line to backup.log in the state dir.
# Knobs (HWC_<KEY> or <PREFIX>_<KEY>): STATE_DIR, BACKUP_DEST, BACKUP_MIRROR_DEST (replaces backup.mirror.dest; `-` none), BACKUP_LOG_MAX_MB, BACKUP_RSYNC_OPTS, BACKUP_RETRY_S, ARCHIVE_LOCAL_H.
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
# fail <msg>: the run's failed record, then the alert hook when the run before it ended failed too (done and skipped runs break a streak)
fail() {
  note failed "$1"
  streak=$(jq -sr '[.[] | select(.step == "done" or .step == "failed") | .step] | .[-2:] | join(",")' "$state/backup.log" 2>/dev/null)
  if [ "$streak" = "failed,failed" ]; then
    hook=$(ops_get .backup.alert_cmd)
    if [ -n "$hook" ]; then
      BACKUP_ALERT_TEXT="backup failed on two runs in a row: $1" sh -c "$hook" >/dev/null 2>&1 || echo "backup: the alert hook failed" >&2
    else
      echo "backup: two runs in a row failed and backup.alert_cmd is not set in the ops table" >&2
    fi
  fi
  exit 1
}

[ -d "$state" ] || { echo "backup: no $state" >&2; exit 2; }
mkdir -p "$state/run" || { echo "backup: cannot create $state/run" >&2; exit 2; }

# 0. logs (local, before the drive check)
logmax=$(hwc_env BACKUP_LOG_MAX_MB "$(ops_get .backup.log_max_mb)")
for f in "$state"/logs/*.log; do
  [ -e "$f" ] || continue
  if [ "$(plat_size "$f")" -gt $((${logmax:-20} * 1048576)) ]; then
    [ ! -e "$f.2" ] || mv -f "$f.2" "$f.3"
    [ ! -e "$f.1" ] || mv -f "$f.1" "$f.2"
    cp -p "$f" "$f.1" && : > "$f" && note rotated "${f#"$state"/}"
  fi
done

[ -d "$(dirname "$dest")" ] || { note skipped "$(dirname "$dest") is not mounted"; exit 3; }
why=$(ops_volume_why) || { note skipped "$why"; exit 3; }

# 1. the manifest, then the mirror
man="$state/MANIFEST.sha256"
new="$state/run/MANIFEST.sha256.part"  # in run/: find below must not list the manifest's own temp files
began=$(date -u +%Y-%m-%dT%H:%M:%SZ)
(
  cd "$state" || exit 1
  tree() { find . -type f ! -path './run/*' ! -name '*.part' ! -name MANIFEST.sha256 ! -path ./COMPLETE_TO "$@" -print0 | perl -0pe 's|^\./||; s|\\|\\\\|g; s|\n|\\n|g; s|\0\z|\n|'; }  # one path a line
  old=MANIFEST.sha256; [ -e "$old" ] || old=/dev/null
  touch "$new.start"
  tree > "$new.tree"
  tree -newer "$old" > "$new.newer"
  # the lines of the files that are still there and not newer stay; every other file of the tree is to be hashed
  LC_ALL=C awk 'BEGIN { todo = ARGV[1] ".todo"; printf "" > todo }
    FILENAME == ARGV[1] { hash[$0] = 0; next }
    FILENAME == ARGV[2] { hash[$0] = 1; next }
    { p = substr($0, 67 + ($0 ~ /^\\/)); if ((p in hash) && !hash[p]) { print; delete hash[p] } }
    END { for (p in hash) print p > todo }' "$new.tree" "$new.newer" "$old" > "$new" || exit 1
  hashed=0 gone=0
  while IFS= read -r p; do
    f=$p esc=
    case $p in *\\*) f=$(printf '%b.' "$p"); f=${f%.} esc=\\ ;; esac  # (the dot keeps a newline at the end of the name)
    if h=$(plat_sha256 "./$f" 2>/dev/null); then h=${h#\\}; printf '%s%s  %s\n' "$esc" "${h%% *}" "$p" >> "$new"; hashed=$((hashed + 1))
    elif [ -e "./$f" ]; then echo "backup: cannot hash $p" >&2; exit 1  # unreadable: the mirror would fail on it too
    else gone=$((gone + 1)); fi  # removed after the listing: no line for it (the next run would drop it anyway)
  done < "$new.tree.todo"
  sort -k2 "$new" > "$new.sorted" && touch -r "$new.start" "$new.sorted" && mv -f "$new.sorted" MANIFEST.sha256 || exit 1
  rm -f "$new" "$new".*
  echo "$hashed $gone"
) > "$state/run/backup.hashed" || fail "the manifest"
read -r hashed gone < "$state/run/backup.hashed"
note manifest "$hashed file(s) hashed, $gone vanished before hashing (skipped)"

mkdir -p "$dest" || fail "cannot create $dest"
err="$state/run/backup.rsync.err"
gone_list="$state/run/backup.vanished"
# mirror_once: one rsync and its error lines. Sets rc, vanished (the sources that vanished, listed in $gone_list), other (lines that are no
# known kind), eintr (transient open EINTR lines) and eof (the sender's "unexpected end of file" that follows them).
mirror_once() {
  rc=0
  rsync -rt $(hwc_env BACKUP_RSYNC_OPTS) --exclude 'run/' --exclude '*.part' --exclude /COMPLETE_TO "$state/" "$dest/" 2> "$err" || rc=$?
  cat "$err" >&2
  : > "$gone_list"
  vanished=0 other=0 eintr=0 eof=0
  while IFS= read -r line; do
    case $line in
      '') ;;
      "rsync("*"): error: $state/"*"No such file or directory")  # the source vanished after its listing: "rsync(PID): error: SRC: open (2) in CWD: ..."
        p=${line#*error: "$state"/}; printf '%s\n' "${p%%: *}" >> "$gone_list"; vanished=$((vanished + 1)) ;;
      "file has vanished: \"$state/"*\")  # GNU rsync's wording of the same event: file has vanished: "SRC"
        p=${line#*"$state/"}; printf '%s\n' "${p%\"}" >> "$gone_list"; vanished=$((vanished + 1)) ;;
      'rsync warning: some files vanished before they could be transferred'*) ;;  # GNU's summary of those (exit 24): counted per file above
      *"Interrupted system call"*) eintr=$((eintr + 1)) ;;
      *"error: unexpected end of file"*) eof=$((eof + 1)) ;;
      *) other=$((other + 1)) ;;
    esac
  done < "$err"
}
mirror_once
if [ "$rc" -ne 0 ] && [ "$eintr" -gt 0 ] && [ "$other" -eq 0 ]; then
  note retry "rsync exited $rc with $eintr transient EINTR line(s); once more after $(hwc_env BACKUP_RETRY_S 10) s"
  sleep "$(hwc_env BACKUP_RETRY_S 10)"
  mirror_once
fi
if [ "$rc" -ne 0 ] && { [ "$other" -ne 0 ] || [ "$eintr" -ne 0 ] || [ "$eof" -ne 0 ] || [ "$vanished" -eq 0 ] || { [ "$rc" -ne 23 ] && [ "$rc" -ne 24 ]; }; }; then
  fail "rsync exited $rc: $vanished vanished source(s), $other other error line(s), $eintr EINTR, $eof end-of-file"
fi
if [ "$vanished" -gt 0 ]; then
  # the manifest hashed them before their copy: their lines go, and the drive's copy of the manifest follows
  (
    cd "$state" || exit 1
    LC_ALL=C awk 'NR == FNR { gone[$0]; next } !(substr($0, 67 + ($0 ~ /^\\/)) in gone)' "$gone_list" MANIFEST.sha256 > "$new" &&
      touch -r MANIFEST.sha256 "$new" && mv -f "$new" MANIFEST.sha256
  ) && rsync -t "$man" "$dest/" || fail "the manifest after vanished sources"
fi
if [ "$vanished" -eq 0 ]; then
  printf '%s\n' "$began" > "$dest/COMPLETE_TO.part" && mv -f "$dest/COMPLETE_TO.part" "$dest/COMPLETE_TO" || fail "cannot write $dest/COMPLETE_TO"
  note mirrored "$state -> $dest"
else
  note mirrored "$state -> $dest; $vanished file(s) vanished during the copy, not mirrored (rsync exited $rc, list in run/backup.vanished)"
fi

# 2. retention (retain.sh: backup.retain's rules, and backup.archive's globs as one more; each candidate is proven on the drive before it leaves,
# its manifest line goes to the ledger first). The ledger is copied at once: the mirror above has already run.
: > "$state/run/mirror-recheck.list"  # retain.sh adds every file whose drive copy it had to mend: the cold mirror's copy of it is as suspect
if [ "$(ops_get '((.backup.retain // []) + (.backup.archive.globs // [])) | length')" != 0 ]; then
  sh "$here/retain.sh" --apply "$state" "$dest" || fail "retention (retain.sh) exited $?"
  ledger=$(ops_get '.backup.archive.index // "RETAINED.sha256"')
  if [ -f "$state/$ledger" ]; then mkdir -p "$(dirname "$dest/$ledger")" && rsync -t "$state/$ledger" "$dest/$ledger" || fail "the ledger $ledger"; fi
fi

# 3. the cold mirror (see the header): after retention, so a slow or missing drive never holds up what the state dir's disk depends on
mirror=$(hwc_env BACKUP_MIRROR_DEST "$(ops_get .backup.mirror.dest)")
case $mirror in ''|-) ;; *)
  if [ ! -d "$(dirname "$mirror")" ]; then note mirror-skipped "$(dirname "$mirror") is not mounted"
  elif ! why=$(ops_volume_why "$(ops_get .backup.mirror.sentinel)"); then note mirror-skipped "$why"
  elif ! mkdir -p "$mirror"; then note mirror-failed "cannot create $mirror"
  else
    mrc=0
    # rsync -t trusts size and mtime, so a copy that came out damaged (a zero-filled tail: the first mirror run, 2026-12-14, hw-console#18) is never
    # seen again. The files THIS run creates are listed (run/mirror-new.list); the next run re-reads them by content (rsync -c, when the page cache no
    # longer vouches for them) and replaces any that differ: `mirror-repaired N` in backup.log. Each root is read only for the files it holds.
    out="$state/run/mirror-new.out"; newlist="$state/run/mirror-new.list"; nowlist="$state/run/mirror-new.now"
    roots="$state"; [ "$dest" = "$state" ] || roots="$dest $state"
    repaired=0 checked=0 failed_repair=0; tm0=$(date +%s)
    recheck="$state/run/mirror-recheck.list"
    if [ -s "$newlist" ] || [ -s "$recheck" ]; then
      cat "$newlist" "$recheck" 2>/dev/null | sort -u > "$out.want"
      checked=$(grep -c . "$out.want" || true)
      for root in $roots; do
        : > "$out.have"
        while IFS= read -r f; do [ -f "$root/$f" ] && printf '%s\n' "$f" >> "$out.have"; done < "$out.want"
        # rsync -rcn lists what differs by content (no -t: an mtime-only difference is not a damaged copy); the copy itself is plat_copy_durable, not rsync: four files this step had re-copied with rsync (their
        # drive birth time says so) were still zero-filled hours later (2026-12-15, cause not isolated), where a copy flushed to the drive first held.
        rsync -rcn --files-from="$out.have" --out-format='%n' "$root/" "$mirror/" > "$out" 2>> "$err" || true
        while IFS= read -r f; do
          [ -f "$root/$f" ] || continue
          if plat_copy_durable "$root/$f" "$mirror/$f" 2>> "$err" < /dev/null; then repaired=$((repaired + 1)); else failed_repair=$((failed_repair + 1)); fi
        done < "$out"
      done
    fi
    tm1=$(date +%s); : > "$nowlist"; stamp="$state/run/mirror-start.stamp"; : > "$stamp"
    for root in $roots; do
      rsync -rt --exclude 'run/' --exclude '*.part' --exclude /COMPLETE_TO --out-format='%n' "$root/" "$mirror/" > "$out" 2>> "$err" || mrc=$?
      grep -v '/$' "$out" >> "$nowlist" || true
    done
    tm2=$(date +%s)
    # Put this run's new files on the drive first (rsync closes them without it), then read them back.
    while IFS= read -r f; do [ -f "$mirror/$f" ] && plat_fullsync "$mirror/$f" 2> /dev/null; done < "$nowlist"
    tm3=$(date +%s)
    # Read back what this run just wrote, uncached, and mend it now: rsync -t exits 0 for a copy that came out with a zero-filled tail
    # (hw-console#19), and a read through the page cache would only see what was written, not what the disk holds. A file the source
    # changed after the copy began is skipped (its next copy is the next run's). The next run reads these again (above).
    rb=0 differed=0 failed=0 names=
    while IFS= read -r f; do
      [ -n "$f" ] || continue
      src=; for root in $roots; do [ -f "$root/$f" ] && { src=$root; break; }; done
      [ -n "$src" ] && [ -f "$mirror/$f" ] || continue
      [ ! "$src/$f" -nt "$stamp" ] || continue
      [ "$f" != backup.log ] || continue  # this run is still writing it
      want=$(plat_sha256 "$src/$f" 2> /dev/null | cut -d' ' -f1)
      got=$(plat_sha256_nocache "$mirror/$f" 2> /dev/null | cut -d' ' -f1)
      rb=$((rb + 1))
      [ "$want" = "$got" ] && continue
      differed=$((differed + 1)); [ "$differed" -gt 5 ] || names="$names $f"
      if plat_copy_durable "$src/$f" "$mirror/$f" 2>> "$err" < /dev/null && [ "$(plat_sha256_nocache "$mirror/$f" 2> /dev/null | cut -d' ' -f1)" = "$want" ]; then :
      else failed=$((failed + 1)); fi
    done < "$nowlist"
    rm -f "$stamp"; tm4=$(date +%s)
    note mirror-timing "previous run's files by content ${checked} listed $((tm1 - tm0)) s; rsync of the new $(grep -c . "$nowlist" || true) files $((tm2 - tm1)) s; flush $((tm3 - tm2)) s; read-back of $rb files $((tm4 - tm3)) s"
    [ "$rb" -eq 0 ] || note mirror-readback "$rb file(s) written this run read back from the cold mirror uncached, $differed differed and were copied again, $failed still differ${names:+ (}${names# }${names:+)}"
    mv -f "$nowlist" "$newlist"
    rm -f "$out" "$out.have" "$out.want"
    [ "$checked" -eq 0 ] || note mirror-verified "$checked file(s) of the previous run (and those retention mended) read on the cold mirror by content, $repaired differed and were copied again, $failed_repair could not be"
    [ "$repaired" -eq 0 ] || note mirror-repaired "$repaired file(s) of the previous run differed by content and were copied again"
    # (exit 23/24 is a source that vanished while the copy went on: the next run has it)
    if [ "$mrc" -eq 0 ] || [ "$mrc" -eq 23 ] || [ "$mrc" -eq 24 ]; then note mirror-done "$dest and $state -> $mirror"
    else note mirror-failed "rsync exited $mrc ($dest and $state -> $mirror)"; fi
    if [ $((mrc + failed + failed_repair)) -eq 0 ] && [ -f "$dest/COMPLETE_TO" ]; then
      plat_copy_durable "$dest/COMPLETE_TO" "$mirror/COMPLETE_TO" || note mirror-failed "cannot write $mirror/COMPLETE_TO"
    fi
  fi ;;
esac
note done ok
