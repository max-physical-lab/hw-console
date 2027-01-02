# Sourced (`. "$HWC_OPS_SH/plat.sh"`, from a POSIX sh or bash; HWC_OPS_SH is this directory: `hwc path ops`): the machine facts the tools need, the same on
# Darwin and Linux, so no script calls sysctl or stat -f by hand (their flags mean different things on each:
# on Linux `stat -f` is the filesystem, `stat -c` the file).
#   plat_os              darwin | linux
#   plat_ncpu            logical CPUs
#   plat_pcores          performance cores (Apple Silicon: hw.perflevel0; elsewhere: all CPUs)
#   plat_pcores_physical the same, physical cores (Linux: distinct package/core pairs of /sys topology, else nproc --all); what rtf.sh's quiet threshold counts
#   plat_membytes        physical RAM, bytes
#   plat_memgb           physical RAM, whole GB (rounded down)
#   plat_availgb         memory available to a new process, GB (macOS: free + inactive + speculative + purgeable pages of vm_stat; Linux: MemAvailable); HWC_PLAT_AVAIL_GB=<GB> or HWC_PLAT_AVAIL_FILE=<file, read at each call> (every HWC_<KEY> here is also read as <PREFIX>_<KEY>, ops-lib.sh hwc_env) overrides it (tests)
#   plat_swapping        1 when the machine is paging now, else 0 (macOS: kernel pressure level 4 = critical, or ≥ PLAT_SWAP_PAGES, default 256, swapouts in 1 s;
#                        not level 2 = warn: it holds for hours on a full compressor with 0 swapouts — 10-23 it blocked a 1 GB job 35 min;
#                        Linux: PSI memory some avg10 ≥ 10, else pswpout in 1 s); plat_availgb misses it (2026-10-23: 3 GB "available"
#                        while a laptop thrashed, 3.9 GB swap, load 90, CPU 38 % idle); PLAT_SWAPPING=0|1 or PLAT_SWAPPING_FILE overrides it (tests)
#   plat_swapused        MB of swap in use (macOS vm.swapusage, Linux SwapTotal − SwapFree); PLAT_SWAPUSED_MB or PLAT_SWAPUSED_FILE overrides it (tests)
#   plat_now             epoch seconds with milliseconds (macOS date has no %N)
#   plat_pstart <pid>    the process's start time as one word (empty: gone, or a zombie): with the pid it names one process, a recycled pid does not match
#   plat_tree <pid>      the descendants of <pid> (not itself), parents before children: "pid rss_kb" lines (ps -axo, the same flags on both)
#   plat_tree_rss <pid>  KB resident of <pid> and its descendants, summed (a shared page counts in each process: over, never under);
#                        PLAT_RSS_FILE ("<pid> <kb>" lines, read at each call) overrides a pid it names (tests). What lane-mem.sh charges a running job.
#   plat_footprint       "<pid> <phys_footprint KB>" of every process, macOS only (top's MEM: resident + compressed + swapped dirty pages, which ps rss
#                        leaves out; Linux prints nothing); PLAT_FOOT_FILE ("<pid> <kb>" lines, read at each call) replaces it (tests)
#   plat_machine         the ops table's host whose `ip` this machine has (ifconfig), else unknown; PLAT_MACHINE overrides it (tests)
#   plat_procsnap        "pid ppid rss_kb start" of every live, non-zombie process from ONE ps (start spelled as plat_pstart): a scan reads many pids' starts and trees without a ps each
#   plat_laneslots       lane.sh's half-GB slots here: 2·(RAM GB − LANE_RESERVE, default 4), at least 2; at most this host's `lane_slots_cap` in the
#                        table (LANE_SLOTS_CAP replaces the value, LANE_UNCAPPED lifts it)
#   plat_loadavg         the 1-minute load average
#   plat_mtime <file>    modification time, epoch seconds (0: missing)
#   plat_size <file>     size in bytes (0: missing)
#   plat_sha256 [file …] sha256sum or shasum -a 256 (whichever exists): "<sha256>  <file>" lines
#   plat_sha256_nocache FILE  the same for one file, read without the page cache (macOS F_NOCACHE; Linux O_DIRECT)
#   plat_fullsync FILE   make the drive hold the file's bytes now (macOS F_FULLFSYNC; Linux sync FILE): rsync closes a copy without that, and an exFAT
#                        volume (a user-space driver on macOS) was seen keeping the last partial 32 KiB of new files out of the disk (hw-console#19)
#   plat_copy_durable SRC DST  copy SRC to DST.part, plat_fullsync it, give it SRC's mtime, rename it over DST: a copy that is on the disk when it returns
#   plat_clone [cp flags] <src> <dst>  recursive copy as APFS clones (macOS cp -c) or reflinks (GNU cp --reflink=auto): the same bytes, no extra
#                        disk where the filesystem can; flags such as -H go before the paths
#   plat_boottime        the machine's boot time, epoch seconds (macOS kern.boottime; Linux /proc/stat btime); empty when unknown
# PLAT_OS=darwin|linux forces the branch. `nproc --all`: plain nproc obeys OMP_NUM_THREADS (=1 in the
# test env) and reported a 1-CPU box.
[ -n "${HWC_OPS_SH:-}" ] && [ -r "$HWC_OPS_SH/ops-lib.sh" ] || { echo "plat.sh: HWC_OPS_SH must name hwc/ops/sh (hwc path ops) before this file is sourced" >&2; exit 78; }
. "$HWC_OPS_SH/ops-lib.sh"
_hwc_pfx=$(ops_prefix)  # (once: hwc_env below runs in subshells)
case $(hwc_env PLAT_OS "$(uname -s)") in
  Darwin|darwin) _plat=darwin ;;
  *) _plat=linux ;;
