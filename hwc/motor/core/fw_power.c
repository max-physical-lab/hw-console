/* The G474's power states and what it does when a drive fails (controller-g474 §6).
 *   booting  power-up: configure, find each origin, then off
 *   off      drives disabled, the platform where it fell (reads go on)
 *   enabling F3 1 per drive, then (once all are enabled) 0x92 -> F5 here per drive, then the check stroke (fw_prove.c), on. From a follow fault only the faulting legs: F3 0, F3 1, 0x92 -> F5 here, the others holding (power_enable), then the stroke
 *   on       the host's crank angles go out as F5 (silent past USB_QUIET: host_quiet, held at the measured pose until the host is back, fw_run.c)
 *   stopped  F7: every drive braked to rest and holding; the host ignored
 *   fault    something failed: the running drives hold where they were (the heartbeat; after an E-stop no
 *            F5 at all: the F7 stands), the host ignored
 *   clearing 0x3D sent to the tripped drives; stopped once they re-enable and are resynced, else fault again
 * Commands (fw_power): enable, release, stop, clear, inject (a fault with no cause, from on at rest: to rehearse the way out); a refusal says why in f->err (the Python's ValueError). */
#include <stdio.h>
#include <string.h>

#include "fw_internal.h"

static const char *const STATE[] = {"booting", "off", "enabling", "on", "stopped", "fault", "clearing"};
static const char *const ACTION[] = {"enable", "release", "stop", "clear", "reboot", "inject"};

void fw_at(fw_t *f, double t, int kind, unsigned mask, double until) {
    if (f->ndue == FW_DUE_MAX) { /* never: at most a few steps are pending; a step that is dropped silently is an Enable or Release that never finishes */
        f->reboot_mask = 0; /* (an internal error: nothing goes on by itself) */
        fw_fail(f, "internal: the timed-step table is full", false);
        return;
    }
    f->due[f->ndue++] = (fw_due){t, ++f->dk, kind, mask, until};
}

/* The enable check, 50 ms after F3 1 to the legs in en_mask: each enabled (0x3A = 1), asked again if not, then zeroed and held here, then the check stroke (fw_prove.c) and on. */
static void enabled_step(fw_t *f, double until) {
    if (f->state != FW_ENABLING && f->state != FW_STOPPED) return; /* released or failed meanwhile */
    unsigned all = f->en_mask;
    if (!fw_fresh(f, all)) {
        fw_at(f, f->now + FW_RECHECK, TS_ENABLED, f->en_mask, NAN);
    } else if ((fw_legs_where(f, 2) & all) != all) {
        unsigned miss = fw_legs_where(f, 1) & all;
        if (f->state == FW_ENABLING && f->en_tries < FW_ENABLE_TRIES) { /* asked again: a lost frame is not a fault yet */
            f->en_tries++;
            for (int i = 0; i < FW_N; i++)
                if (miss >> i & 1) fw_send_ctl(f, i, 0xF3, true);
            fw_expect(f, miss);
            fw_at(f, f->now + FW_SETTLE, TS_ENABLED, f->en_mask, NAN);
            return;
        }
        char m[96], l[24];
        fw_legs_str(l, sizeof l, miss);
        snprintf(m, sizeof m, "enable: legs %s did not take F3 1", l);
        fw_fail(f, m, false);
    } else if (f->state == FW_ENABLING) {
        unsigned unsure = (fw_stale_legs(f) | fw_moving_legs(f, all)) & all; /* the zero is taken from the read: a fresh one, of a leg at rest (it was without torque, the plate held by the others) */
        if (unsure) {
            if (isnan(until)) until = f->now + FW_CHECK_FOR;
            if (f->now < until) {
                fw_at(f, f->now + FW_RECHECK, TS_ENABLED, f->en_mask, until);
                return;
            }
            char m[96], l[24];
            fw_legs_str(l, sizeof l, unsure);
            snprintf(m, sizeof m, "enable: legs %s not read at rest after F3 1, not zeroed", l);
            fw_fail(f, m, false);
            return;
        }
        for (int i = 0; i < FW_N; i++) {
            if (!(all >> i & 1)) continue;
            f->leg[i].diag = 0; /* (a follow fault's diagnosis ends with the fault) */
            fw_zero_here(f, i); /* where it stands now, lag cleared: 0x92 (0x39 ~ 0), then the F5 that holds there */
            fw_f5(f, i, 0.0);
        }
        f->follow_mask &= ~all;
        fw_prove_start(f);
    }
}

