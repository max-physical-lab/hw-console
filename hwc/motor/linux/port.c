/* The controller on a Linux computer: the same core and wire codec as the chip's image, with this file as the port.
 *
 *   port --can <slcan tty> [one per bus] --link <path> [--state <file>] [--stats]
 *
 * --can: a CAN adapter that keeps its own slcan firmware. --link: the path this process makes into a pty that speaks the
 * controller's USB protocol; the host opens it as it opens the board. The link is removed however this process ends (SIGKILL apart:
 * the service manager removes it). --state (default: <link>.angles): where the axes last stood, each drive's angle at its last 0x92,
 * whether the supply was wanted and the machine on; kept across a restart of this process (on a RAM disk: a reboot forgets it). One thread: pselect until the core's next wake.
 *
 * What the adapter cannot tell is not made up: no frame's end on the bus (FW_BUS_STAMPS=0: no slot is locked to a drive's
 * tick), no TX-complete report, and HEALTH's TEC/REC are 255 ("not available").
 *
 * The motor supply keeps its state when this process ends (the host switches it), so a start asks the drives: one that answers
 * means the supply is on, and the core boots as after a reset with the drives live (held, never released), never as after a
 * switch-off; the angles kept in --state take the drives back with no write (FW_ADOPT_ORIGIN), and a machine that was on goes on.
 * A powered bus that falls silent is the supply gone from outside: the machine says so, keeps asking, and boots the drives anew when
 * they come back from their power-up.
 * The adapter reports no lost frame, so: no F5 to a drive until it confirmed its 0x92; frames the adapter still holds are
 * purged when the supply changes; a bus that stays silent with the supply on is reopened. What does not recover ends the
 * process (the service manager starts it again); the drives hold the last position they were given. */
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <sys/file.h>
#include <stdio.h>
#include <stdlib.h>
#include <stddef.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <termios.h>
#include <time.h>
#include <unistd.h>

#include "board.h"
#include "fw_app.h"
#include "fw_canbits.h"
#include "fw_internal.h"

#if FW_BUS_STAMPS
#error "the Linux port reports no frame's end on the bus: build with -DFW_BUS_STAMPS=0"
#endif
_Static_assert((long)FW_CAN_RATE == 500000L, "S6 is 500 kbit/s");

#ifndef FW_ID
#define FW_ID 0U
#endif

#define UP_RING 4096     /* bytes on their way to the host */
#define CAN_PENDING 96   /* bytes an adapter has not taken yet: about the chip's 3-frame TX FIFO */
#define MIN_WAIT_S 50e-6
#define REOPEN_S 0.05    /* between an adapter's close and its open */
#define ZERO_S 0.1       /* a drive's confirmation of 0x92 */
#define SILENT_S 1.0     /* a powered bus with requests out and no line: reopened, then given up */
#define ASK_S 2.0        /* at start: how long the drives are asked before the supply counts as off */
#define UP_S 2.5         /* the drives' power-up: silence before it is over says nothing */
#define PROBE_S 0.05     /* supply lost: how often the drives are asked; a drive powering up says 0x3A = 0 for 0.23 s, which is not missed */
#define PURGE_S 1.0      /* supply lost: how often what the adapters could not send is dropped */
#define RESUME_S 5.0     /* how long the Enable that goes on after a restart is asked */
#define LATE_BINS 6      /* wake lateness: under 0.1, 0.5, 1.1, 5, 20 ms, and above */

typedef struct {
    int fd;
    char in[256], out[256];
    size_t in_n, out_n;
    double heard, reopen_at; /* the last line from it; when to open it again (0: it is open) */
    unsigned unanswered;     /* requests since that line */
    bool reopened;           /* for its present silence */
} can_bus;

static fw_app app;
static can_bus can[FW_NB];
static int link_fd = -1;
static double zero_by[FW_N]; /* when drive i's 0x92 must be confirmed (0: none out) */
static struct kept {         /* the --state file */
    double q[FW_N];          /* each axis' last angle, NaN: none */
    double c[FW_N];          /* its angle at its drive's last 0x92, NaN: not known to be that drive's zero */
    uint32_t wanted, on;     /* the supply was wanted on; the machine was on */
} *kept;
static bool recall;          /* started with the supply wanted: the kept angles are the CONFIG's references */
static bool resume;          /* the machine was on when the last process ended: on again once the drives are taken back */
static bool lost;            /* the supply is wanted and the drives do not answer */
static double probe_at, purge_at, resume_by;
static const char *link_path;
static uint8_t up[UP_RING];
static size_t up_n;
static unsigned long bells, odd_lines, strays, skipped_ticks, late_bin[LATE_BINS];
static double late_max;
static volatile sig_atomic_t quit;

