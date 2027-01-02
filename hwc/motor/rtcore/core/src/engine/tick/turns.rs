//! An endless axis' drive coordinate ends (`FW_F5_TURNS`), and the board zeroes it again only under an axis at rest past half of it
//! (fw_fold.c). So after a rest an axis has at least `TURN_BUDGET` to go either way, and before it has used that up the engine brings the
//! motion to rest, waits for the fold and goes on. Below half the range the board folds nothing and the pause is harmless. The board's own
//! hold at the end stays as the guard against a host that does not do this.

use super::*;
use crate::fw_cfg::{ACCEL_LIM, ENDLESS, FOLD_DWELL, FOLD_STILL, RATIO, REST_MOTOR, TURN_BUDGET};

/// Beyond the board's dwell: its two pairs of reads round the 0x92, before which a new target ends the fold.
const FOLD_MARGIN_S: f64 = 0.1;
/// The share of the guard's acceleration the slowing of an uploaded path takes, and the stopping distance is reckoned with.
const SLOW_SHARE: f64 = 0.25;

/// What is known of each axis' distance to the end of its drive's range. Nothing is, until a rest has been seen: `spent` from the start.
#[derive(Debug, Clone, Copy)]
pub(super) struct Turns {
    /// Where the axes stood at their last rest (rad).
    anchor: [f64; AXES],
    /// Since when the command and the reads have stood (NaN: they do not), and where.
    since: f64,
    still_sent: [f64; AXES],
    still_read: [f64; AXES],
    spent: bool,
}

impl Default for Turns {
    fn default() -> Self {
        Self {
            anchor: [0.0; AXES],
            since: f64::NAN,
            still_sent: [0.0; AXES],
            still_read: [0.0; AXES],
            spent: true,
        }
    }
}

impl Turns {
    /// Whether the motion must stand for a rest before it goes on.
    pub(super) fn spent(&self) -> bool {
        ENDLESS && self.spent
    }

    pub(super) fn forget(&mut self) {
        *self = Self::default();
    }

    /// One tick's command (`None`: nothing is sent, so the board may be anywhere), the reads, and the command's velocity (rad/s).
    pub(super) fn observe(
        &mut self,
        t: f64,
        sent: Option<&[f64; AXES]>,
        read: &[f64; AXES],
        velocity: &[f64; AXES],
    ) {
        let Some(sent) = sent else {
            self.forget();
            return;
        };
        // the board's own: a target that stands, an axis whose speed is under `REST_MOTOR`, both for the whole dwell
        let dwell = FOLD_DWELL + FOLD_MARGIN_S;
        let stands = (0..AXES).all(|i| {
            (sent[i] - self.still_sent[i]).abs() * RATIO[i] <= FOLD_STILL
                && (read[i] - self.still_read[i]).abs() * RATIO[i] <= REST_MOTOR * dwell / 2.0
        });
        if !stands || self.since.is_nan() {
            (self.since, self.still_sent, self.still_read) = (t, *sent, *read);
        } else if t - self.since >= dwell {
            (self.anchor, self.spent) = (*read, false);
        }
        // An uploaded path has one time base: every axis takes as long to stop as the slowest. Twice the straight ramp's distance, for a
        // path that is still speeding up.
        let ramp = (0..AXES)
            .map(|i| velocity[i].abs() / (SLOW_SHARE * ACCEL_LIM[i].to_radians()))
            .fold(0.0, f64::max);
        self.spent |= (0..AXES)
            .any(|i| (read[i] - self.anchor[i]).abs() + velocity[i].abs() * ramp >= TURN_BUDGET[i]);
    }
}

/// How far an uploaded path's time base may change its rate this tick (per second): no more than `SLOW_SHARE` of each axis' acceleration, and
/// with the path's own no more than the guard's whole. `v` and `a`: the path's first and second derivative at the time it is at.
pub(super) fn rate_step(rate: f64, v: &[f64; AXES], a: &[f64; AXES]) -> f64 {
    (0..AXES)
        .map(|i| {
            let limit = ACCEL_LIM[i];
            let left = (0.9 * limit - rate * rate * a[i].abs()).clamp(0.0, SLOW_SHARE * limit);
            left / v[i].abs()
        })
        .fold(f64::INFINITY, f64::min)
}