/* F3 0 went to every leg (`mask` 0, in a Release) or to the legs in `mask` (an Enable out of a follow fault, fw_power.c): the check that each took it. A leg that did
 * not is running still: held where it stands and faulted by name (an Enable out of a follow fault keeps follow_mask, so the next one asks again). Out of a follow fault
 * the legs that took it are enabled again (F3 1, then the enable check): each is without torque from its F3 0 to its F3 1, at least FW_SETTLE. */
static void released(fw_t *f, unsigned mask) {
    if (mask && f->en_mask != mask) return; /* (a step of an Enable that was stopped and released: another Enable has the legs now) */
    bool legs = mask != 0;
    fw_state want = legs ? FW_ENABLING : FW_OFF;
    if (!legs) mask = FW_ALL_LEGS;
    if (f->state == want && !fw_fresh(f, mask)) {
        fw_at(f, f->now + FW_RECHECK, TS_RELEASED, legs ? mask : 0, NAN);
        return;
    }
    unsigned held = fw_legs_where(f, 2) & mask;
    if (f->state != want) return;
    char m[96], l[24];
    if (held) {
        for (int i = 0; i < FW_N; i++)
            if (held >> i & 1) f->leg[i].drive = DV_ON;
        fw_set_target_all(f);
        fw_legs_str(l, sizeof l, held);
        snprintf(m, sizeof m, legs ? "enable: legs %s refused F3 0 (still running), not re-enabled" : "release: legs %s refused F3 0 (still running)", l);
        fw_fail(f, m, false);
        if (legs) f->follow_mask = held; /* still the legs' follow fault: the next Enable asks again */
    } else if (legs) {
        fw_enable_drives(f, f->now, mask);
    }
}