static double now_s(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (double)t.tv_sec + (double)t.tv_nsec * 1e-9;
}

/* (at any exit, and in a crash's signal handler: unlink is async-signal-safe) */
static void link_drop(void) {
    if (link_path) unlink(link_path);
}

static void crashed(int sig) {
    link_drop();
    raise(sig); /* (SA_RESETHAND: the default action now) */
}

static void die(const char *what) {
    perror(what);
    exit(1);
}

static void gone(const char *why) {
    fprintf(stderr, "%s\n", why);
    exit(1);
}

static void drain(int fd, void *buf, size_t *n) {
    while (*n) {
        ssize_t w = write(fd, buf, *n);
        if (w < 0 && (errno == EAGAIN || errno == EINTR)) return;
        if (w <= 0) die("write");
        *n -= (size_t)w;
        memmove(buf, (char *)buf + w, *n);
    }
}

/* ---- the core's ports ---- */
static bool can_tx(void *ctx, int bus, const fw_frame *f) {
    (void)ctx;
    can_bus *c = &can[bus];
    if (c->out_n > CAN_PENDING || c->reopen_at != 0.0) return false;
    int leg = fw_leg_of(&app.core, bus, f->id);
    if (leg >= 0 && f->d[0] == 0xF5 && zero_by[leg] != 0.0) return true; /* its coordinate is not known to be zeroed yet */
    if (leg >= 0 && f->d[0] == 0x92) zero_by[leg] = now_s() + ZERO_S;
    int n = sprintf(c->out + c->out_n, "t%03X%u", (unsigned)f->id, (unsigned)f->dlc);
    for (int i = 0; i < f->dlc; i++) n += sprintf(c->out + c->out_n + n, "%02X", f->d[i]);
    c->out[c->out_n + n++] = '\r';
    c->out_n += (size_t)n;
    c->unanswered++;
    drain(c->fd, c->out, &c->out_n);
    return true;
}

static void can_queue(can_bus *c, const char *word) {
    size_t n = strlen(word);
    if (n > sizeof c->out - c->out_n) gone("adapter takes nothing");
    memcpy(c->out + c->out_n, word, n);
    c->out_n += n;
    drain(c->fd, c->out, &c->out_n);
}

/* closed and, REOPEN_S later, open again: what the adapter still holds for a bus that did not take it is dropped */
static void can_reopen(can_bus *c) {
    if (c->reopen_at == 0.0) can_queue(c, "\rC\r");
    c->reopen_at = now_s() + REOPEN_S;
}

static void mpwr_set(void *ctx, bool on) {
    (void)ctx;
    (void)on;
    lost = false;
    for (int b = 0; b < FW_NB; b++) can_reopen(&can[b]), can[b].unanswered = 0;
    memset(zero_by, 0, sizeof zero_by); /* (what a drive owed is gone with its power) */
}

/* 0x3A (enabled?) to drive i, by this file */
static void ask(int i) {
    char line[16];
    unsigned id = (unsigned)i + 1;
    sprintf(line, "t%03X23A%02X\r", id, (id + 0x3AU) & 0xFFU);
    can_queue(&can[i / FW_PER_BUS], line);
}

/* the drives are silent with the supply wanted: as the core's switch-off (every angle a reference, nothing sent to a drive), but the
 * supply stays wanted, so the host leaves it as it is */
static void supply_lost(double now) {
    fw_supply(&app.core, now, false);
    app.core.has_fault = false;
    app.core.fault[0] = 0;
    fw_say(&app.core, "motor supply lost: the drives do not answer; they are set up again when the supply is back");
    memset(zero_by, 0, sizeof zero_by);
    lost = true;
    probe_at = purge_at = now;
}

/* the first answer after a loss. Disabled: powering up (or never enabled): booted anew, their power-up waited out. Enabled: they kept
 * their power, or this missed their power-up: a new process takes them back with its checks */
static void supply_back(double now, bool enabled) {
    if (enabled) gone("the drives answer and hold: restarting to take them back");
    lost = false;
    app.mpwr.since = now;
    for (int b = 0; b < FW_NB; b++) can[b].unanswered = 0, can[b].reopened = false;
    fw_supply(&app.core, now, true);
}

