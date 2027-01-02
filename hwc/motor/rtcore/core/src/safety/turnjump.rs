//! Whole-turn relabels in the G474's reads (#1282).
//!
//! Per leg, every read is judged against the leg's last usable read. Two answers, one rule: a relabel is **counted** (the host
//! checks the pose) whenever the read may have changed its turn, and it **trips** (`engine/tick.rs`) only when the drives are
//! energised and the step is unexplained. A "turn" is one motor turn; "step" the change between the two reads; "energised" the
//! drives at the frame before or at this one.
//!
//! | the span between the two reads          | counted                                                        | trips          |
//! |-----------------------------------------|----------------------------------------------------------------|----------------|
//! | sent command known at both ends         | step off the sent change by half a turn; any across a gap (1)  | if counted     |
//! | board On, command not known             | any half-turn step                                             | if counted     |
//! | energised, not On, before and now (2)   | step outside 0..last speed x time by half a turn, or by what   | if counted     |
//! |                                         | is left of one; a range a turn wide                            |                |
//! | went On -> not On, enabled or released  | a half-turn step past `reach_rad`; a reach of half a turn      | the step alone |
//! | drives off throughout                   | half-turn step past top speed x time; any across a gap (1)     | never          |
//! | an ORIGIN write of the axis             | any half-turn step, read inside the written turn               | never          |
//!
//! (1) a gap (reads with the angle unknown), and the `SETTLE_S` after it or after the first read. A stamp that went back is
//! such a gap and counts in every row but the third's range rule, which needs time to run forward.
//! (2) nothing is sent and nothing accelerates the leg: the board's Stop is an emergency stop of unmeasured deceleration.
//! An endless axis is on the wire within one output turn: in the first two rows, with the drives on at the frame before, a
//! leg that could have gone half an output turn (`reach_rad`) is counted and trips whatever the step reads.
//! One read given up on is no gap for an axis that stands or moves within its limits.

use std::f64::consts::PI;

use crate::AXES;
use crate::fw_cfg::{ACCEL_LIM, ENDLESS, F5_RPM, RATIO};
use crate::wire::NO_TURN;

/// One motor turn of axis `i` in crank rad (`host/link/calmodel.py` TURN).
pub const fn turn_rad(i: usize) -> f64 {
    2.0 * PI / RATIO[i]
}

/// The fastest axis `i` turns, rad/s: the F5 speed field's top, `FW_F5_RPM`, through its gearbox.
/// `tests/fixtures/f5_limits.json` pins the Stewart's RPM, and one Rust and one Python test read it.
pub const fn v_max_rad_s(i: usize) -> f64 {
    F5_RPM * 2.0 * PI / 60.0 / RATIO[i]
}
/// How far axis `i` can have gone in `dt` s, rad, from `speed` rad/s: no command accelerates it past `ACCEL_LIM`, nothing turns it past its top speed.
fn reach_rad(i: usize, speed: f64, dt: f64) -> f64 {
    (speed * dt + 0.5 * ACCEL_LIM[i].to_radians() * dt * dt).min(v_max_rad_s(i) * dt)
}
/// A read's noise and a stopped axis's sag, rad: the room past the written turn, and under a turn's width for a coasting range.
const READ_TOL: f64 = 0.02;
/// G474 stamp seconds a leg stays unsettled after its first read, a gap or a stamp going back (`SETTLE`).
pub const SETTLE_S: f64 = 1.0;

/// The legs one STATUS relabelled: bit `i` of `legs`, and each one's read before the step (`was_rad[i]`, rad).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Relabel {
    pub legs: u8,
    /// Of those, the ones unexplained with the drives energised: the engine trips on them.
    pub trips: u8,
    pub was_rad: [f64; AXES],
    /// The drives were energised in this frame or in the one before it.
    pub driven: bool,
}

#[derive(Debug, Clone, Copy)]
struct Leg {
    /// The leg's last usable read: (angle rad, G474 stamp s, the same instant on the host clock, s).
    last: Option<(f64, f64, f64)>,
    /// Its velocity at `last`, lowest and highest rad/s, from its last two reads; `None` while there is one alone.
    vel: Option<(f64, f64)>,
    /// A read came with the leg's angle unknown since `last`.
    gap: bool,
    /// The stamp the leg's unsettled stretch ends at.
    until: f64,
}