static void cleared(fw_t *f, unsigned which, double until) {
    if (f->state != FW_CLEARING) return;
    if (isnan(until)) until = f->now + FW_CHECK_FOR;
    if (!fw_fresh(f, which) && f->now < until) {
        fw_at(f, f->now + FW_RECHECK, TS_CLEARED, which, until);
        return;
    }
    unsigned unknown = 0, bad = 0, nopos = 0, stale = fw_stale_legs(f);
    for (int i = 0; i < FW_N; i++) {
        if (!(which >> i & 1)) continue;
        if (f->leg[i].k_en <= f->leg[i].since) unknown |= 1u << i; /* silent since: not judged on an old read */
        else if (!f->leg[i].enabled) bad |= 1u << i;
        else if (f->clear_to != FW_OFF && (stale >> i & 1)) nopos |= 1u << i; /* a resync zeroes at the position read: that read is not old */
    }
    for (int i = 0; i < FW_N; i++) {
        if (!(which >> i & 1)) continue;
        fw_leg *l = &f->leg[i];
        if ((unknown | nopos) >> i & 1) {
            l->drive = DV_OFF; /* not driven (no 0x92 on an old read); re-enabled, it holds where it is */
        } else if (bad >> i & 1) {
            l->drive = l->tripped ? DV_TRIPPED : DV_OFF;
        } else if (f->clear_to == FW_OFF) { /* re-enabled by the 0x3D: disabled again, at rest in place */
            fw_send_ctl(f, i, 0xF3, false);
            fw_expect(f, 1u << i);
            l->drive = DV_OFF;
        } else {
            f->unproven |= 1u << i; /* enabled again, by itself: it shows that it follows before the machine is on (fw_prove.c) */
            fw_zero_here(f, i); /* resync: the lag it dropped shifted the coordinates (servo42d-model §5) */
            fw_f5(f, i, 0.0);
            l->drive = DV_ON;
        }
    }
    if (bad || unknown || nopos || f->relapse) {
        char m[96], l[24];
        if (bad) {
            fw_legs_str(l, sizeof l, bad);
            snprintf(m, sizeof m, "legs %s: did not re-enable after 0x3D", l);
            fw_say(f, m);
        }
        if (unknown) {
            fw_legs_str(l, sizeof l, unknown);
            snprintf(m, sizeof m, "legs %s: no 0x3A after 0x3D", l);
            fw_say(f, m);
        }
        if (nopos) {
            fw_legs_str(l, sizeof l, nopos);
            snprintf(m, sizeof m, "legs %s: no fresh position after 0x3D (not zeroed on an old read)", l);
            fw_say(f, m);
        }
        f->trip_only = f->trip_only && !(bad || unknown || nopos);
        f->state = FW_FAULT; /* a Stop meanwhile (braked) stands */
        return;
    }
    f->state = f->clear_to;
    f->has_fault = false;
    if (f->clear_to == FW_OFF) { /* every drive left running disabled too, the F3 0s checked like a release's */
        f->braked = false;
        for (int i = 0; i < FW_N; i++)
            if (f->leg[i].drive == DV_ON) {
                fw_send_ctl(f, i, 0xF3, false);
                fw_expect(f, 1u << i);
                f->leg[i].drive = DV_OFF;
            }
        fw_at(f, f->now + FW_SETTLE, TS_RELEASED, 0, NAN);
    }
}

/* F3 0 to every leg (`mask` 0, a Release) or to the legs in `mask` (an Enable out of a follow fault, fw_power.c), then the check that they took it */
static void release_step(fw_t *f, unsigned only) {
    unsigned mask = only ? only : FW_ALL_LEGS;
    if (f->state != (only ? FW_ENABLING : FW_OFF) || (only && f->en_mask != only)) return; /* (stale: see released) */
    for (int i = 0; i < FW_N; i++) {
        if (!(mask >> i & 1)) continue;
        fw_send_ctl(f, i, 0xF3, false);
        if (f->leg[i].drive != DV_TRIPPED) f->leg[i].drive = DV_OFF; /* Enable waits for a clear of those */
    }
    fw_expect(f, mask);
    fw_at(f, f->now + FW_SETTLE, TS_RELEASED, only, NAN);
}

void fw_due_run(fw_t *f, const fw_due *d) {
    switch (d->kind) {
    case TS_ENABLED:
        if (d->mask == f->en_mask) enabled_step(f, d->until); /* (else a step of an Enable that was stopped and released: another has the legs) */
        break;
    case TS_RELEASE: release_step(f, d->mask); break;
    case TS_RELEASED: released(f, d->mask); break;
    case TS_EXPECT: fw_expect(f, d->mask); break;
    case TS_CLEARED: cleared(f, d->mask, d->until); break;
    case TS_DIAG: /* a follow fault's diagnosis has had FW_DIAG_CAP (a diagnosis that ended sooner, or another fault's, leaves nothing waiting) */
        for (int i = 0; i < FW_N; i++)
            if ((d->mask >> i & 1) && f->leg[i].hold_wait && f->now >= f->leg[i].hold_by) fw_diag_end(f, i, DE_CAP);
        break;
    }
}

unsigned fw_moving_legs(const fw_t *f, unsigned mask) {
    unsigned m = 0;
    for (int i = 0; i < FW_N; i++)
        if ((mask >> i & 1) && fabs(f->leg[i].qd) > FW_REST_OF(i)) m |= 1u << i;
    return m;
}