/* the adapters' timers: the reopening, the silence of a powered bus, the zeros not confirmed */
static void can_watch(double now) {
    for (int b = 0; b < FW_NB; b++) {
        can_bus *c = &can[b];
        if (c->reopen_at != 0.0 && now >= c->reopen_at) c->reopen_at = 0.0, c->heard = now, can_queue(c, "O\r");
        bool silent = !lost && app.mpwr.on && now - app.mpwr.since > UP_S && c->unanswered >= 3 && c->reopen_at == 0.0 && now - c->heard > SILENT_S;
        if (silent && c->reopened) supply_lost(now);
        else if (silent) c->reopened = true, can_reopen(c);
    }
    if (lost && now >= purge_at) {
        purge_at = now + PURGE_S;
        for (int b = 0; b < FW_NB; b++) can_reopen(&can[b]);
    }
    if (lost && now >= probe_at) {
        probe_at = now + PROBE_S;
        for (int i = 0; i < FW_N; i++) {
            can_bus *c = &can[i / FW_PER_BUS];
            if (c->reopen_at == 0.0 && c->out_n <= CAN_PENDING) ask(i);
        }
    }
    for (int i = 0; i < FW_N; i++)
        if (zero_by[i] != 0.0 && now > zero_by[i]) gone("a drive did not confirm its zero (0x92)");
}

static bool usb_write(void *ctx, const uint8_t *p, size_t n, bool droppable) {
    (void)ctx;
    if ((droppable && up_n) || n > sizeof up - up_n) return false;
    memcpy(up + up_n, p, n);
    up_n += n;
    drain(link_fd, up, &up_n);
    return true;
}

static void console(void *ctx, const char *line) {
    (void)ctx;
    fprintf(stderr, "%s\n", line);
}

static void can_ec(void *ctx, int bus, uint8_t *tec, uint8_t *rec) {
    (void)ctx;
    (void)bus;
    *tec = *rec = 255;
}

/* ---- the adapters ---- */
static void raw(int fd) {
    struct termios t;
    if (tcgetattr(fd, &t)) die("tcgetattr");
    cfmakeraw(&t);
    if (tcsetattr(fd, TCSANOW, &t)) die("tcsetattr");
}

static void can_say(int fd, const char *s) {
    if (write(fd, s, strlen(s)) != (ssize_t)strlen(s)) die("adapter");
    usleep(50000);
}

static void can_open(can_bus *c, const char *path) {
    c->fd = open(path, O_RDWR | O_NOCTTY | O_NONBLOCK);
    if (c->fd < 0) die(path);
    raw(c->fd);
    if (flock(c->fd, LOCK_EX | LOCK_NB)) die("adapter in use");
    can_say(c->fd, "\rC\r"); /* (the bare CR ends a line a killed process left half written) */
    tcflush(c->fd, TCIOFLUSH);
    can_say(c->fd, "S6\r");
    can_say(c->fd, "O\r");
}

static int hex(char c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'A' && c <= 'F' ? c - 'A' + 10 : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1; }

/* one slcan line "tIIILDD..": a standard data frame; false: something else (nothing of it reaches the core) */
static bool can_line(int bus, const char *s, size_t n, double now) {
    if (n < 5 || s[0] != 't') return false;
    int a = hex(s[1]), b = hex(s[2]), c = hex(s[3]), dlc = hex(s[4]);
    if (a < 0 || b < 0 || c < 0 || dlc < 0 || dlc > 8 || n != 5 + 2 * (size_t)dlc) return false; /* (two lines run together are neither) */
    uint8_t d[8];
    for (int i = 0; i < dlc; i++) {
        int h = hex(s[5 + 2 * i]), l = hex(s[6 + 2 * i]);
        if (h < 0 || l < 0) return false;
        d[i] = (uint8_t)(h << 4 | l);
    }
    int leg = fw_leg_of(&app.core, bus, (unsigned)(a << 8 | b << 4 | c));
    can[bus].heard = now, can[bus].unanswered = 0, can[bus].reopened = false;
    if (leg >= 0 && dlc >= 2 && d[0] == 0x92 && d[1] == 1) zero_by[leg] = 0.0;
    if (leg < 0) strays++;
    else if (lost) {
        if (dlc == 3 && d[0] == 0x3A) supply_back(now, d[1] != 0);
    }
    else fw_can_rx(&app.core, now, leg, d, (uint8_t)dlc, now); /* (the end of the frame: when it was read) */
    return true;
}