esac
# The stat flavour is probed from the tool that is here, not taken from the OS branch: PLAT_OS=darwin on a GNU host (tests) must still read
# mtimes (BSD `stat -f` on GNU prints the filesystem, not the file). GNU stat takes -c; BSD stat rejects it.
if stat -c %Y / >/dev/null 2>&1; then _stat_gnu=1; else _stat_gnu=; fi
plat_os() { echo "$_plat"; }
plat_ncpu() {
  if [ "$_plat" = darwin ]; then sysctl -n hw.ncpu; else nproc --all; fi
}
plat_pcores() {
  if [ "$_plat" = darwin ]; then sysctl -n hw.perflevel0.logicalcpu 2>/dev/null || sysctl -n hw.ncpu; else nproc --all; fi
}
plat_pcores_physical() {
  if [ "$_plat" = darwin ]; then sysctl -n hw.perflevel0.physicalcpu 2>/dev/null || sysctl -n hw.physicalcpu; return; fi
  # Linux: the distinct (package, core) pairs of the CPU topology; nproc --all when /sys has none (a container, a VM)
  if [ -r /sys/devices/system/cpu/cpu0/topology/core_id ]; then
    for t in /sys/devices/system/cpu/cpu[0-9]*/topology; do echo "$(cat "$t/physical_package_id")-$(cat "$t/core_id")"; done | sort -u | wc -l | tr -d ' '
  else nproc --all; fi
}
plat_membytes() {
  if [ "$_plat" = darwin ]; then sysctl -n hw.memsize; else awk '/^MemTotal:/ { print $2 * 1024 }' /proc/meminfo; fi
}
plat_memgb() { echo $(($(plat_membytes) / 1073741824)); }
plat_availgb() {  # memory a new process can have without pushing the machine into swap, GB (one decimal)
  _pf=$(hwc_env PLAT_AVAIL_FILE); if [ -n "$_pf" ] && [ -r "$_pf" ]; then cat "$_pf"; return; fi  # tests: a file read at each call
  _pv=$(hwc_env PLAT_AVAIL_GB); if [ -n "$_pv" ]; then echo "$_pv"; return; fi
  if [ "$_plat" = darwin ]; then  # free + inactive + speculative + purgeable pages (the cache the kernel gives back)
    vm_stat | awk '/page size of/ { ps = $8 } /^Pages (free|inactive|speculative|purgeable):/ { gsub(/\./, "", $NF); n += $NF }
      END { printf "%.1f\n", n * ps / 1073741824 }'
  else awk '/^MemAvailable:/ { printf "%.1f\n", $2 / 1048576 }' /proc/meminfo; fi
}
plat_swapping() {  # paging now (see the header): a gate on "available" alone admits work into a thrashing machine
  _pf=$(hwc_env PLAT_SWAPPING_FILE); if [ -n "$_pf" ] && [ -r "$_pf" ]; then cat "$_pf"; return; fi  # tests: read at each call
  _pv=$(hwc_env PLAT_SWAPPING); if [ -n "$_pv" ]; then echo "$_pv"; return; fi
  _t=$(hwc_env PLAT_SWAP_PAGES 256)
  if [ "$_plat" = darwin ]; then
    [ "$(sysctl -n kern.memorystatus_vm_pressure_level 2>/dev/null || echo 1)" -lt 4 ] || { echo 1; return; }
    _a=$(vm_stat | awk '/^Swapouts:/ { gsub(/\./, "", $NF); print $NF }'); sleep 1
    _b=$(vm_stat | awk '/^Swapouts:/ { gsub(/\./, "", $NF); print $NF }')
  elif [ -r /proc/pressure/memory ]; then
    awk '/^some/ { split($2, a, "="); exit !(a[2] + 0 >= 10) }' /proc/pressure/memory && echo 1 || echo 0; return
  else
    _a=$(awk '/^pswpout/ { print $2 }' /proc/vmstat); sleep 1; _b=$(awk '/^pswpout/ { print $2 }' /proc/vmstat)
  fi
  [ $((${_b:-0} - ${_a:-0})) -ge "$_t" ] && echo 1 || echo 0
}
plat_swapused() {  # MB of swap in use: the watchdog (lane-mem.sh) reads its growth, not the level
  _pf=$(hwc_env PLAT_SWAPUSED_FILE); if [ -n "$_pf" ] && [ -r "$_pf" ]; then cat "$_pf"; return; fi
  _pv=$(hwc_env PLAT_SWAPUSED_MB); if [ -n "$_pv" ]; then echo "$_pv"; return; fi
  if [ "$_plat" = darwin ]; then  # total = 2048.00M  used = 1130.25M  free = 917.75M  (encrypted)
    sysctl -n vm.swapusage | awk '{ for (i = 1; i < NF; i++) if ($i == "used") { v = $(i + 2) + 0; if ($(i + 2) ~ /G$/) v *= 1024; printf "%.0f\n", v; exit } }'
  else awk '/^SwapTotal:/ { t = $2 } /^SwapFree:/ { f = $2 } END { printf "%.0f\n", (t - f) / 1024 }' /proc/meminfo; fi
}
plat_now() { perl -MTime::HiRes=time -e 'printf "%.3f\n", time'; }
plat_pstart() {  # a zombie (killed, its parent has not waited) is gone: it holds no memory and no children
  ps -o stat=,lstart= -p "$1" 2>/dev/null | awk '$1 !~ /^Z/ { $1 = ""; gsub(/ +/, "_"); print }'
}
plat_procsnap() {
  ps -axo pid=,ppid=,rss=,stat=,lstart= | awk '$4 !~ /^Z/ { s = ""; for (i = 5; i <= NF; i++) s = s "_" $i; print $1, $2, $3, s }'
}
plat_tree() {  # breadth first from <pid>: a parent before its children (a stop or a continue goes down the tree)
  ps -axo pid=,ppid=,rss= | awk -v root="$1" '
    { kid[$2] = kid[$2] " " $1; rss[$1] = $3 }
    END { q[0] = root; h = 0; t = 1
      seen[root] = 1  # a pid-reuse cycle in a non-atomic /proc scan must not loop
      while (h < t) { n = split(kid[q[h++]], c, " "); for (i = 1; i <= n; i++) if (!(c[i] in seen)) { seen[c[i]] = 1; q[t++] = c[i]; print c[i], rss[c[i]] } } }'
}
plat_used() {  # plat_used <dir>: the names directly under <dir> that a running process works in, has mapped, or was started with
  _pu=$(cd "$1" 2>/dev/null && pwd -P) || return 0
  { if [ "$_plat" = darwin ]; then lsof -nP -d cwd,txt -Fn 2>/dev/null | sed -n 's/^n//p'
    else
      readlink /proc/[0-9]*/cwd /proc/[0-9]*/exe 2>/dev/null
      cat /proc/[0-9]*/maps 2>/dev/null | awk '$6 ~ /^\// { print $6 }'
    fi
    ps -axo args= | tr ' =:' '\n\n\n'
  } | A="$_pu/" B="$1/" awk '{ for (i = 0; i < 2; i++) { p = i ? ENVIRON["B"] : ENVIRON["A"]
      if (index($0, p) == 1) { r = substr($0, length(p) + 1); sub(/\/.*/, "", r); print r } } }' | sort -u
}
plat_machine() {
  _pm=$(hwc_env PLAT_MACHINE); if [ -n "$_pm" ]; then echo "$_pm"; return; fi
  [ -n "$hwc_ops" ] || { echo unknown; return; }  # no table: no names to match (a table that is named but unreadable was refused at the source)
  _hosts=$(jq -r '.hosts | to_entries[] | "\(.value.ip) \(.key)"' "$hwc_ops") || { echo "plat.sh: cannot read the hosts of $hwc_ops" >&2; return 78; }
  ifconfig 2>/dev/null | HOSTS="$_hosts" awk 'BEGIN { n = split(ENVIRON["HOSTS"], l, "\n"); for (i = 1; i <= n; i++) { split(l[i], f, " "); name[f[1]] = f[2] } }
    $1 == "inet" && ($2 in name) { m = name[$2] } END { print m ? m : "unknown" }'
}
plat_footprint() {  # one top call is ~0.4 s for every process (623 MB against footprint(1)'s 624): lane-mem.sh caches it
  _pf=$(hwc_env PLAT_FOOT_FILE); if [ -n "$_pf" ]; then [ ! -r "$_pf" ] || cat "$_pf"; return 0; fi
  [ "$_plat" = darwin ] || return 0
  top -l 1 -n 100000 -stats pid,mem 2>/dev/null | awk '$1 ~ /^[0-9]+$/ && $2 ~ /^[0-9.]+[BKMGT]?[+-]?$/ {
    v = $2; sub(/[+-]$/, "", v); u = substr(v, length(v)); k = 1 / 1024
    if (u == "K") k = 1; else if (u == "M") k = 1024; else if (u == "G") k = 1048576; else if (u == "T") k = 1073741824
    if (u ~ /[BKMGT]/) sub(/.$/, "", v)
    printf "%s %d\n", $1, v * k }'
}
plat_tree_rss() {
  _pf=$(hwc_env PLAT_RSS_FILE)
  if [ -n "$_pf" ] && [ -r "$_pf" ]; then
    _k=$(awk -v p="$1" '$1 == p { print $2; exit }' "$_pf"); [ -z "$_k" ] || { echo "$_k"; return; }
  fi
  { ps -o rss= -p "$1" 2>/dev/null; plat_tree "$1" | awk '{ print $2 }'; } | awk '{ s += $1 } END { print s + 0 }'
}
plat_laneslots() {  # the lane's half-GB slots (lane.sh): 2·(RAM − LANE_RESERVE GB, default 4), at least 2; at most the cap of this host's `lane_slots_cap` (a laptop in use: heavy work lives on the always-on host)
  _cap=
  if [ -z "$(hwc_env LANE_UNCAPPED)" ] && [ -n "$hwc_ops" ]; then
    _hc=$(jq -r --arg h "$(plat_machine)" '.hosts[$h].lane_slots_cap // empty' "$hwc_ops") || { echo "plat.sh: cannot read the hosts of $hwc_ops" >&2; return 78; }
    [ -z "$_hc" ] || _cap=$(hwc_env LANE_SLOTS_CAP "$_hc")
  fi
  awk -v m="$(plat_memgb)" -v r="$(hwc_env LANE_RESERVE 4)" -v c="$_cap" 'BEGIN { x = int(2 * (m - r)); if (x < 2) x = 2; if (c != "" && x > c) x = c; print x }'
}
plat_diskgb() {  # free GB (whole) on the volume holding <path> (default .): df -k's "Available" column, the same on Darwin and Linux
  df -k "${1:-.}" | awk 'NR == 2 { print int($4 / 1048576) }'
}
plat_loadavg() {
  if [ "$_plat" = darwin ]; then sysctl -n vm.loadavg | awk '{ print $2 }'; else awk '{ print $1 }' /proc/loadavg; fi
}
plat_mtime() {
  [ -e "$1" ] || { echo 0; return; }
  if [ -n "$_stat_gnu" ]; then stat -c %Y "$1"; else stat -f %m "$1"; fi
}
plat_size() {
  [ -e "$1" ] || { echo 0; return; }
  if [ -n "$_stat_gnu" ]; then stat -c %s "$1"; else stat -f %z "$1"; fi
}
plat_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$@"; else shasum -a 256 "$@"; fi
}
plat_sha256_nocache() {  # plat_sha256_nocache <file>: "<sha256>  <file>" from reads that skip the page cache (a copy just written is otherwise read back from memory, whatever the disk got)
  if [ "$_plat" = darwin ]; then
    perl -MDigest::SHA -e 'open(F, "<", $ARGV[0]) or exit 1; fcntl(F, 48, 1); binmode F; my $d = Digest::SHA->new(256); $d->addfile(\*F); printf "%s  %s\n", $d->hexdigest, $ARGV[0]' "$1"  # 48 = F_NOCACHE
  else
    dd if="$1" bs=1M iflag=direct 2> /dev/null | sha256sum | sed "s|-\$|$1|"  # O_DIRECT
  fi
}
plat_fullsync() {  # plat_fullsync <file>
  if [ "$_plat" = darwin ]; then
    perl -e 'open(F, "+<", $ARGV[0]) or exit 1; fcntl(F, 51, 0) or exit 2' "$1"  # 51 = F_FULLFSYNC (flushes the drive's own cache as well)
  else
    sync "$1" 2> /dev/null || sync
  fi
}
plat_copy_durable() {  # plat_copy_durable <src> <dst>
  mkdir -p "$(dirname "$2")" && cp "$1" "$2.part" && plat_fullsync "$2.part" && touch -r "$1" "$2.part" && mv -f "$2.part" "$2"
}
plat_clone() {  # macOS: cp -cR (APFS clone); Linux: cp -R --reflink=auto (falls back to a copy); extra arguments are cp's own flags
  if [ "$_plat" = darwin ]; then cp -cR "$@"; else cp -R --reflink=auto "$@"; fi
}
plat_boottime() {  # the machine's boot time, epoch seconds (whole): a record of a job says which boot it ran in (the job records); empty when unknown
  if [ "$_plat" = darwin ]; then sysctl -n kern.boottime | sed -n 's/.*sec = \([0-9]*\).*/\1/p'; else awk '/^btime/ { print $2 }' /proc/stat; fi
}

# Opt-in switches are ON only for a value other than empty, 0, false, no or off. Every tool tests them with `[ -n "$(hwc_env <NAME>)" ]`,
# so LOCAL=0 would mean ON. Normalized once here, for every script that sources this file and for its children.
for _plat_f in LOCAL LANE_UNCAPPED NO_STAGES; do
  for _plat_n in "HWC_$_plat_f" ${_hwc_pfx:+"${_hwc_pfx}_$_plat_f"}; do
    eval "_plat_v=\${$_plat_n:-}"
    case $_plat_v in 0|false|False|FALSE|no|No|NO|off|Off|OFF) unset "$_plat_n" ;; esac
  done
done
unset _plat_f _plat_n _plat_v
# plat_lockf_cmd <dir with lockf.sh>: the lockf(1) command word for this platform, for a caller to run as $lockf_cmd -k -s -t 0 <file> <command…>.
# Darwin: lockf itself (so a process list reads the same as it always did). Linux has no lockf: lockf.sh (hwc/ops/sh, or the project's wrapper of it), run by sh.
plat_lockf_cmd() {
  if [ "$_plat" = darwin ]; then echo lockf; else echo "sh $1/lockf.sh"; fi
}