static bool at_rest(fw_t *f, const char *action) {
    unsigned stale = fw_stale_legs(f);
    if (stale) { /* a leg that has not answered lately: its last speed is not its speed */
        char l[24];
        fw_legs_str(l, sizeof l, stale);
        snprintf(f->err, sizeof f->err, "%s: legs %s have not answered a position read for %.0f ms: not known to be at rest", action, l, FW_READ_FRESH * 1e3);
        return false;
    }
    if (fw_moving_legs(f, FW_ALL_LEGS)) {
        snprintf(f->err, sizeof f->err, "%s: the platform is moving (stop, let it come to rest)", action);
        return false;
    }
    return true;
}

static bool refuse(fw_t *f, const char *what, unsigned mask, const char *tail) {
    char s[24];
    fw_legs_str(s, sizeof s, mask);
    snprintf(f->err, sizeof f->err, "%s %s %s", what, s, tail);
    return false;
}

/* Which state each command is taken from (the wire's action table, controller-g474 §6). */
static bool enable_from(fw_state s) { return s == FW_OFF || s == FW_STOPPED || s == FW_FAULT; }
static bool release_from(fw_state s) { return s == FW_ON || s == FW_STOPPED || s == FW_FAULT; }
static bool stop_from(const fw_t *f, fw_state s) {
    return s == FW_ON || s == FW_ENABLING || s == FW_FAULT || s == FW_CLEARING || (s == FW_BOOTING && f->adopted_mask);
}
static bool clear_from(fw_state s) { return s == FW_FAULT || s == FW_OFF; }

/* F3 1 to the drives in `mask` first (it clears the lag a disabled drive has gathered and shifts its coordinates by it, servo42d-model §5); the zero follows in
 * enabled_step, when 0x39 is ~0; until then a leg is `unzeroed` and holds by the drive's own reference. From off every drive; out of a follow fault the legs that
 * stopped following, whose F3 0 came first (released). */
void fw_enable_drives(fw_t *f, double now, unsigned mask) {
    fw_admit_reset(f);
    f->unzeroed |= mask;
    f->unproven |= mask;
    for (int i = 0; i < FW_N; i++) {
        if (!(mask >> i & 1)) continue;
        fw_send_ctl(f, i, 0xF3, true);
        f->leg[i].drive = DV_ON;
        f->leg[i].target = NAN; /* its F3 1 shifts its coordinates: no absolute F5 (one in the old ones jumps it by the lag it cleared) until the zero sets its target */
        f->leg[i].en_seen = false; /* (its 0x3A = 1 comes with the F3's effect: until then a disabled read is not a lost enable) */
    }
    fw_expect(f, mask);
    f->en_tries = 0;
    f->en_mask = mask;
    f->state = FW_ENABLING;
    fw_at(f, now + FW_SETTLE, TS_ENABLED, mask, NAN);
}

/* A follow fault's way out (#341): the drive that stopped following keeps the lag it gathered, and an Enable that resumes over it stops short or faults again, while the
 * drive off and on again clears it (F3 1 drops the lag and shifts the drive's coordinates by it, then the zero). So the legs that stopped following (follow_mask) go through
 * F3 0, F3 1, 0x92 and F5 here, the same steps as a Release and an Enable from off, and the other legs hold throughout (fw_sends). The leg has no torque from its
 * F3 0 to its F3 1, at least FW_SETTLE (more while its 0x3A read is late), and again FW_SETTLE for each F3 1 asked again; the plate may sag along its one free degree of freedom
 * meanwhile (a Release lets every leg go, which is safe at any pose). A leg that does not take an F3 faults, naming it, and follow_mask stays, so the next Enable tries it
 * again (a leg that took the F3 0 but not the F3 1 is disabled: Release first). The way is taken out of a follow fault, and out of the stopped it settles to after a Stop;
 * after a second fault, a Clear or an E-stop that stood when the fault came, the fault is not (only) a follow fault and the old resume stands. The check stroke of an Enable
 * (fw_prove.c) takes the same way for a leg it finds behind. */