static void can_read(int bus) {
    can_bus *c = &can[bus];
    ssize_t r = read(c->fd, c->in + c->in_n, sizeof c->in - c->in_n);
    if (r < 0 && (errno == EAGAIN || errno == EINTR)) return;
    if (r <= 0) die("adapter gone");
    c->in_n += (size_t)r;
    double now = now_s();
    size_t from = 0;
    for (size_t i = 0; i < c->in_n; i++) {
        if (c->in[i] != '\r' && c->in[i] != '\a') continue;
        if (c->in[i] == '\a') bells++; /* (the adapter refused a line) */
        else if (i > from && !can_line(bus, c->in + from, i - from, now)) odd_lines++;
        from = i + 1;
    }
    c->in_n -= from;
    memmove(c->in, c->in + from, c->in_n);
    if (c->in_n == sizeof c->in) c->in_n = 0, odd_lines++;
}

/* what the drives say to 0x3A (enabled?), asked again for ASK_S: DRIVES_HOLD as soon as one is enabled; DRIVES_FREE when those that
 * answer are all disabled (released, or still powering up); DRIVES_SILENT when none does (the supply off, or a bus fault, which looks
 * the same: nothing reaches a drive either way) */
enum { DRIVES_SILENT, DRIVES_HOLD, DRIVES_FREE };

static int drives_say(void) {
    unsigned heard = 0;
    char in[FW_NB][256];
    size_t n[FW_NB] = {0};
    for (double until = now_s() + ASK_S; now_s() < until && heard != FW_ALL_LEGS;) {
        for (int i = 0; i < FW_N; i++)
            if (!(heard >> i & 1)) ask(i);
        double end = now_s() + 0.05;
        while (now_s() < end) {
            for (int b = 0; b < FW_NB; b++) {
                ssize_t r = read(can[b].fd, in[b] + n[b], sizeof in[b] - n[b]);
                if (r <= 0) continue;
                n[b] += (size_t)r;
                size_t from = 0;
                for (size_t k = 0; k < n[b]; k++) {
                    if (in[b][k] != '\r' && in[b][k] != '\a') continue;
                    const char *s = in[b] + from; /* tIII33AssCC */
                    if (k - from == 11 && s[0] == 't' && s[4] == '3' && s[5] == '3' && s[6] == 'A') {
                        int id = hex(s[3]) + 16 * hex(s[2]);
                        if (id >= 1 && id <= FW_N) {
                            if (s[7] != '0' || s[8] != '0') return DRIVES_HOLD;
                            heard |= 1u << (id - 1);
                        }
                    }
                    from = k + 1;
                }
                n[b] -= from;
                memmove(in[b], in[b] + from, n[b]);
                if (n[b] == sizeof in[b]) n[b] = 0;
            }
            usleep(1000);
        }
    }
    return heard ? DRIVES_FREE : DRIVES_SILENT;
}