/// Entries of sent-crank history: 512 ticks is 0.64 s at 800 Hz, past the longest silence the board rides
/// through (three missing answers) and short of the 2 s gaps the strict answer exists for.
const SENT_CAP: usize = 512;
/// How stale the sent entry nearest a span end may be for the command over the span to count as known, s:
/// while the engine sends, entries stand a tick apart; an end this far from its nearest entry sat through a
/// stretch with no sends (drives off, a stop, the board holding by itself), so the command is not known.
const COVER_TOL_S: f64 = 0.010;

/// Fixed ring of the cranks as sent, by host-clock time, monotonic. No allocation after `new`.
#[derive(Debug, Clone)]
struct SentHist {
    entries: [(f64, [f64; AXES]); SENT_CAP],
    head: usize,
    len: usize,
}

impl SentHist {
    fn new() -> Self {
        Self {
            entries: [(0.0, [0.0; AXES]); SENT_CAP],
            head: 0,
            len: 0,
        }
    }

    fn push(&mut self, t: f64, q: &[f64; AXES]) {
        if self.len > 0 {
            let newest = (self.head + self.len - 1) % SENT_CAP;
            if self.entries[newest].0 == t {
                self.entries[newest].1 = *q;
                return;
            }
        }
        let idx = (self.head + self.len) % SENT_CAP;
        if self.len == SENT_CAP {
            self.head = (self.head + 1) % SENT_CAP;
        } else {
            self.len += 1;
        }
        self.entries[idx] = (t, *q);
    }

    /// The latest entry at or before `t`.
    fn at_or_before(&self, t: f64) -> Option<(f64, [f64; AXES])> {
        let (mut lo, mut hi) = (0usize, self.len);
        while lo < hi {
            let mid = (lo + hi) / 2;
            if self.entries[(self.head + mid) % SENT_CAP].0 <= t {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        (lo > 0).then(|| self.entries[(self.head + lo - 1) % SENT_CAP])
    }

    /// The sent change of `leg` between host times `t0` and `t1`, when both ends stand within
    /// `COVER_TOL_S` of a sent entry; `None` when the command over the span is not known.
    fn cmd_delta(&self, leg: usize, t0: f64, t1: f64) -> Option<f64> {
        let (ta, qa) = self.at_or_before(t0)?;
        if t0 - ta > COVER_TOL_S {
            return None;
        }
        let (tb, qb) = self.at_or_before(t1)?;
        if t1 - tb > COVER_TOL_S {
            return None;
        }
        Some(qb[leg] - qa[leg])
    }
}

/// The drives as one STATUS reports them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Drives {
    /// None is energised.
    Off,
    /// Energised on a board that is not On: braking or holding by itself, following no command.
    Holding,
    /// The board is On: the drives follow the sent command.
    Commanded,
}

/// A replay that knows only whether the drives were on reads them as following the command.
impl From<bool> for Drives {
    fn from(on: bool) -> Self {
        if on { Self::Commanded } else { Self::Off }
    }
}

/// The turn judge of one engine, fed every new STATUS frame in arrival order.
#[derive(Debug, Clone)]
pub struct TurnJudge {
    legs: [Leg; AXES],
    prev: Drives,
    sent: SentHist,
    /// The turns an ORIGIN write set, until the axis is next read.
    written: [Option<i16>; AXES],
}

impl Default for TurnJudge {
    fn default() -> Self {
        Self::new()
    }
}

impl TurnJudge {
    pub fn new() -> Self {
        Self {
            legs: [Leg {
                last: None,
                vel: None,
                gap: false,
                until: f64::NEG_INFINITY,
            }; AXES],
            prev: Drives::Off,
            sent: SentHist::new(),
            written: [None; AXES],
        }
    }

    /// The board took an ORIGIN write of `turns` (`NO_TURN`: axis not written); every frame fed after this was read after it.
    pub fn origin_written(&mut self, turns: &[i16; AXES]) {
        for (slot, &n) in self.written.iter_mut().zip(turns) {
            if n != NO_TURN {
                *slot = Some(n);
            }
        }
    }

