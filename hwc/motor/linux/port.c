/* The controller on a Linux computer: the same core and wire codec as the chip's image, with this file as the port.
 *
 *   port --can <slcan tty> [one per bus] --link <path> [--stats]
 *
 * --can: a CAN adapter that keeps its own slcan firmware. --link: the path this process makes into a pty that speaks the
 * controller's USB protocol; the host opens it as it opens the board. One thread: pselect until the core's next wake.
 *
 * What the adapter cannot tell is not made up: no frame's end on the bus (FW_BUS_STAMPS=0: no slot is locked to a drive's
 * tick), no TX-complete report, and HEALTH's TEC/REC are 255 ("not available"). A lost adapter ends the process (the service
 * manager starts it again); the drives hold the last position they were given. */
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <stddef.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/select.h>
#include <sys/socket.h>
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
#define LATE_BINS 6      /* wake lateness: under 0.1, 0.5, 1.1, 5, 20 ms, and above */

typedef struct {
    int fd;
    char in[256], out[256];
    size_t in_n, out_n;
} can_bus;

static fw_app app;
static can_bus can[FW_NB];
static int link_fd = -1;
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
    if (c->out_n > CAN_PENDING) return false;
    int n = sprintf(c->out + c->out_n, "t%03X%u", (unsigned)f->id, (unsigned)f->dlc);
    for (int i = 0; i < f->dlc; i++) n += sprintf(c->out + c->out_n + n, "%02X", f->d[i]);
    c->out[c->out_n + n++] = '\r';
    c->out_n += (size_t)n;
    drain(c->fd, c->out, &c->out_n);
    return true;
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
    can_say(c->fd, "C\r");
    tcflush(c->fd, TCIOFLUSH);
    can_say(c->fd, "S6\r");
    can_say(c->fd, "O\r");
}

static int hex(char c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'A' && c <= 'F' ? c - 'A' + 10 : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1; }

/* one slcan line "tIIILDD..": a standard data frame; false: something else (nothing of it reaches the core) */
static bool can_line(int bus, const char *s, size_t n, double now) {
    if (n < 5 || s[0] != 't') return false;
    int a = hex(s[1]), b = hex(s[2]), c = hex(s[3]), dlc = hex(s[4]);
    if (a < 0 || b < 0 || c < 0 || dlc < 0 || dlc > 8 || n < 5 + 2 * (size_t)dlc) return false;
    uint8_t d[8];
    for (int i = 0; i < dlc; i++) {
        int h = hex(s[5 + 2 * i]), l = hex(s[6 + 2 * i]);
        if (h < 0 || l < 0) return false;
        d[i] = (uint8_t)(h << 4 | l);
    }
    int leg = fw_leg_of(&app.core, bus, (unsigned)(a << 8 | b << 4 | c));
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
    const char *dev[FW_NB] = {0}, *link = NULL;
    int ndev = 0;
    bool stats = false;
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--can") && i + 1 < argc && ndev < FW_NB) dev[ndev++] = argv[++i];
        else if (!strcmp(argv[i], "--link") && i + 1 < argc) link = argv[++i];
        else if (!strcmp(argv[i], "--stats")) stats = true;
        else ndev = -1;
        if (ndev < 0) break;
    }
    if (ndev != FW_NB || !link) {
        fprintf(stderr, "usage: port --can <slcan tty> (%d of them) --link <path> [--stats]\n", FW_NB);
        return 2;
    }
    struct sched_param sp = {.sched_priority = 80};
    if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp) || mlockall(MCL_CURRENT | MCL_FUTURE)) perror("no real-time priority (LimitRTPRIO, LimitMEMLOCK)");
    struct sigaction sa = {.sa_handler = stop};
    sigaction(SIGINT, &sa, NULL);
    sigaction(SIGTERM, &sa, NULL);
    link_open(link);
    fw_can_bits_init();
    for (int b = 0; b < FW_NB; b++) can_open(&can[b], dev[b]);
    fw_cfg_t cfg;
    fw_cfg_default(&cfg);
    cfg.fw_id = FW_ID;
    cfg.drives_switched = BOARD_DRIVES_SWITCHED != 0;
    fw_app_port io = {.can_tx = can_tx, .usb_write = usb_write, .console = console, .can_ec = can_ec};
    fw_app_init(&app, &cfg, &io, FW_RESET_SOFTWARE, now_s());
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
                if (r > 0) fw_app_rx(&app, now_s(), in, (size_t)r);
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
        if (now - fed >= 0.2) fed = now, notify("WATCHDOG=1"); /* (fed by this loop, so a hang of it is a restart) */
    }
    for (int b = 0; b < FW_NB; b++) can_say(can[b].fd, "C\r");
    unlink(link);
    if (stats)
        fprintf(stderr, "wake late <0.1ms %lu, <0.5 %lu, <1.1 %lu, <5 %lu, <20 %lu, over %lu; max %.2f ms; ticks skipped %lu; bells %lu, odd lines %lu, strays %lu\n",
                late_bin[0], late_bin[1], late_bin[2], late_bin[3], late_bin[4], late_bin[5], late_max * 1e3, skipped_ticks, bells, odd_lines, strays);
    return 0;
}
