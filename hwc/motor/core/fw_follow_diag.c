/* A follow fault's diagnosis (#341): the drive of the leg that stopped following is asked, one request at a time (a read slot each), 0x39 first (the position
 * error is the lag: whether the drive followed the F5s), then 0x35, 0x32, 0x3E, 0x34 and 0x90. The leg's hold F5 waits for it (fw_fault.c fail), so every answer
 * is the drive's own state under the command that failed; it ends when the last answer is in, at FW_DIAG_CAP, on a second fault or on any power command, and the
 * hold goes out then. */
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

#include "fw_log.h"
#include "fw_internal.h"

static const uint8_t DG_RQ[DG_END] = {RQ_NONE, RQ_ERR, RQ_DORIGIN, RQ_SPD, RQ_DSTAT, RQ_DIO, RQ_DHOME};
static const uint8_t DG_CODE[DG_END] = {0, 0x39, 0x35, 0x32, 0x3E, 0x34, 0x90};
#define DG_LINE 256 /* the console line's room; the fault text keeps what fits after its cause */

int fw_diag_rq(const fw_leg *l) { return l->diag > DG_NONE && l->diag < DG_END ? DG_RQ[l->diag] : RQ_NONE; }

void fw_diag_open(fw_t *f, int i) {
    fw_leg *l = &f->leg[i];
    fw_diagrec *d = &f->dg;
    uint16_t n = (uint16_t)(d->n + 1);
    memset(d, 0, sizeof *d);
    d->n = n;
    d->leg = (uint8_t)i;
    d->t = f->now;
    d->done = d->origin = NAN;
    d->cmd = (f->cfg.sign[i] * l->target / f->cfg.ratio[i] + l->c) * (180.0 / M_PI);
    d->read = l->q * (180.0 / M_PI);
    for (int s = DG_ERR; s < DG_END; s++) {
        d->rd[s - 1].code = DG_CODE[s];
        d->rd[s - 1].asked = d->rd[s - 1].answered = NAN;
    }
    l->diag = DG_ERR;
}

void fw_diag_got(fw_t *f, int i, int kind, const fw_reply *r, double tr) {
    fw_leg *l = &f->leg[i];
    fw_dread *x = &f->dg.rd[l->diag - 1];
    x->asked = l->ask_t;
    x->answered = tr;
    x->n = r->dlc >= 2 ? (uint8_t)(r->dlc - 2) : 0;
    if (x->n > sizeof x->data) x->n = sizeof x->data;
    memcpy(x->data, r->body, x->n);
    if (kind == RQ_DORIGIN) { /* 0x35: the drive's own angle as a crank angle */
        double N = f->cfg.ratio[i], sg = f->cfg.sign[i];
        double a = (double)(((r->val % FW_ABS_AXIS) + FW_ABS_AXIS) % FW_ABS_AXIS) / (FW_ABS_AXIS / FW_TWO_PI);
        double turn = FW_TWO_PI / N; /* the residue in the whole turn q is in (not the CONFIG window: a continuity pick may differ from it) */
        f->dg.origin = (pymod(sg * (a - f->abs_zero[i]), FW_TWO_PI) / N + turn * floor(l->q / turn)) * (180.0 / M_PI);
    }
    if (++l->diag == DG_END) fw_diag_end(f, i, DE_COMPLETE);
}

static void say_add(char *m, size_t *n, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    if (*n < DG_LINE) *n += (size_t)vsnprintf(m + *n, DG_LINE - *n, fmt, ap);
    va_end(ap);
}

static void say_io(char *m, size_t *n, uint8_t io) { /* 0x34's byte, then the ports that read set: bit0 IN_1, bit1 IN_2, bit2 OUT_1, bit3 OUT_2 (docs/hardware/servo42d/10-io-ports.md) */
    static const char *const PORT[4] = {"IN_1", "IN_2", "OUT_1", "OUT_2"};
    say_add(m, n, "0x34 0x%02X", io);
    for (int k = 0, first = 1; k < 4; k++)
        if (io >> k & 1) say_add(m, n, first-- > 0 ? " %s" : "+%s", PORT[k]);
}

static void say_home(char *m, size_t *n, const fw_dread *x) { /* 0x90, the end-limit configuration: its layout is not documented, so the bytes as sent (an unsupported read answers FF FF) */
    say_add(m, n, "0x90");
    for (int b = 0; b < x->n; b++) say_add(m, n, " %02X", x->data[b]);
}

static bool dg_in(const fw_diagrec *d, int step) { return !isnan(d->rd[step - 1].answered); }

static void say_missing(char *m, size_t *n, const fw_diagrec *d) {
    say_add(m, n, "no answer:");
    for (int s = DG_ERR; s < DG_END; s++)
        if (!dg_in(d, s)) say_add(m, n, " 0x%02X", d->rd[s - 1].code);
}

static double dg_err_deg(const fw_t *f, int i, const uint8_t *b) { /* 0x39: the position error, 51200 per turn of the motor, as crank deg */
    int32_t e = (int32_t)((uint32_t)b[0] << 24 | (uint32_t)b[1] << 16 | (uint32_t)b[2] << 8 | b[3]);
    return (double)e / 51200.0 * 360.0 / f->cfg.ratio[i];
}