    /// Records the cranks as sent at host-clock time `t` (s): what later steps are compared against.
    pub fn note_sent(&mut self, t: f64, q: &[f64; AXES]) {
        if t.is_finite() && q.iter().all(|v| v.is_finite()) {
            self.sent.push(t, q);
        }
    }

    /// One STATUS frame: its drives, the per-leg validity bits, the reads (rad), their
    /// G474 stamps (s) and the same instants on the host clock (s). `Some` when at least one leg was relabelled.
    pub fn frame(
        &mut self,
        drives: impl Into<Drives>,
        qok: u8,
        q: &[f64; AXES],
        t: &[f64; AXES],
        th: &[f64; AXES],
    ) -> Option<Relabel> {
        let drives = drives.into();
        let prev = self.prev;
        let was_on = prev != Drives::Off;
        let on = drives != Drives::Off;
        let driven = was_on || on;
        let coasting = prev == Drives::Holding && drives == Drives::Holding;
        self.prev = drives;

        let (mut legs, mut trips) = (0u8, 0u8);
        let mut was_rad = [0.0; AXES];
        for (i, leg) in self.legs.iter_mut().enumerate() {
            if (qok >> i) & 1 == 0 || !q[i].is_finite() || !t[i].is_finite() || !th[i].is_finite() {
                leg.gap = leg.last.is_some();
                continue;
            }
            let (ti, turn) = (t[i], turn_rad(i));
            // An ORIGIN write of this axis, if this is its first read since, inside the written turn.
            let written = self.written[i].take().is_some_and(|n| {
                let mut off = q[i] - (f64::from(n) + 0.5) * turn;
                if ENDLESS {
                    off = (off + PI).rem_euclid(2.0 * PI) - PI; // (the wire holds it within one output turn)
                }
                off.abs() <= turn / 2.0 + READ_TOL
            });
            // A repeated stamp is no going back: the G474's 800 Hz STATUS repeats one (#943).
            let fresh = match leg.last {
                None => true,
                Some((_, t_prev, _)) => leg.gap || ti < t_prev,
            };
            // The step is not where the leg went: `velocity` is not measured from it.
            let mut jumped = false;
            if let Some((q_prev, t_prev, th_prev)) = leg.last {
                let (step, dt) = (q[i] - q_prev, ti - t_prev);
                let half = step.abs() >= turn / 2.0;
                // The command over the span is known only where sent entries cover both ends.
                let cmd = self.sent.cmd_delta(i, th_prev, th[i]);
                let unsent = driven && drives != Drives::Commanded && cmd.is_none();
                let speed = leg
                    .vel
                    .map_or(f64::INFINITY, |(lo, hi)| hi.abs().max(lo.abs()));
                let coast = leg.vel.filter(|_| unsent && coasting && dt >= 0.0);
                let (counted, tripped) = if written {
                    (half, false)
                } else if let Some((slow, fast)) = coast {
                    let top = v_max_rad_s(i) * dt;
                    let lo = (slow.min(0.0) * dt).max(-top);
                    let hi = (fast.max(0.0) * dt).min(top);
                    // (a whole turn lost or gained stands at least `turn - (hi - lo)` outside)
                    jumped = (lo - step).max(step - hi).max(0.0)
                        >= (turn / 2.0).min(turn - (hi - lo) - READ_TOL);
                    (jumped, jumped)
                } else if unsent {
                    let reach = reach_rad(i, speed, dt);
                    jumped = half && (dt < 0.0 || step.abs() > reach);
                    (jumped || reach >= turn / 2.0, jumped)
                } else {
                    jumped = ENDLESS && was_on && reach_rad(i, speed, dt) > PI
                        || half
                            && (fresh
                                || ti < leg.until
                                || if driven {
                                    cmd.is_none_or(|c| (step - c).abs() >= turn / 2.0)
                                } else {
                                    step.abs() > v_max_rad_s(i) * dt
                                });
                    (jumped, jumped && driven)
                };
                if counted {
                    legs |= 1 << i;
                    trips |= u8::from(tripped) << i;
                    was_rad[i] = q_prev;
                }
            }
            if written {
                leg.last = Some((q[i], ti, th[i])); // (a new baseline; the stopped axis keeps its velocity)
                leg.gap = false;
                continue;
            }
            match leg.last {
                Some((q_prev, t_prev, _)) if !fresh && !jumped => {
                    if ti > t_prev {
                        let (dt, step) =
                            (ti - t_prev, (q[i] - q_prev + PI).rem_euclid(2.0 * PI) - PI);
                        let v = step / dt; // (a coasting axis is no faster at the end than its mean)
                        let e = if coasting {
                            0.0
                        } else {
                            0.5 * ACCEL_LIM[i].to_radians() * dt
                        };
                        leg.vel = Some((v - e, v + e));
                    }
                }
                // A holding board: the velocity stays a bound. One that was sent something in the span may have sped up.
                Some((_, t_prev, _))
                    if drives == Drives::Holding && ti >= t_prev && (coasting || !jumped) =>
                {
                    if !coasting {
                        let (more, top) =
                            (ACCEL_LIM[i].to_radians() * (ti - t_prev), v_max_rad_s(i));
                        leg.vel = leg
                            .vel
                            .map(|(lo, hi)| ((lo - more).max(-top), (hi + more).min(top)));
                    }
                }
                _ => leg.vel = None,
            }
            if fresh {
                leg.until = ti + SETTLE_S;
            }
            leg.last = Some((q[i], ti, th[i]));
            leg.gap = false;
        }
        (legs != 0).then_some(Relabel {
            legs,
            trips,
            was_rad,
            driven,
        })
    }
}

#[cfg(all(test, machine = "stewart"))]
mod tests {
    use std::path::PathBuf;