void fw_reenable_legs(fw_t *f, double now, unsigned mask) {
    fw_set_target_all(f); /* held where each stands: the F3 0 meets no lag */
    fw_f5_all(f);
    f->en_mask = mask; /* (the F5 heartbeat of the other legs goes on in this enabling: fw_sends) */
    f->state = FW_ENABLING;
    f->has_fault = false;
    f->stop_settles = f->relapse = f->trip_only = f->braked = false; /* (a Stop's brake: its F7s are over, the F5 heartbeat holds the legs now, as in the resume) */
    fw_at(f, now + FW_RELEASE_AFTER, TS_RELEASE, mask, NAN);
}

// Enable from off (the drives are enabled), from stopped, or from a fault (#953): resume where the platform stands, the drives never released. From a fault it is
// the host's acknowledgement that the cause is gone; every check below still has to hold, and a cause that is not gone faults again by itself. Out of a follow fault
// the legs that stopped following are re-enabled first (fw_reenable_legs).
static bool power_enable(fw_t *f, double now, fw_state s, unsigned tripped) {
    if (s == FW_FAULT && f->booted_mask != FW_ALL_LEGS) return refuse(f, "enable: legs", FW_ALL_LEGS & ~f->booted_mask, "have no origin (the boot failed): reboot them or Release");
    if (!at_rest(f, "enable")) return false; /* (also: every leg's position is a fresh read, the zero and the slew base are taken from it) */
    if (f->qok_mask != FW_ALL_LEGS) return refuse(f, "enable: legs", FW_ALL_LEGS & ~f->qok_mask, "have no crank angle (qok 0): Release, then reboot the legs");
    if (tripped) return refuse(f, "enable: legs", tripped, "are tripped (0x3E): Clear first");
    f->pv_tries = 0;
    if (s == FW_OFF) {
        fw_enable_drives(f, now, FW_ALL_LEGS);
        return true;
    }
    if (fw_legs_where(f, 2) != FW_ALL_LEGS) /* stopped after a clear that never ran the others */
        return refuse(f, "enable: legs", fw_legs_where(f, 1), "are disabled (a fault that dropped them): Release, then Enable");
    unsigned off = 0;
    for (int i = 0; i < FW_N; i++)
        if (f->leg[i].drive != DV_ON) off |= 1u << i;
    if (off) /* (a drive that is enabled but not held by the core: nothing to resume) */
        return refuse(f, "enable: legs", off, "are disabled: Release, then Enable");
    if (f->unzeroed) /* a Stop or a fault came between a leg's F3 1 and its zero: its coordinates are unknown */
        return refuse(f, "enable: legs", f->unzeroed, "re-enabled but not zeroed: Release, then Enable");
    if (f->follow_mask) { /* (kept until the leg is zeroed: an Enable that fails on the leg is asked again; a Stop after the fault does not end it) */
        fw_reenable_legs(f, now, f->follow_mask);
        return true;
    }
    fw_set_target_all(f); /* resume where it stands */
    fw_admit_reset(f);
    f->state = f->unproven ? FW_ENABLING : FW_ON;
    f->has_fault = false;
    f->stop_settles = f->relapse = f->trip_only = false; /* (a fault's own bookkeeping goes with it) */
    f->usb_t = now;
    f->braked = false;
    fw_f5_all(f);
    if (f->unproven) fw_prove_start(f);
    return true;
}

