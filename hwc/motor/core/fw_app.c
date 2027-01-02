#include "fw_app.h"

#include <string.h>

#include "fw_internal.h"
#include "fw_log.h"

static void report_cb(void *ctx) { fw_app_report(ctx); }
static void log_cb(void *ctx, const char *line) {
    fw_app *a = ctx;
    if (a->io.console) a->io.console(a->io.ctx, line);
}

static bool tx_cb(void *ctx, int bus, const fw_frame *fr) {
    fw_app *a = ctx;
    return a->io.can_tx(a->io.ctx, bus, fr);
}

void fw_app_init(fw_app *a, const fw_cfg_t *cfg, const fw_app_port *io, fw_reset reset, double now) {
    memset(a, 0, sizeof *a);
    a->io = *io;
    a->fw_id = cfg->fw_id;
    a->reset = (uint8_t)reset;
    a->t_boot = now;
    fw_mpwr_init(&a->mpwr, now);
    fw_port p = {a, tx_cb, report_cb, log_cb};
    fw_init(&a->core, cfg, &p, now);
    if (cfg->drives_switched) fw_supply(&a->core, now, false); /* the switch is off from every reset (its gate's pull-down): the drives are dark, and the core says so (#512) */
    fw_deframer_init(&a->de);
    if (reset != FW_RESET_POWER) { /* the console says why; whether the drives are running is the boot's 0x3A, not this flag (NRST leaves them powered too) */
        static const char *const WHY[] = {"", "reset by the NRST pin", "software reset", "watchdog reset", "low-power reset"};
        char line[64];
        fw_log_error(line, sizeof line, WHY[reset]);
        log_cb(a, line);
    }
}

/* the last follow fault's diagnosis (#1866), looked at every HEALTH: a new one goes up as soon as it is over and the port takes it, whatever the state is by then.
 * The same one goes again while its fault stands (a Stop included): nothing says the PC got it, and a host that connects late has no other source */
static void diag_up(fw_app *a, uint8_t *out) {
    const fw_diagrec *d = &a->core.dg;
    bool faulted = a->core.state == FW_FAULT || a->core.state == FW_STOPPED;
    if (!faulted) a->diag_stands = false;
    if (d->end == DE_NONE) return;
    if (d->n == a->diag_sent && !(a->diag_stands && a->hseq % FW_DIAG_AGAIN == 0)) return;
    size_t n = fw_wire_fdiag(out, d);
    if (!a->io.usb_write(a->io.ctx, out, n, false)) return;
    a->diag_sent = d->n;
    a->diag_stands = faulted;
}

static void health_fill(fw_app *a, fw_health_t *h) {
    h->f5_deferred = a->core.f5_deferred; h->f5_clipped = a->core.f5_clipped; h->stray = a->core.stray;
    h->bad_crc = a->core.bad_crc; h->tx_refused = a->core.tx_refused;
    for (int i = 0; i < FW_N; i++) {
        const fw_leg *l = &a->core.leg[i];
        h->asks[i] = (uint32_t)l->asks; h->misses[i] = (uint32_t)l->misses;
        h->skips[i] = (uint32_t)l->skips; h->slips[i] = (uint32_t)l->slips; h->giveups[i] = (uint32_t)l->giveups;
    }
    for (int b = 0; b < FW_BUSES; b++) a->io.can_ec(a->io.ctx, b, &h->tec[b], &h->rec[b]);
    h->reset = a->reset;
    h->up_ms = a->core.now > a->t_boot ? (uint32_t)((a->core.now - a->t_boot) * 1000.0) : 0; /* (a clock behind its boot: 0, not an undefined cast) */
    for (int i = 0; i < FW_N; i++) h->turns[i] = (int16_t)a->core.picked[i];
    h->turns_crc = fw_picked_crc(&a->core);
#if FW_ESP
    h->aux_bytes = a->aux.bytes; h->aux_good = a->aux.rx.good; h->aux_bad = a->aux.rx.bad; h->aux_uart_err = a->aux.uart_err;
    h->aux_gaps = a->aux.gaps; h->aux_last_seq = a->aux.last_seq; h->aux_age_ms = fw_aux_age_ms(&a->aux, a->core.now);
#endif
#if FW_FAN
    h->fan = fw_fan_get(&a->fan, a->core.now);
#endif
    h->mpwr = fw_mpwr_get(&a->mpwr, a->core.now);
    for (int i = 0; i < FW_N; i++) { /* the legs the origin refused as ambiguous (the core's amb, fw_turn_pick): the host names them from this, not from the fault text */
        if (!a->core.leg[i].amb) continue;
        h->amb_mask |= (uint8_t)(1u << i);
        h->amb_tenths[i] = a->core.leg[i].amb_tenths;
    }
    h->down_cobs = a->de.cobs; h->down_crc = a->de.crc; h->down_overrun = a->de.overrun; h->down_other = a->de.other;
    h->quiet_n = a->core.quiet_n; h->quiet_now = a->core.host_quiet ? 1 : 0; h->quiet_max_ms = a->core.quiet_max_ms;
    h->tgt_late = a->core.usb_late; h->tgt_rejected = a->core.usb_rejected; h->tgt_slewed = a->core.usb_slewed; /* (#1158) */
}

