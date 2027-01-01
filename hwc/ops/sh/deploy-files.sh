# Host files of a release (deploy.files_cmd), sourced by deploy-switch.sh: the command writes a root-relative tree into $OUT (it may read the
# host under $HOST_ROOT, for a file it only owns a block of); the switch makes the host match it, and can undo that. <state>/<svc>.files names
# what the last good switch installed, so a file a release no longer ships is removed with it. HWC_HOST_ROOT (tests): the host's root, else /.
hroot=$(hwc_env HOST_ROOT /)
files_list() { (cd "$1" && find . -type f | sed 's|^\./||' | LC_ALL=C sort); }
files_changed() {  # files_changed <tree> <installed list>: "+ path" to write, "- path" to remove
  files_list "$1" | while IFS= read -r f; do cmp -s "$1/$f" "$hroot/$f" || echo "+ $f"; done
  [ ! -r "$2" ] || while IFS= read -r f; do [ -e "$1/$f" ] || [ ! -e "$hroot/$f" ] || echo "- $f"; done < "$2"
}
files_put() {  # files_put <source> <path>: written whole or not at all
  mkdir -p "$(dirname "$hroot/$2")" && cp "$1" "$hroot/$2.new" && { chmod 644 "$hroot/$2.new" 2>/dev/null || :; } && mv -f "$hroot/$2.new" "$hroot/$2"
}
files_drop() { rm -f -- "${hroot:?}/${1:?}"; }  # files_drop <path>
files_apply() {  # files_apply <tree> <backup dir> <changes>: everything it replaces is kept in <backup dir> first
  rm -rf -- "${2:?}/files" && mkdir -p "$2/files" && : > "$2/added" || return 1
  printf '%s\n' "$3" | while read -r op f; do
    [ -n "$f" ] || continue
    if [ -e "$hroot/$f" ]; then mkdir -p "$(dirname "$2/files/$f")" && cp "$hroot/$f" "$2/files/$f" || exit 1
    else echo "$f" >> "$2/added"; fi
    if [ "$op" = + ]; then files_put "$1/$f" "$f" || exit 1; else files_drop "$f"; fi
  done || return 1
  sync  # (a FAT /boot has been left with an empty file by a power cut soon after a rename)
}
files_restore() {  # files_restore <backup dir>
  [ -d "$1/files" ] || return 0
  files_list "$1/files" | while IFS= read -r f; do files_put "$1/files/$f" "$f"; done
  while IFS= read -r f; do files_drop "$f"; done < "$1/added"
  sync
}