// Release: the platform falls to the landing (F5 where each drive stands, then off). Taken at any pose, known or not (user 2026-12-12: the gearbox holds
// or the plate sinks a little, and a power-up recovers): no confirmation, no gate.
static bool power_release(fw_t *f, double now, fw_state s) {
    if (s != FW_FAULT) {
        if (!at_rest(f, "release")) return false;
    } else if (f->booted_mask != FW_ALL_LEGS) {
        snprintf(f->err, sizeof f->err, "release: the boot failed, there are no origins: reboot the failed legs (POWER reboot) or power-cycle the machine");
        return false;
    }
    f->follow_mask = 0; /* every leg lets go: nothing is left to re-enable */
    fw_set_target_all(f); /* F5 where each stands: no lag for F3 0 to refuse (§4); an adopted leg gets none (fw_f5: its Δ is unknown, F7 rested it) */
    fw_f5_all(f);
    f->state = FW_OFF;
    f->has_fault = false;
    f->braked = false;
    fw_at(f, now + FW_RELEASE_AFTER, TS_RELEASE, 0, NAN);
    return true;
}

// Stop: every drive braked to rest (F7) and the host's targets ignored
static bool power_stop(fw_t *f, fw_state s) {
    for (int i = 0; i < FW_N; i++)
        if (f->leg[i].drive == DV_ON || f->leg[i].adopted) fw_send_ctl(f, i, 0xF7, false); /* queued if its bus cannot take it now: fw_ctl.c */
    if (s == FW_ON || s == FW_ENABLING) f->state = FW_STOPPED;
    else if (s == FW_FAULT && !f->trip_only && !fw_legs_where(f, 0) && f->booted_mask == FW_ALL_LEGS) f->stop_settles = true; /* a non-trip fault: see fw_stop_settle */
    f->braked = true;
    fw_stop_settle(f);
    return true;
}

/* Issue #276: a leg that stopped answering is a fault that holds the drives (a host silence is a hold, fw_run.c host_silence, not a fault);
 * the host's Stop is the only way out a link
 * can take, and it must land whichever came first (a loss's Stop reaching a stalled-then-resumed emulator after the firmware's own 250 ms
 * fault). A Stop taken in a fault that trips nothing (no clear to undo, no boot unfinished) settles it to stopped, the braked, holding
 * state the Stop asks for, once every F7 is on the wire: until then the status says so. A trip stays a fault (Clear undoes it). */
void fw_stop_settle(fw_t *f) {
    if (!f->stop_settles || f->state != FW_FAULT || fw_ctl_pending(f, 0xF7)) return;
    f->stop_settles = false;
    f->state = FW_STOPPED;
    f->has_fault = false;
}

// true when every drive is either tripped or on: the fault is a stall trip the platform can hold through
static bool drives_running(const fw_t *f) {
    for (int i = 0; i < FW_N; i++)
        if (f->leg[i].drive != DV_TRIPPED && f->leg[i].drive != DV_ON) return false;
    return true;
}

// Clear: the tripped drives get 0x3D; the state waits for their re-enable (clear_to: stopped if the others run, else off)
static bool power_clear(fw_t *f, double now, fw_state s, unsigned tripped) {
    if (s == FW_FAULT && !f->trip_only) {
        snprintf(f->err, sizeof f->err, "clear: not only stall trips (%s): Release, then Enable", f->fault);
        return false;
    }
    f->clear_to = s == FW_FAULT && drives_running(f) ? FW_STOPPED : FW_OFF;
    f->trip_only = true; /* from off: only these trips are left */
    for (int i = 0; i < FW_N; i++)
        if (tripped >> i & 1) {
            fw_send_ctl(f, i, 0x3D, false);
            f->leg[i].drive = DV_CLEARING;
            f->leg[i].epoch++; /* a read asked before the 0x3D still says tripped */
            f->leg[i].quiet = now + FW_CLEAR_QUIET;
        }
    f->state = FW_CLEARING;
    f->relapse = false;
    fw_at(f, now + FW_CLEAR_WAIT, TS_EXPECT, tripped, NAN); /* past every re-enable (1.28-1.38 s): asked now */
    fw_at(f, now + FW_CLEAR_WAIT, TS_CLEARED, tripped, NAN);
    return true;
}