    use super::*;

    const TURN_RAD: f64 = turn_rad(0);
    use crate::wire::QOK_ALL;

    /// Feeds STATUS frames whose host stamps equal their G474 stamps.
    struct Feed {
        j: TurnJudge,
    }

    impl Feed {
        fn new() -> Self {
            Self {
                j: TurnJudge::new(),
            }
        }

        fn frame(&mut self, qok: u8, q: [f64; AXES], t: [f64; AXES], on: bool) -> Option<Relabel> {
            self.j.frame(on, qok, &q, &t, &t)
        }

        /// The cranks as sent at `t`, leg 0 at `q0` and the rest at 0.
        fn sent0(&mut self, t: f64, q0: f64) {
            self.j.note_sent(t, &[q0, 0.0, 0.0, 0.0, 0.0, 0.0]);
        }

        /// The next frame with leg 0 reading `q0` at stamp `t` and every other leg reading 0 at the same stamp.
        fn leg0(&mut self, q0: f64, t: f64, on: bool) -> u8 {
            self.leg0_qok(QOK_ALL, q0, t, on)
        }

        fn leg0_qok(&mut self, qok: u8, q0: f64, t: f64, on: bool) -> u8 {
            let mut q = [0.0; AXES];
            q[0] = q0;
            self.frame(qok, q, [t; AXES], on).map_or(0, |r| r.legs)
        }
    }

    #[test]
    fn a_turn_one_status_after_a_gap_is_a_relabel_though_the_crank_could_move_it() {
        let mut f = Feed::new();
        assert_eq!(f.leg0(0.0, 1.0, false), 0);
        assert_eq!(f.leg0_qok(QOK_ALL & !1, 0.0, 1.1, false), 0); // leg 0 unknown
        assert_eq!(f.leg0((-8.09_f64).to_radians(), 4.0, false), 0); // its first angle back
        // 22.5 deg in 47 ms is under V_MAX x dt (52 deg), still a relabel: a fresh leg after a gap is never motion
        assert_eq!(
            f.leg0((-8.09_f64).to_radians() - TURN_RAD, 4.047, false),
            0b1
        );
    }

    #[test]
    fn the_same_step_after_the_settle_is_motion_when_the_crank_could_make_it() {
        let mut f = Feed::new();
        f.leg0(0.0, 1.0, false);
        f.leg0(0.0, 1.0 + SETTLE_S + 0.1, false);
        // 22.5 deg in 47 ms: the crank could make it
        assert_eq!(f.leg0(TURN_RAD, 1.0 + SETTLE_S + 0.147, false), 0);
    }

