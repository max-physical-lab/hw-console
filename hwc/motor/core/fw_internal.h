/* The functions the core's own files call on each other. What the port and the app call is in fw_core.h. */
#ifndef FW_INTERNAL_H
#define FW_INTERNAL_H

#include "fw_core.h"

static inline double pymod(double a, double b) { /* Python's float % */
    double m = fmod(a, b);
    if (m != 0.0 && (b < 0) != (m < 0)) m += b;
    return m;
}

int fw_bus_of(const fw_t *f, int leg);
bool fw_tx(fw_t *f, int leg, const fw_frame *fr); /* false: not on the wire (the bus is recovering, or the port's FIFO is full) */
void fw_txq_clear(fw_bus *b);
bool fw_txq_pop(fw_bus *b, int64_t *seq, double *dt); /* the oldest of our queued frames leaves the port: its span's number and wire time; false if none is recorded (fw_send.c) */
void fw_f5(fw_t *f, int leg, double x);
void fw_f5_all(fw_t *f);
void fw_f5_legs(fw_t *f, unsigned legs);          /* the hold F5 of the legs in the mask */
void fw_set_target_all(fw_t *f);                  /* target = N (q - c), the setter: the playout restarts */
void fw_stream(fw_t *f, int leg, double mid);
void fw_reply_tick(fw_t *f, int leg, double start, double tr, bool current); /* start: the reply's first bit (fw_reads.c rx_start) */
void fw_sends(fw_t *f, double t);
bool fw_sending(const fw_t *f); /* the states whose slots send (fw_sends): ON, an unbraked fault or adopted boot, a partial ENABLING */
double fw_send_wake(const fw_t *f);
void fw_expect_reply(fw_t *f, int leg, double tau);
double fw_acquiring(const fw_t *f, int bus);
/* measurement hooks (#939): the HAL_PROF image (hal_prof.c) records each skipped slot and who last moved a bus's `free`; no code in any other build */
#ifdef HAL_PROF
void prof_skip(int bus, int leg, bool f5, double t, double go, double wire, double dead, double send_at, double slot_t);
void prof_free(int bus, unsigned cause); /* cause: an own frame's command byte, or 0x100 + the port's report (4 a drive's frame seen, 5 TX complete, 6 bus-off) */
void prof_send(int leg, double now, unsigned site); /* a leg's send_at was just set at `now`; site: hal_skip.h SKIP_SITE_* */
#define FW_PROBE_SKIP(...) prof_skip(__VA_ARGS__)
#define FW_PROBE_FREE(...) prof_free(__VA_ARGS__)
#define FW_PROBE_SEND(...) prof_send(__VA_ARGS__)
#else
#define FW_PROBE_SKIP(...) ((void)0)
#define FW_PROBE_FREE(...) ((void)0)
#define FW_PROBE_SEND(...) ((void)0)
#endif
void fw_dispatch(fw_t *f, int bus, double t);
void fw_unhold(fw_t *f, int leg);
bool fw_acquiring_by_partner(const fw_t *f, int leg);
int fw_start_k(const fw_t *f, int leg);            /* the place in the pattern a drive starts at (fw_slots.c) */
bool fw_locked(const fw_t *f, int leg);
double fw_send_time(const fw_t *f, int leg);
void fw_read(fw_t *f, unsigned which, int reg); /* reg < 0: by want / rotation */
bool fw_request(fw_t *f, int leg, int kind);
bool fw_request_frame(fw_t *f, int leg, int kind, const fw_frame *fr, uint8_t code, uint8_t dlc);
void fw_expect(fw_t *f, unsigned legs);
bool fw_fresh(fw_t *f, unsigned legs);
void fw_boot_start(fw_t *f);
void fw_boot_retry(fw_t *f, int leg);
void fw_boot_restart(fw_t *f, int leg);            /* POWER reboot of one leg: its boot again, nothing sent to any other (fw_boot.c) */
void fw_drives_silent(fw_t *f, unsigned mask, const char *m); /* the drives of `mask` gave no reply (fw_run.c): fw_q_forget and the fault `m` */
void fw_q_forget(fw_t *f, unsigned mask);          /* the drives of `mask` were silent (may have restarted): their angles are taken away (qok 0), the q before the silence kept as the next origin's reference (fw_turn.c) */
void fw_q_giveup(fw_t *f, int leg, double t);      /* a request to `leg` was given up on (before misses counts it): fw_turn.c */
void fw_q_settle(fw_t *f, double t);               /* lets go of the q_pre of legs well again (fw_turn.c) */
bool fw_restart_seen(fw_t *f, int leg, double q, double t); /* a position read q of `leg` at t says its drive restarted (fw_turn.c): the angle is forgotten, a fault said */
bool fw_turn_pick(fw_t *f, int leg, double res, double *q); /* the origin's whole turn: continuity with q_ref, else the window; false: ambiguous, refused (fw_turn.c) */
uint32_t fw_picked_crc(const fw_t *f);             /* the CONFIG CRC with each leg's picked turns in place of `turns` (fw_config.c) */
void fw_boot_done(fw_t *f, int leg, int kind, const fw_reply *r, double tr);
#if FW_ENDLESS
bool fw_fold_holds(const fw_leg *l);                /* the fold's 0x92 is out: no F5 to this drive (fw_fold.c) */
int fw_fold_rq(const fw_leg *l);                    /* the read the fold asks next; RQ_NONE: the slot's own */
void fw_fold_end(fw_leg *l);                        /* a zero by another hand: nothing left to fold */
void fw_fold_tick(fw_t *f);                         /* every fw_run: an axis at rest and far from its zero starts one */
bool fw_fold_got(fw_t *f, int leg, int kind, int64_t counts, double t); /* a reply the fold takes */
void fw_range_folded(fw_t *f);                      /* the range end's hold ends: nothing is left to fold (fw_admit.c) */
#endif
int fw_diag_rq(const fw_leg *l); /* the request a leg's diagnosis asks next; RQ_NONE: none */
void fw_diag_got(fw_t *f, int leg, int kind, const fw_reply *r, double tr); /* a reply the diagnosis asked for */
void fw_diag_open(fw_t *f, int leg);                 /* a follow fault of `leg`, now: its record starts, its first register is asked next (fw_follow_diag.c) */
void fw_diag_end(fw_t *f, int leg, fw_dend end);     /* its diagnosis ends: the deferred hold goes out, the line is said */
void fw_diag_end_all(fw_t *f, fw_dend end);
void fw_diag_close(fw_t *f, int leg, fw_dend end, fw_dhold hold); /* its record alone ends: nothing sent, nothing said (fw_supply) */
void fw_fail_defer(fw_t *f, const char *why, int leg); /* fw_fail with leg's hold deferred to its diagnosis (fw_fault.c) */
void fw_got_pos(fw_t *f, int leg, double r, double t);
void fw_got_trip(fw_t *f, int leg, bool tripped);
void fw_got_en(fw_t *f, int leg, bool enabled);
void fw_zero_here(fw_t *f, int leg);
unsigned fw_moving_legs(const fw_t *f, unsigned mask); /* legs in mask whose last speed is above FW_REST_OF (fw_power.c) */
void fw_reenable_legs(fw_t *f, double now, unsigned mask); /* F3 0, F3 1, the zero and the check stroke for the legs in mask, the others holding (fw_power.c) */
bool fw_proving(const fw_t *f);                        /* the check stroke of an Enable is under way (fw_prove.c) */
void fw_prove_start(fw_t *f);
void fw_prove_tick(fw_t *f, double t);
void fw_prove_got(fw_t *f, int leg, double r);
void fw_enable_drives(fw_t *f, double now, unsigned mask); /* F3 1 to the legs in mask, then the enable check (fw_power.c) */
void fw_at(fw_t *f, double t, int kind, unsigned mask, double until);
void fw_due_run(fw_t *f, const fw_due *d);
void fw_fail(fw_t *f, const char *why, bool trip); /* into fault: every drive held at its measured pose (a leg whose read is old keeps its command), never released */
void fw_say(fw_t *f, const char *why);
void fw_boot_finished(fw_t *f);
void fw_send_ctl(fw_t *f, int leg, int code, bool on); /* F3 on/off or a one-byte command (0x92 0xF7 0x3D): queued if its bus cannot take it now, never dropped (fw_ctl.c) */
void fw_ctl_flush(fw_t *f);                            /* the queued control frames that can go now */
void fw_ctl_cancel_enables(fw_t *f);                   /* a fault: an F3 1 not yet sent is dropped (nothing enables itself after a fault) */
void fw_ctl_drop_f5(fw_t *f, int leg);                 /* the leg's count is not the drive's any more: an F5 still queued for it would turn the drive */
void fw_ctl_push(fw_t *f, int leg, const fw_frame *fr); /* out now if its bus can take it, else queued (in order per bus) */
bool fw_reply_hazard(const fw_t *f, int leg);          /* a frame queued to that drive now would start together with its reply (fw_send.c) */
bool fw_ctl_leg_waiting(const fw_t *f, int leg);       /* a control frame for that drive is still waiting (its F5 must not overtake it) */
unsigned fw_ctl_pending(const fw_t *f, int code);      /* legs with a frame of that first byte still waiting */
unsigned fw_stale_legs(const fw_t *f);                 /* legs whose last position read is older than FW_READ_FRESH or none */
unsigned fw_legs_where(const fw_t *f, int what);       /* what: 0 tripped drives, 1 disabled legs, 2 enabled legs */
void fw_q_range(const fw_t *f, int leg, double *lo, double *hi); /* the crank range a leg's target may take (machine.h FW_Q_*) */
void fw_admit_reset(fw_t *f);                          /* the slew limiter's base: the pose held now (Enable) */
double fw_motor(const fw_t *f, int i, double q);        /* drive i's F5 target for crank angle q: sign N (q - c) */
bool fw_reboot(fw_t *f, double now, int leg);          /* POWER reboot: re-run drive `leg`'s boot (off/fault only, that leg disabled) */
void fw_slots(fw_t *f);
void fw_ping(fw_t *f);                                /* the drive heartbeat: each silent leg asked its version at a low rate (fw_ping.c) */
void fw_ping_given_up(fw_t *f, int leg);              /* a heartbeat ping went unanswered FW_NO_REPLY: not a miss, not a fault */
void fw_up_given_up(fw_t *f, int leg);                /* a powering-up drive's 0x3A went unanswered FW_NO_REPLY: not a miss; past its wait's end the wait is over (fw_boot.c) */
double fw_up_end(const fw_leg *l);                    /* when a powering-up drive's wait ends: FW_UP_READY after it first said enabled, else FW_UP_HEARD after its first answer, else its up_by (fw_boot.c) */
unsigned fw_back(const fw_t *f, double now);          /* the legs that are back (fw_status_t.back) */
void fw_legs_str(char *out, size_t n, unsigned mask); /* "[0, 1]" as Python prints a list of ints */
double fw_amin(const fw_t *f);

#endif
