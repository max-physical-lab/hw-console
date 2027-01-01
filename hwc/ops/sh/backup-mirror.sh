# hwc ops backup, step 3 (sourced by backup.sh after retention; not run): the cold mirror.
# Reads state, dest, err and calls note, hwc_env, ops_get, ops_volume_why and plat.sh's copy/hash helpers; ends nothing and sets nothing backup.sh reads.
#   3. the cold mirror (backup.mirror.dest, with its own backup.mirror.sentinel): a pure backup, decoupled from everything above. rsync -rt of the
#      destination (what retention moved there) and then the state dir (its newer files win) into the mirror; never deletes there. The run never
#      waits for it, never fails because of it: a drive that is not there or not the volume the sentinel names is a `mirror-skipped` line, an rsync
#      error a `mirror-failed` line (backup.log), and the exit code is the same as without a mirror. Nothing reads the mirror but a person restoring.
#      rsync -t cannot see a copy that came out damaged at the same size and mtime, so the files a run creates are listed (run/mirror-new.list) and the
#      next run compares them by content (rsync -rcn: checksums only, a different mtime alone is not listed) and copies again any that differ, each copy flushed to the drive before it takes its name
#      (plat_copy_durable; `mirror-repaired` in backup.log). The run's own new files are flushed too (plat_fullsync) before they are read back.
#      The destination's COMPLETE_TO follows when every file did.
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