/* ---- the angles kept across a restart ---- */
static void kept_open(const char *path) {
    int fd = open(path, O_RDWR | O_CREAT, 0644);
    struct stat st;
    if (fd < 0 || fstat(fd, &st)) die(path);
    bool fresh = st.st_size != (off_t)sizeof *kept;
    if (fresh && ftruncate(fd, sizeof *kept)) die(path);
    kept = mmap(NULL, sizeof *kept, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (kept == MAP_FAILED) die(path);
    close(fd);
    for (int i = 0; fresh && i < FW_N; i++) kept->q[i] = kept->c[i] = NAN;
    if (fresh) kept->wanted = kept->on = 0;
}

/* after what the host sent: its CONFIG taken, an axis with no reference of its own gets the kept one, once */
static void kept_recall(void) {
    if (!recall || !app.core.cal_valid) return;
    recall = false;
    for (int i = 0; i < FW_N; i++) {
        fw_leg *l = &app.core.leg[i];
        if (app.core.qok_mask >> i & 1) continue;
        if (!isfinite(l->q_ref)) l->q_ref = kept->q[i];
        l->c_ref = kept->c[i];
    }
}

static void kept_note(void) {
    for (int i = 0; i < FW_N; i++) {
        const fw_leg *l = &app.core.leg[i];
        if (!(app.core.qok_mask >> i & 1) || !isfinite(l->q)) continue;
        kept->q[i] = l->q;
        /* a drive re-enabled or tripped counts from elsewhere until its next 0x92 */
        bool zeroed = !(app.core.unzeroed >> i & 1) && zero_by[i] == 0.0 && l->drive != DV_TRIPPED && l->drive != DV_CLEARING;
        kept->c[i] = zeroed ? l->c : NAN;
    }
    kept->wanted = app.mpwr.on;
    if (!resume) kept->on = app.core.state == FW_ON;
}

/* the Enable that goes on after a restart: a machine that was on, its drives all taken back holding. A Stop or a new fault on the way
 * ends it: then the person's Enable */
static void resume_on(double now) {
    if (!resume || lost || app.core.state == FW_BOOTING) return;
    if (!resume_by) resume_by = now + RESUME_S;
    bool held = app.core.state == FW_FAULT && app.core.held_mask == FW_ALL_LEGS && app.core.qok_mask == FW_ALL_LEGS;
    if (!held || app.core.braked || app.core.relapse || now > resume_by || fw_power(&app.core, now, FW_POWER_ENABLE)) resume = false;
}

/* ---- the host's link ---- */
static void link_open(const char *path) {
    link_fd = posix_openpt(O_RDWR | O_NOCTTY);
    if (link_fd < 0 || grantpt(link_fd) || unlockpt(link_fd)) die("pty");
    const char *name = ptsname(link_fd);
    int held = open(name, O_RDWR | O_NOCTTY); /* kept open: a host that leaves is not an error on this side */
    if (held < 0) die(name);
    raw(held);
    if (fcntl(link_fd, F_SETFL, O_NONBLOCK)) die("fcntl");
    unlink(path);
    if (symlink(name, path)) die(path);
}

/* the service manager's notification (sd_notify(3)'s datagram, no library): nothing to tell when not run by one */
static void notify(const char *word) {
    const char *path = getenv("NOTIFY_SOCKET");
    if (!path) return;
    struct sockaddr_un a = {.sun_family = AF_UNIX};
    size_t n = strlen(path);
    if (n >= sizeof a.sun_path) return;
    memcpy(a.sun_path, path, n);
    if (a.sun_path[0] == '@') a.sun_path[0] = 0; /* (an abstract socket) */
    int fd = socket(AF_UNIX, SOCK_DGRAM, 0);
    if (fd < 0) return;
    sendto(fd, word, strlen(word), 0, (struct sockaddr *)&a, (socklen_t)(offsetof(struct sockaddr_un, sun_path) + n));
    close(fd);
}

static void stop(int sig) {
    (void)sig;
    quit = 1;
}

static void note_late(double late) {
    static const double edge[LATE_BINS - 1] = {1e-4, 5e-4, 1.1e-3, 5e-3, 2e-2};
    int k = 0;
    while (k < LATE_BINS - 1 && late >= edge[k]) k++;
    late_bin[k]++;
    if (late > late_max) late_max = late;
}

int main(int argc, char **argv) {
    const char *dev[FW_NB] = {0}, *link = NULL, *state = NULL;
    char beside[512];
    int ndev = 0;
    bool stats = false;
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--can") && i + 1 < argc && ndev < FW_NB) dev[ndev++] = argv[++i];
        else if (!strcmp(argv[i], "--link") && i + 1 < argc) link = argv[++i];
        else if (!strcmp(argv[i], "--state") && i + 1 < argc) state = argv[++i];
        else if (!strcmp(argv[i], "--stats")) stats = true;
        else ndev = -1;
        if (ndev < 0) break;
    }
    if (ndev != FW_NB || !link) {
        fprintf(stderr, "usage: port --can <slcan tty> (%d of them) --link <path> [--state <file>] [--stats]\n", FW_NB);
        return 2;
    }
    struct sched_param sp = {.sched_priority = 80};
    if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp) || mlockall(MCL_CURRENT | MCL_FUTURE)) perror("no real-time priority (LimitRTPRIO, LimitMEMLOCK)");
    struct sigaction sa = {.sa_handler = stop};
    sigaction(SIGINT, &sa, NULL);
    sigaction(SIGTERM, &sa, NULL);
    struct sigaction crash = {.sa_handler = crashed, .sa_flags = (int)SA_RESETHAND};
    static const int CRASH[] = {SIGABRT, SIGSEGV, SIGBUS, SIGFPE, SIGILL};
    for (size_t i = 0; i < sizeof CRASH / sizeof *CRASH; i++) sigaction(CRASH[i], &crash, NULL);
    unlink(link); /* (a killed predecessor's: its pts may be another's by now) */
    link_path = link;
    atexit(link_drop);
    fw_can_bits_init();
    for (int b = 0; b < FW_NB; b++) can_open(&can[b], dev[b]);
    if (!state) snprintf(beside, sizeof beside, "%s.angles", link), state = beside;
    kept_open(state);
    int drives = BOARD_DRIVES_SWITCHED ? drives_say() : DRIVES_SILENT;
    bool powered = BOARD_DRIVES_SWITCHED && (drives != DRIVES_SILENT || kept->wanted);
    recall = powered;
    resume = powered && kept->on;
    fw_cfg_t cfg;
    fw_cfg_default(&cfg);
    cfg.fw_id = FW_ID;
    cfg.drives_switched = BOARD_DRIVES_SWITCHED && !powered; /* (the core's word for: it starts with the switch off) */
    fw_app_port io = {.can_tx = can_tx, .usb_write = usb_write, .console = console, .can_ec = can_ec, .mpwr_set = mpwr_set};
    fw_app_init(&app, &cfg, &io, FW_RESET_SOFTWARE, now_s());
    if (powered) app.mpwr.on = app.mpwr_pin = true;
    if (powered && drives == DRIVES_FREE) fw_supply(&app.core, now_s(), true); /* (none holds: their power-up is waited out) */
    if (powered && drives == DRIVES_SILENT) supply_lost(now_s());
    link_open(link);
    notify("READY=1");

    double fed = 0.0;
    while (!quit) {
        double now = now_s(), wake = fw_next_wake(&app.core);
        if (!(wake < now + 0.01)) wake = now + 0.01;
        /* (the core says "now" as a time in the past, -inf too, until what it waits for has gone: never a spin at RT priority) */
        double wait = wake - now > MIN_WAIT_S ? wake - now : MIN_WAIT_S;
        struct timespec ts = {(time_t)wait, (long)((wait - floor(wait)) * 1e9)};
        fd_set rd, wr;
        FD_ZERO(&rd);
        FD_ZERO(&wr);
        int top = link_fd;
        FD_SET(link_fd, &rd);
        if (up_n) FD_SET(link_fd, &wr);
        for (int b = 0; b < FW_NB; b++) {
            FD_SET(can[b].fd, &rd);
            if (can[b].out_n) FD_SET(can[b].fd, &wr);
            if (can[b].fd > top) top = can[b].fd;
        }
        double asked = now + wait;
        int got = pselect(top + 1, &rd, &wr, NULL, &ts, NULL);
        if (got < 0 && errno != EINTR) die("pselect");
        if (got == 0) note_late(now_s() - asked); /* the scheduler's lateness: a wait that ran out */
        if (got > 0) {
            for (int b = 0; b < FW_NB; b++) {
                if (FD_ISSET(can[b].fd, &rd)) can_read(b);
                if (FD_ISSET(can[b].fd, &wr)) drain(can[b].fd, can[b].out, &can[b].out_n);
            }
            if (FD_ISSET(link_fd, &rd)) {
                uint8_t in[512];
                ssize_t r = read(link_fd, in, sizeof in);
                if (r > 0) fw_app_rx(&app, now_s(), in, (size_t)r), kept_recall();
            }
            if (FD_ISSET(link_fd, &wr)) drain(link_fd, up, &up_n);
        }
        now = now_s();
        double due = fw_next_wake(&app.core);
        if (due <= now) {
            /* timer ticks that were slept through are skipped, not sent in a burst: the F5 sent is the present target */
            while (app.core.tim_next + app.core.cfg.tim_period <= now) {
                app.core.tim_next += app.core.cfg.tim_period;
                app.core.tim_k++;
                skipped_ticks++;
            }
            fw_run(&app.core, now);
        }
        can_watch(now);
        resume_on(now);
        kept_note();
        if (now - fed >= 0.2) fed = now, notify("WATCHDOG=1"); /* (fed by this loop, so a hang of it is a restart) */
    }
    for (int b = 0; b < FW_NB; b++) drain(can[b].fd, can[b].out, &can[b].out_n), can_say(can[b].fd, "\rC\r");
    unlink(link);
    if (stats)
        fprintf(stderr, "wake late <0.1ms %lu, <0.5 %lu, <1.1 %lu, <5 %lu, <20 %lu, over %lu; max %.2f ms; ticks skipped %lu; bells %lu, odd lines %lu, strays %lu\n",
                late_bin[0], late_bin[1], late_bin[2], late_bin[3], late_bin[4], late_bin[5], late_max * 1e3, skipped_ticks, bells, odd_lines, strays);
    return 0;
}