/* POWER inject (#953): a fault with nothing wrong, taken through the one owner (fw_fail) like any other, so that the way out of a fault (Enable resumes where the plate stands,
 * the drives never released) can be tried on the board without breaking anything. Only from on and only at rest (the same reads as an Enable's): the plate is held where it
 * is measured, which is where it already stands. */
static bool power_inject(fw_t *f, fw_state s) {
    if (s != FW_ON) {
        snprintf(f->err, sizeof f->err, "inject: not while %s", STATE[s]);
        return false;
    }
    if (!at_rest(f, "inject")) return false;
    fw_fail(f, "injected: a test fault (power inject): the drives hold where they stand; power enable resumes", false);
    return true;
}

bool fw_power(fw_t *f, double now, int action) {
    fw_state s = f->state;
    unsigned tripped = fw_legs_where(f, 0);
    f->now = now;
    f->err[0] = 0;
    fw_diag_end_all(f, DE_POWER_COMMAND); /* a hold still waiting for a follow fault's diagnosis goes out before any command acts */
    if (f->unpowered && action != FW_POWER_STOP) { /* (a Stop is never refused: with no drive powered it has nothing to brake) */
        snprintf(f->err, sizeof f->err, "%s: the motor supply is off (switch it on: MPWR)", ACTION[action]);
        return false;
    }
    if (action == FW_POWER_ENABLE && enable_from(s)) {
        return power_enable(f, now, s, tripped);
    }
    if (action == FW_POWER_RELEASE && release_from(s)) return power_release(f, now, s);
    if (action == FW_POWER_INJECT) return power_inject(f, s);
    if (action == FW_POWER_STOP && stop_from(f, s)) return power_stop(f, s);
    if (action == FW_POWER_CLEAR && tripped && clear_from(s)) return power_clear(f, now, s, tripped);
    if (action == FW_POWER_CLEAR && clear_from(s)) {
        snprintf(f->err, sizeof f->err, "clear: no drive is tripped: Release, then Enable");
        return false;
    }
    snprintf(f->err, sizeof f->err, "%s: not while %s", ACTION[action], STATE[s]);
    return false;
}

/* POWER reboot (wire action 5 + a leg): the boot of ONE drive again, for a leg that has no crank angle (found running at
 * power-up, then released) or whose boot failed. Only off or fault; that leg disabled; its crank angle unknown (a known one is
 * never taken from the landing again); nothing is sent to any other drive. Like a power-up it takes the leg to be on its
 * landing. The answer is "started": the leg's qok bit coming up in STATUS is the proof. */
bool fw_reboot(fw_t *f, double now, int leg) {
    f->now = now;
    f->err[0] = 0;
    fw_state s = f->state;
    if (leg < 0 || leg >= FW_N) {
        snprintf(f->err, sizeof f->err, "reboot: no leg %d", leg);
        return false;
    }
    if (f->unpowered) {
        snprintf(f->err, sizeof f->err, "reboot: the motor supply is off (switch it on: MPWR)");
        return false;
    }
    if (s != FW_OFF && s != FW_FAULT) {
        snprintf(f->err, sizeof f->err, "reboot: not while %s (off or fault only)", STATE[s]);
        return false;
    }
    const fw_leg *l = &f->leg[leg];
    if (f->qok_mask >> leg & 1) {
        snprintf(f->err, sizeof f->err, "reboot: leg %d's crank angle is known (qok 1): it is not taken from the landing again", leg);
        return false;
    }
    if (l->drive != DV_OFF || (l->enabled && !(f->fresh_mask >> leg & 1))) { /* (a fresh drive's 0x3A = 1 is its power-up state: its boot disables it, fw_boot.c) */
        snprintf(f->err, sizeof f->err, "reboot: leg %d is not disabled (drive held or running, 0x3A = %d): Release first", leg, l->enabled ? 1 : 0);
        return false;
    }
    fw_boot_restart(f, leg);
    return true;
}