/* The diagnosis line, one field at a time in the order of what matters when the text is cut: ends[k] is where field k ends. Returns the fields. */
static int diag_line(const fw_t *f, const char *held, char *m, size_t *ends) {
    const fw_diagrec *d = &f->dg;
    const uint8_t *spd = d->rd[DG_SPD - 1].data;
    size_t n = 0;
    int k = 0, in = 0;
    for (int s = DG_ERR; s < DG_END; s++) in += dg_in(d, s);
    say_add(m, &n, "leg %d: %s", d->leg, held);
    ends[k++] = n;
#define FIELD(have, ...) \
    if (have) { say_add(m, &n, ", "); say_add(m, &n, __VA_ARGS__); ends[k++] = n; }
    if (in < DG_END - 1) {
        say_add(m, &n, ", ");
        say_missing(m, &n, d);
        ends[k++] = n;
    }
    FIELD(dg_in(d, DG_ERR), "0x39 error %.2f deg", dg_err_deg(f, d->leg, d->rd[DG_ERR - 1].data))
    FIELD(dg_in(d, DG_SPD), "0x32 %d rpm", (int16_t)((uint16_t)spd[0] << 8 | spd[1]))
    FIELD(dg_in(d, DG_STAT), "0x3E %d", d->rd[DG_STAT - 1].data[0]) /* (read here, not through fw_got_trip: the diagnosis changes no drive state) */
    if (dg_in(d, DG_IO)) {
        say_add(m, &n, ", ");
        say_io(m, &n, d->rd[DG_IO - 1].data[0]);
        ends[k++] = n;
    }
    if (dg_in(d, DG_HOME)) {
        say_add(m, &n, ", ");
        say_home(m, &n, &d->rd[DG_HOME - 1]);
        ends[k++] = n;
    }
    FIELD(1, "command %.2f deg", d->cmd)
    FIELD(1, "read %.2f", d->read)
    FIELD(dg_in(d, DG_ORIGIN), "0x35 crank %.2f", d->origin)
#undef FIELD
    return k;
}

void fw_diag_close(fw_t *f, int i, fw_dend end, fw_dhold hold) {
    fw_leg *l = &f->leg[i];
    fw_diagrec *d = &f->dg;
    if (fw_diag_rq(l) != RQ_NONE && !isnan(l->asked) && l->req_kind == fw_diag_rq(l)) d->rd[l->diag - 1].asked = l->asked; /* still out: asked, not answered */
    d->end = (uint8_t)end;
    d->hold = (uint8_t)hold;
    d->done = f->now;
    l->diag = 0;
    l->hold_wait = false;
}

/* The diagnosis is over: the leg's deferred hold goes out, at the pose fixed at the fault (fw_fault.c fail), unless the state moved on (a Stop's F7 stands: no F5 over it); then
 * the line says what was read, and whether and when the hold went. `end`: every answer came, or what cut it short. The fault text keeps its cause (the host reads it),
 * so the line gets what room is left and is cut at a field, the ones that matter first; the console gets all of it, and the host the record itself (FDIAG). */
void fw_diag_end(fw_t *f, int i, fw_dend end) {
    static const char *const WHY[] = {[DE_CAP] = "cap", [DE_SECOND_FAULT] = "second fault", [DE_POWER_COMMAND] = "power command", [DE_SUPPLY_OFF] = NULL};
    fw_leg *l = &f->leg[i];
    if (!l->diag && !l->hold_wait) return;
    char held[96] = "not held";
    fw_dhold hold = DH_NOT_HELD;
    if (l->hold_wait && f->state == FW_FAULT && !f->braked) {
        l->hold_wait = false;
        l->target = l->hold_to;
        l->fz_t = l->fz_c = NAN;
        fw_f5_legs(f, 1u << i);
        hold = l->hold_stale ? DH_READ_TOO_OLD : DH_HELD;
        if (l->hold_stale) snprintf(held, sizeof held, "read older than %.0f ms at the fault, keeps its command", FW_READ_FRESH * 1e3);
        else snprintf(held, sizeof held, "held after %.0f ms", (f->now - (l->hold_by - FW_DIAG_CAP)) * 1e3);
    }
    fw_diag_close(f, i, end, hold);
    if (WHY[end]) snprintf(held + strlen(held), sizeof held - strlen(held), " (%s)", WHY[end]);
    char m[DG_LINE];
    size_t ends[16];
    int k = diag_line(f, held, m, ends);
    if (f->port.log) {
        char line[DG_LINE + 4];
        fw_log_error(line, sizeof line, m);
        f->port.log(f->port.ctx, line);
    }
    size_t room = f->has_fault ? FW_FAULT_LEN - 3 - strlen(f->fault) : FW_FAULT_LEN - 1;
    while (k > 0 && ends[k - 1] > room) k--;
    if (!k) return;
    m[ends[k - 1]] = 0;
    fw_say(f, m);
}

void fw_diag_end_all(fw_t *f, fw_dend end) {
    for (int i = 0; i < FW_N; i++)
        if (f->leg[i].diag || f->leg[i].hold_wait) fw_diag_end(f, i, end);
}