impl ControlEngine {
    /// The start time an uploaded path is read from this tick: its time base slows to a stop while the axes' range is spent and runs again
    /// after the rest, so the path goes on from the point it stood at.
    pub(super) fn slow_path(&mut self, t: f64, start_t: f64) -> f64 {
        let (dt, h) = (self.filter_dt(), self.traj.dt());
        let s = t - start_t;
        let [before, here, after] = [s - h, s, s + h].map(|s| self.traj.eval(s).0);
        let v = core::array::from_fn(|i| (after[i] - before[i]) / (2.0 * h));
        let a = core::array::from_fn(|i| (after[i] - 2.0 * here[i] + before[i]) / (h * h));
        let step = rate_step(self.traj_rate, &v, &a) * dt;
        self.traj_rate = if self.turns_left.spent() {
            (self.traj_rate - step).max(0.0)
        } else {
            (self.traj_rate + step).min(1.0)
        };
        let start_t = start_t + (1.0 - self.traj_rate) * dt;
        if let ControlMode::Trajectory { start_t: held, .. } = &mut self.mode {
            *held = start_t;
        }
        start_t
    }
}

#[cfg(all(test, endless))]
mod tests {
    use super::*;

    fn at(turns: f64) -> [f64; AXES] {
        core::array::from_fn(|i| turns * core::f64::consts::TAU / RATIO[i])
    }

    /// Ticks of 10 ms from `t` for `secs`, standing at `q`.
    fn stand(turns: &mut Turns, t: &mut f64, secs: f64, q: [f64; AXES]) {
        for _ in 0..(secs * 100.0) as u32 {
            *t += 0.01;
            turns.observe(*t, Some(&q), &q, &[0.0; AXES]);
        }
    }

    #[test]
    fn only_a_rest_of_the_boards_dwell_gives_the_range_back() {
        let (mut s, mut t) = (Turns::default(), 0.0);
        stand(&mut s, &mut t, 0.4, at(0.0));
        assert!(s.spent(), "nothing is known before a whole rest");
        stand(&mut s, &mut t, 0.4, at(0.0));
        assert!(!s.spent());
        let far = at(256.0);
        s.observe(t + 0.01, Some(&far), &far, &[0.0; AXES]);
        assert!(s.spent(), "past the budget");
        stand(&mut s, &mut t, 0.4, far);
        assert!(s.spent(), "0.4 s is no rest");
        stand(&mut s, &mut t, 0.4, far);
        assert!(!s.spent());
        s.observe(t + 0.01, None, &far, &[0.0; AXES]);
        assert!(s.spent(), "nothing sent, nothing known");
    }

    #[test]
    fn reads_that_creep_under_a_standing_command_are_no_rest() {
        let (mut s, mut t) = (Turns::default(), 0.0);
        for k in 0..100 {
            t += 0.01;
            s.observe(t, Some(&at(0.0)), &at(f64::from(k) * 0.005), &[0.0; AXES]);
        }
        assert!(s.spent(), "0.5 motor turns/s is no rest");
    }

    #[test]
    fn a_speed_spends_its_stopping_distance() {
        let (mut s, mut t) = (Turns::default(), 0.0);
        stand(&mut s, &mut t, 1.0, at(0.0));
        let q = at(240.0);
        s.observe(t + 0.01, Some(&q), &q, &[0.0; AXES]);
        assert!(!s.spent());
        let v = [1300f64.to_radians(); AXES];
        s.observe(t + 0.02, Some(&q), &q, &v);
        assert!(s.spent());
    }

    #[test]
    fn a_slower_axis_stops_over_the_fastest_ones_time() {
        let (mut s, mut t) = (Turns::default(), 0.0);
        stand(&mut s, &mut t, 1.0, at(0.0));
        let mut q = at(0.0);
        q[1] = at(240.0)[1];
        let mut v = [0.0; AXES];
        v[1] = 800f64.to_radians();
        s.observe(t + 0.01, Some(&q), &q, &v);
        assert!(!s.spent(), "alone it stops in time");
        v[0] = 1300f64.to_radians();
        s.observe(t + 0.02, Some(&q), &q, &v);
        assert!(s.spent(), "the path's one time base");
    }
}
