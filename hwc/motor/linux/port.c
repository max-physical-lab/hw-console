/* The controller on a Linux computer: the same core and wire codec as the chip's image, with this file as the port.
 *
 *   port --can <slcan tty> [one per bus] --link <path> [--state <file>] [--stats]
 *
 * --can: a CAN adapter that keeps its own slcan firmware. --link: the path this process makes into a pty that speaks the
 * controller's USB protocol; the host opens it as it opens the board. --state (default: <link>.angles): where the axes last stood,
 * kept across a restart of this process (on a RAM disk: a reboot forgets it). One thread: pselect until the core's next wake.
 *
 * What the adapter cannot tell is not made up: no frame's end on the bus (FW_BUS_STAMPS=0: no slot is locked to a drive's
 * tick), no TX-complete report, and HEALTH's TEC/REC are 255 ("not available").
 *
 * The motor supply keeps its state when this process ends (the host switches it), so a start asks the drives: one that answers
 * means the supply is on, and the core boots as after a reset with the drives live (held, never released), never as after a
 * switch-off; the angles kept in --state are the references it takes the drives' whole turns from (FW_ADOPT_ORIGIN).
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
static double *kept;         /* the --state file: each axis' last angle, NaN: none */
static bool recall;          /* started under powered drives: the kept angles are the CONFIG's references */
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
    for (int b = 0; b < FW_NB; b++) can_reopen(&can[b]), can[b].unanswered = 0;
    memset(zero_by, 0, sizeof zero_by); /* (what a drive owed is gone with its power) */
}

/* the adapters' timers: the reopening, the silence of a powered bus, the zeros not confirmed */
static void can_watch(double now) {
    for (int b = 0; b < FW_NB; b++) {
        can_bus *c = &can[b];
        if (c->reopen_at != 0.0 && now >= c->reopen_at) c->reopen_at = 0.0, c->heard = now, can_queue(c, "O\r");
        bool silent = app.mpwr.on && now - app.mpwr.since > UP_S && c->unanswered >= 3 && c->reopen_at == 0.0 && now - c->heard > SILENT_S;
        if (silent && c->reopened) gone("a powered bus stays silent");
        if (silent) c->reopened = true, can_reopen(c);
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

/* whether any drive answers 0x3A (enabled?), asked again for ASK_S: then the supply is on. Silence is not proof it is off (a bus fault
 * looks the same), but then nothing reaches a drive either way */
static bool drives_answer(void) {
    for (double until = now_s() + ASK_S; now_s() < until;) {
        for (int i = 0; i < FW_N; i++) {
            char line[16];
            unsigned id = (unsigned)i + 1;
            sprintf(line, "t%03X23A%02X\r", id, (id + 0x3AU) & 0xFFU);
            can_queue(&can[i / FW_PER_BUS], line);
        }
        double end = now_s() + 0.05;
        while (now_s() < end) {
            for (int b = 0; b < FW_NB; b++) {
                char in[256];
                ssize_t r = read(can[b].fd, in, sizeof in - 1);
                if (r > 0 && memchr(in, 't', (size_t)r)) return true;
            }
            usleep(1000);
        }
    }
    return false;
}

/* ---- the angles kept across a restart ---- */
static void kept_open(const char *path) {
    int fd = open(path, O_RDWR | O_CREAT, 0644);
    struct stat st;
    if (fd < 0 || fstat(fd, &st)) die(path);
    bool fresh = st.st_size != FW_N * sizeof *kept;
    if (fresh && ftruncate(fd, FW_N * sizeof *kept)) die(path);
    kept = mmap(NULL, FW_N * sizeof *kept, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (kept == MAP_FAILED) die(path);
    close(fd);
    for (int i = 0; fresh && i < FW_N; i++) kept[i] = NAN;
}

/* after what the host sent: its CONFIG taken, an axis with no reference of its own gets the kept one, once */
static void kept_recall(void) {
    if (!recall || !app.core.cal_valid) return;
    recall = false;
    for (int i = 0; i < FW_N; i++)
        if (!isfinite(app.core.leg[i].q_ref) && !(app.core.qok_mask >> i & 1)) app.core.leg[i].q_ref = kept[i];
}

static void kept_note(void) {
    for (int i = 0; i < FW_N; i++)
        if ((app.core.qok_mask >> i & 1) && isfinite(app.core.leg[i].q)) kept[i] = app.core.leg[i].q;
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
    fw_can_bits_init();
    for (int b = 0; b < FW_NB; b++) can_open(&can[b], dev[b]);
    bool powered = BOARD_DRIVES_SWITCHED && drives_answer();
    if (!state) snprintf(beside, sizeof beside, "%s.angles", link), state = beside;
    kept_open(state);
    recall = powered;
    link_open(link);
    fw_cfg_t cfg;
    fw_cfg_default(&cfg);
    cfg.fw_id = FW_ID;
    cfg.drives_switched = BOARD_DRIVES_SWITCHED && !powered; /* (the core's word for: it starts with the switch off) */
    fw_app_port io = {.can_tx = can_tx, .usb_write = usb_write, .console = console, .can_ec = can_ec, .mpwr_set = mpwr_set};
    fw_app_init(&app, &cfg, &io, FW_RESET_SOFTWARE, now_s());
    if (powered) app.mpwr.on = app.mpwr_pin = true;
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
