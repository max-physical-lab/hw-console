#include "fw_cfg.h"
#include "fw_mpwr.h"


#include <math.h>
#include <stdio.h>

void fw_mpwr_init(fw_mpwr *m, double now) {
    m->on = false;
    m->since = now;
}

/* the off-dwell still to run (s): from the moment it went off (or the boot), while it is off */
static double dwell_left(const fw_mpwr *m, double now) {
    if (m->on) return 0.0;
    double d = m->since + FW_MPWR_DWELL_S - now;
    return d > 0.0 ? d : 0.0;
}

/* the same in whole ms, rounded up: 0 only when nothing is left (the 1e-6 is the float error of an exact ms) */
static uint16_t dwell_ms(const fw_mpwr *m, double now) {
    double d = ceil(dwell_left(m, now) * 1e3 - 1e-6);
    return d >= 65535.0 ? 65535U : d > 0.0 ? (uint16_t)d : 0U;
}

bool fw_mpwr_set(fw_mpwr *m, unsigned level, double now, char *why, size_t n) {
    if (level == FW_MPWR_QUERY) return true;
    if (level != FW_MPWR_OFF && level != FW_MPWR_ON) {
        snprintf(why, n, "motor power: a level is 0 (off), 1 (on), or 255 (only ask)");
        return false;
    }
    if (level == FW_MPWR_OFF) { /* the strongest stop there is: accepted in every state; off already is nothing to change */
        if (m->on) {
            m->on = false;
            m->since = now;
        }
        return true;
    }
    if (m->on) return true; /* on already: idempotent, the dwell does not restart */
    double left = dwell_left(m, now);
    if (left > 0.0) {
        snprintf(why, n, "motor power on refused: the supply went off %.0f ms ago and the drives need %u ms more (the off-dwell, FW_MPWR_DWELL_S)",
                 (now - m->since) * 1e3, (unsigned)dwell_ms(m, now));
        return false;
    }
    m->on = true;
    m->since = now;
    return true;
}

fw_mpwr_state fw_mpwr_get(const fw_mpwr *m, double now) {
    fw_mpwr_state s;
    double ms = (now - m->since) * 1e3;
    if (ms < 0.0) ms = 0.0;
    s.ms = ms >= 4294967295.0 ? 4294967295U : (uint32_t)ms;
    s.dwell_ms = dwell_ms(m, now);
    s.on = m->on ? 1 : 0;
    return s;
}