void fw_app_report(fw_app *a) {
    fw_app_fan_sync(a, a->core.now);
    uint8_t out[FW_WIRE_OUT];
    fw_status_t st;
    fw_status(&a->core, a->core.now, &st);
    size_t n = fw_wire_status(out, ++a->seq, &st, a->fw_id, a->core.cfg_crc, (uint16_t)a->targets, a->ack);
    if (a->io.usb_write(a->io.ctx, out, n, true)) a->status_sent++;
    else a->status_dropped++;
    if (++a->health_div >= FW_HEALTH_TICKS) {
        a->health_div = 0;
        fw_health_t h = {0};
        health_fill(a, &h);
        size_t hn = fw_wire_health(out, ++a->hseq, &h);
        if (a->io.usb_write(a->io.ctx, out, hn, false)) a->health_sent++;  /* not droppable: the STATUS just written is still in flight (a droppable write is refused then: the bench saw no HEALTH at all) */
        diag_up(a, out);
    }
#if FW_ESP
    if (a->io.aux_write && ++a->aux_div >= FW_AUX_TICKS) {
        a->aux_div = 0;
        char line[NMEA_MAX + 4];
        size_t ln = fw_aux_line(&a->aux, line, sizeof line);
        if (ln) a->io.aux_write(a->io.ctx, line, ln);
    }
#endif
}

typedef char fw_aux_text_is_a_line_body[FW_AUX_TEXT == NMEA_MAX - 4 ? 1 : -1]; /* the longest body nmea_format takes (fw_wire.h, nmea_line.h) */

#if FW_ESP
void fw_app_aux_rx(fw_app *a, double now, const uint8_t *p, size_t n, uint32_t uart_err) {
    a->aux.uart_err += uart_err;
    for (size_t i = 0; i < n; i++) {
        if (fw_aux_rx(&a->aux, now, p[i]) != FW_AUX_LINE) continue;
        uint8_t out[FW_WIRE_OUT];
        size_t k = fw_wire_auxline(out, a->aux.up_seq++, a->aux.rx.buf);
        a->io.usb_write(a->io.ctx, out, k, false); /* (refused when the USB is full: the seq gap tells the host) */
    }
}

#endif

/* the host's line for the ESP: "" when it went out, else why not */
static const char *aux_send(fw_app *a, const char *body) {
    if (!FW_ESP || !a->io.aux_write) return "no ESP link on this machine";
    if (!*body) return "an empty line";
    for (const char *c = body; *c; c++)
        if (*c < 0x20 || *c > 0x7E || *c == '$' || *c == '*') return "a line body is printable ASCII without $ or *";
    char line[NMEA_MAX + 8];
    size_t ln = nmea_format(line, sizeof line, body);
    if (!ln) return "too long for one line";
    return a->io.aux_write(a->io.ctx, line, ln) ? "" : "the ESP link's transmit buffer is full";
}

static void handle(fw_app *a, double now, const fw_down *m) {
    if (m->type == WT_TARGET) {
        double q[FW_N];
        for (int i = 0; i < FW_N; i++) q[i] = (double)m->q[i];
        bool tagged = m->tag_us != FW_NONE_US;
        if (fw_usb(&a->core, now, q, tagged ? (double)m->tag_us * 1e-6 : 0.0, tagged)) a->targets++; /* STATUS tgt: the ones taken, not the ones refused */
    } else if (m->type == WT_POWER) {
        a->powers++;
        bool ok = m->action == FW_POWER_REBOOT ? fw_reboot(&a->core, now, m->leg) : fw_power(&a->core, now, m->action);
        a->ack = m->seq; /* processed, answered or refused: STATUS says so (tgt/ack: the host's proof it is heard) */
        fw_app_reply(a, m->seq, ok, ok ? "" : a->core.err);
    } else if (m->type == WT_CONFIG) {
        a->configs++;
        a->core.now = now;
        bool ok = fw_config_ref(&a->core, now, m->addr, m->sign, m->turns, m->current, m->ref_mask, m->q_ref);
        a->ack = m->seq;
        fw_app_reply(a, m->seq, ok, ok ? "" : a->core.err);
    } else if (m->type == WT_ORIGIN) {
        a->configs++;
        a->core.now = now;
        bool ok = fw_origin(&a->core, now, m->turns);
        a->ack = m->seq;
        fw_app_reply(a, m->seq, ok, ok ? "" : a->core.err);
    } else if (m->type == WT_MOTION) { /* SC3 (#1199): the one end of a host-silence hold the host asks for */
        bool ok = fw_motion(&a->core, now, m->epoch);
        a->ack = m->seq;
        fw_app_reply(a, m->seq, ok, ok ? "" : a->core.err);
    } else if (m->type == WT_AUX) {
        const char *why = aux_send(a, m->aux);
        a->ack = m->seq;
        fw_app_reply(a, m->seq, !*why, why);
    } else {
        fw_app_output(a, now, m);
    }
}

void fw_app_rx(fw_app *a, double now, const uint8_t *p, size_t n) {
    fw_down m;
    /* a host session that ended mid-frame leaves its half in the deframer, and the next session's first command would be glued to it and
     * lost ("never processed"): a stream pauses this long only when somebody closed it (TARGETs run at 100 Hz or more) */
    if (a->de.n && now - a->last_rx > 0.05) fw_deframer_cut(&a->de);
    a->last_rx = now;
    for (size_t i = 0; i < n; i++)
        if (fw_deframer_push(&a->de, p[i], &m)) handle(a, now, &m);
    a->bad_frames = a->de.bad;
}