    #[test]
    fn a_stamp_that_went_back_opens_a_new_settle() {
        let mut f = Feed::new();
        f.leg0(0.0, 50.0, false);
        f.leg0(0.0, 51.0 + SETTLE_S, false);
        assert_eq!(f.leg0(0.0, 3.0, false), 0); // a G474 reset: the stamps restart
        assert_eq!(f.leg0(TURN_RAD, 3.047, false), 0b1);
    }

    #[test]
    fn the_first_read_of_a_session_opens_the_settle_too() {
        let mut f = Feed::new();
        assert_eq!(f.leg0(0.0, 0.0, false), 0);
        assert_eq!(f.leg0(TURN_RAD, 0.047, false), 0b1);
        assert_eq!(f.leg0(TURN_RAD + 0.001, SETTLE_S + 0.5, false), 0);
    }

    #[test]
    fn a_repeated_stamp_is_no_going_back_so_it_does_not_reopen_the_settle() {
        // #943: the G474 repeats one read's stamp across several reads (seven at one stamp on the bench). A repeat
        // judges as its one copy does, at a gap where the crank could make the step, and where it could not.
        for gap in [0.030, 0.200] {
            let mut verdicts = Vec::new();
            for copies in [1, 7] {
                let mut f = Feed::new();
                f.leg0(0.0, 1.0, false); // the first read opens the settle to 2.0
                for _ in 0..copies {
                    f.leg0(0.0, 2.1, false); // settled, and its stamp repeated
                }
                verdicts.push(f.leg0(TURN_RAD, 2.1 + gap, false));
            }
            assert_eq!(verdicts, [0, 0], "gap {gap}");
        }
    }

    #[test]
    fn a_step_the_command_explains_is_motion_and_one_it_does_not_is_a_relabel() {
        // #1985: the step between a leg's two reads is compared with the sent change over the same span:
        // explained (a fast move carried across missing answers) is motion at any gap; unexplained by a
        // whole turn is a relabel; a step under half a turn is none, however far the command moved.
        // (span s, sent change deg, read step deg, verdict)
        let cases: [(f64, f64, f64, u8); 5] = [
            (0.040, 0.0, 11.25, 0b1),
            (0.160, 11.25, 11.25, 0),
            (0.160, 22.5, 45.0, 0b1),
            (0.160, -11.25, 11.25, 0b1),
            (0.160, 30.0, 5.0, 0),
        ];
        for (span_s, cmd_deg, step_deg, want) in cases {
            let mut f = Feed::new();
            let t0 = 1.0 + SETTLE_S + 0.1;
            f.leg0(0.0, 1.0, true);
            f.leg0(0.0, t0, true);
            f.sent0(t0, 0.0);
            f.sent0(t0 + span_s, cmd_deg.to_radians());
            assert_eq!(
                f.leg0(step_deg.to_radians(), t0 + span_s, true),
                want,
                "span {span_s} s, sent {cmd_deg} deg, step {step_deg} deg"
            );
        }
    }

    #[test]
    fn a_step_with_no_known_command_is_a_relabel() {
        // No sent entry covers the span (the daemon just started, a stop inside it): the strict answer.
        let mut f = Feed::new();
        f.leg0(0.0, 1.0, true);
        f.leg0(0.0, 1.0 + SETTLE_S + 0.1, true);
        assert_eq!(f.leg0(TURN_RAD, 1.0 + SETTLE_S + 0.1 + 0.160, true), 0b1);
    }

