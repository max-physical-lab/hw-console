/* The board's own outputs (the fan, the lamp, the motor supply's switch) and the host's commands for them. */
#include "fw_app.h"

#include "fw_internal.h"

/* the duty on the pin follows the fan state: a set, and the end of the start-up kick (each STATUS tick looks) */
void fw_app_fan_sync(fw_app *a, double now) {
#if FW_FAN
    int pm = (int)fw_fan_duty(&a->fan, now);
    if (pm == a->fan_pin) return;
    a->fan_pin = pm;
    if (a->io.fan_pwm) a->io.fan_pwm(a->io.ctx, pm);
#endif
}

void fw_app_reply(fw_app *a, uint16_t seq, bool ok, const char *text) {
    uint8_t out[FW_WIRE_OUT];
    size_t n = fw_wire_reply(out, seq, ok, text);
    a->io.usb_write(a->io.ctx, out, n, false);
}

#if FW_FAN
/* FAN: the level is set (FW_FAN_QUERY only asks) and the fan is answered as the board has it; a level out of range is refused, nothing changed */
static void fan_cmd(fw_app *a, double now, const fw_down *m) {
    a->ack = m->seq;
    if (m->fan_level != FW_FAN_QUERY && !fw_fan_set(&a->fan, m->fan_level, now)) {
        fw_app_reply(a, m->seq, false, "fan: a level is 0-" FW_STR(FW_FAN_LEVEL_MAX) " per mille of the window");
        return;
    }
    fw_app_fan_sync(a, now);
    uint8_t out[FW_WIRE_OUT];
    fw_fan_state s = fw_fan_get(&a->fan, now);
    size_t n = fw_wire_fanst(out, m->seq, &s);
    a->io.usb_write(a->io.ctx, out, n, false);
}

#else
static void fan_cmd(fw_app *a, double now, const fw_down *m) {
    a->ack = m->seq;
    fw_app_reply(a, m->seq, false, "fan: no fan on this machine");
}
#endif

#if FW_LIGHT
/* LIGHT: the lamp's duty per mille is set (FW_LIGHT_QUERY only asks) and answered; a level out of range is refused, nothing changed */
static void light_cmd(fw_app *a, const fw_down *m) {
    a->ack = m->seq;
    if (m->light_level != FW_LIGHT_QUERY) {
        if (m->light_level > FW_LIGHT_LEVEL_MAX) {
            fw_app_reply(a, m->seq, false, "light: a level is 0-" FW_STR(FW_LIGHT_LEVEL_MAX) " per mille");
            return;
        }
        a->light = m->light_level;
        if (a->io.light_pwm) a->io.light_pwm(a->io.ctx, a->light);
    }
    uint8_t out[FW_WIRE_OUT];
    size_t n = fw_wire_lightst(out, m->seq, a->light);
    a->io.usb_write(a->io.ctx, out, n, false);
}

#else
static void light_cmd(fw_app *a, const fw_down *m) {
    a->ack = m->seq;
    fw_app_reply(a, m->seq, false, "light: no lamp on this machine");
}
#endif

/* MPWR: the motor supply's level (fw_mpwr.c decides it); the state is answered (MPWRST), a refusal is a REPLY ok=0 with its words. A level that changes
 * the switch is told to the core at once (fw_run.c fw_supply): off, every drive is unpowered and nothing is asked of one; on, the core boots them again
 * by itself, each leg waiting for its own drive's power-up. The host sends the MPWR and watches the state: nothing else is its part */
static void mpwr_sync(fw_app *a) {
    if (a->mpwr_pin == a->mpwr.on) return;
    a->mpwr_pin = a->mpwr.on;
    if (a->io.mpwr_set) a->io.mpwr_set(a->io.ctx, a->mpwr.on);
}

/* the core holds a drive (on, held, tripped, or a state that drives): with the switch off that is a machine whose drives are not fed through it (the
 * emulator's before its switch is on), and an ON there would boot running drives again */
static bool holds_a_drive(const fw_t *f) {
    for (int i = 0; i < FW_N; i++)
        if (f->leg[i].drive != DV_OFF) return true;
    return f->state == FW_ON || f->state == FW_ENABLING || f->state == FW_STOPPED || f->state == FW_CLEARING;
}

static void mpwr_cmd(fw_app *a, double now, const fw_down *m) {
    a->ack = m->seq;
    char why[FW_FAULT_LEN];
    bool was_on = a->mpwr.on;
    if (m->mpwr_level == FW_MPWR_ON && !was_on && holds_a_drive(&a->core)) {
        fw_app_reply(a, m->seq, false, "motor power on refused: a drive is on or held while the switch is off (its supply does not come through the switch): Release it first");
        return;
    }
    if (!fw_mpwr_set(&a->mpwr, m->mpwr_level, now, why, sizeof why)) {
        fw_app_reply(a, m->seq, false, why);
        return;
    }
    mpwr_sync(a);
    if (was_on != a->mpwr.on) fw_supply(&a->core, now, a->mpwr.on);
    uint8_t out[FW_WIRE_OUT];
    fw_mpwr_state s = fw_mpwr_get(&a->mpwr, now);
    size_t n = fw_wire_mpwrst(out, m->seq, &s);
    a->io.usb_write(a->io.ctx, out, n, false);
}


/* the board's own outputs: the fan, the lamp, the motor supply's switch */
void fw_app_output(fw_app *a, double now, const fw_down *m) {
    if (m->type == WT_FAN) fan_cmd(a, now, m);
    else if (m->type == WT_LIGHT) light_cmd(a, m);
    else if (m->type == WT_MPWR) mpwr_cmd(a, now, m);
}