    #[test]
    fn a_turn_off_at_the_first_read_back_after_a_long_gap_is_a_relabel() {
        let mut f = Feed::new();
        f.leg0(0.0, 1.0, true);
        f.leg0(0.0, 1.0 + SETTLE_S + 0.1, true);
        assert_eq!(f.leg0_qok(QOK_ALL & !1, 0.0, 2.2, true), 0); // leg 0 unknown for 2 s
        assert_eq!(f.leg0(TURN_RAD, 4.2, true), 0b1);
        // The same first read back with the command over the gap known and explaining the step: still a
        // relabel, because the first read after a gap is unsettled (`fresh`).
        let mut f = Feed::new();
        f.leg0(0.0, 1.0, true);
        f.leg0(0.0, 1.0 + SETTLE_S + 0.1, true);
        f.sent0(1.0 + SETTLE_S + 0.1, 0.0);
        f.sent0(4.2, TURN_RAD);
        assert_eq!(f.leg0_qok(QOK_ALL & !1, 0.0, 2.2, true), 0);
        assert_eq!(f.leg0(TURN_RAD, 4.2, true), 0b1);
    }

    #[test]
    fn the_drives_of_the_previous_frame_count_as_driven() {
        // "On" in either the previous STATUS or this one. Off after on, the step is still under drive.
        let mut f = Feed::new();
        f.leg0(0.0, 1.0, true);
        f.leg0(0.0, 2.1, true);
        f.leg0(0.0, 2.101, true); // standing, its speed known closely
        let r = f.frame(
            QOK_ALL,
            [TURN_RAD / 2.0, 0.0, 0.0, 0.0, 0.0, 0.0],
            [2.14; AXES],
            false,
        );
        assert_eq!(r.map(|r| (r.legs, r.driven)), Some((0b1, true)));
    }

    #[test]
    fn a_step_past_the_sent_history_is_a_relabel_at_any_span() {
        // The sent entries stand at the first read's instant only: the span's far end is uncovered, so the
        // command is not known and the answer is strict, at a short span and a long one alike.
        for span_s in [0.040, 2.0] {
            let mut f = Feed::new();
            let t0 = 1.0 + SETTLE_S + 0.1;
            f.leg0(0.0, 1.0, true);
            f.leg0(0.0, t0, true);
            f.sent0(t0, 0.0);
            assert_eq!(
                f.leg0(TURN_RAD / 2.0, t0 + span_s, true),
                0b1,
                "span {span_s} s"
            );
        }
    }

    /// `V_MAX_RAD_S` is the F5 field's top through the gearbox, with the ceiling read from the fixture the host's
    /// `F5_RPM_MAX` is pinned to (`tests/test_f5_limits.py`): a drift on either side fails a test.
    #[test]
    #[allow(clippy::unwrap_used, clippy::expect_used)]
    fn v_max_is_the_shared_f5_ceiling_through_the_gearbox() {
        let path = PathBuf::from(env!("RTCORE_REPO")).join("tests/fixtures/f5_limits.json");
        let fixture: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let rpm = fixture["f5_rpm_max"].as_f64().unwrap();
        assert!((v_max_rad_s(0) - rpm * std::f64::consts::TAU / 60.0 / RATIO[0]).abs() < 1e-12);
    }
}

#[cfg(all(test, machine = "gimbal"))]
mod endless {
    use super::*;

    /// Holding frames of axis 0, its total angle as the daemon unwraps it.
    fn frame(j: &mut TurnJudge, q0: f64, t: f64) -> (u8, u8) {
        let mut q = [0.0; AXES];
        q[0] = q0;
        let (t, qok) = ([t; AXES], crate::wire::QOK_ALL);
        j.frame(Drives::Holding, qok, &q, &t, &t)
            .map_or((0, 0), |r| (r.legs, r.trips))
    }

    #[test]
    fn a_holding_endless_axis_coasts_past_half_its_output_turn_and_a_lost_turn_is_never_silent() {
        const DT: f64 = 1.0 / 800.0;
        let mut j = TurnJudge::new();
        let (v, mut q, mut t) = (2.0, 0.0, 1.0);
        for _ in 0..2000 {
            (q, t) = (q + v * DT, t + DT);
            assert_eq!(frame(&mut j, q, t), (0, 0), "coasting at {q} rad");
        }
        assert!(q > PI, "premise: the total went past half an output turn");
        // it stands, then a whole motor turn is lost in a second without STATUS
        for _ in 0..3 {
            t += DT;
            assert_eq!(frame(&mut j, q, t), (0, 0));
        }
        assert_eq!(frame(&mut j, q + turn_rad(0), t + 1.0), (1, 1));
    }
}
