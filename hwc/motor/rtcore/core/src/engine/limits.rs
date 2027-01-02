//! What the pose filter plans and holds a stream's cranks within (`PoseFilter::follow_with`): the gains it shares the crank budget by, and the most its axes
//! and its cranks may do. A stream certified in a tilt cone gets the cone's own (`TiltRegion::gains`); where any other goes, nobody has said.

use crate::AXES;
use crate::machine::{FILTER_A_MAX, FILTER_GAINS, SPEED_MAX, filter_budget};
use crate::tag_grid::{A_G, V_G};

/// A machine config's limits per axis (deg/s, deg/s^2): ordinary motion, a catch-up and a lagging stream keep to `v_max` and `a_max`; a
/// brake (a Stop, a hold, a stream that ran out) sheds speed at `a_stop`. Without them all keep to the machine's own (`SPEED_MAX`,
/// `FILTER_A_MAX`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AxisLimits {
    pub v_max: [f64; AXES],
    pub a_max: [f64; AXES],
    pub a_stop: [f64; AXES],
}

impl AxisLimits {
    /// Why these are not limits this machine can keep to.
    pub fn check(&self) -> Result<(), String> {
        let within =
            |v: &[f64; AXES], most: &[f64; AXES]| (0..AXES).all(|i| v[i] > 0.0 && v[i] <= most[i]);
        if !within(&self.v_max, &SPEED_MAX)
            || !within(&self.a_max, &FILTER_A_MAX)
            || !within(&self.a_stop, &FILTER_A_MAX)
        {
            return Err(format!(
                "v_max {:?}, a_max {:?} and a_stop {:?} must be above 0 and within what the machine follows ({SPEED_MAX:?}, {FILTER_A_MAX:?})",
                self.v_max, self.a_max, self.a_stop
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Limits {
    /// The most any one crank turns per unit of each axis (deg per mm, deg per deg).
    pub(crate) gains: [f64; AXES],
    /// The most each axis is accelerated (mm/s^2, deg/s^2).
    pub(crate) a_max: [f64; AXES],
    /// The crank acceleration the stops are planned within (deg/s^2).
    pub(crate) budget: f64,
    /// The speed at which a crank turns as far as the longest frame may turn it (deg/s).
    pub(crate) speed: f64,
    /// The most each axis moves (mm/s, deg/s).
    pub(crate) v_max: [f64; AXES],
}

impl Limits {
    /// Of a stream with no region, whose spacings are up to `rho_max` times one another. Its gains are only an estimate of those on its way, so a stop
    /// verified at one spacing can read higher at another, and is planned within what `a_cap_at` leaves for the widest change.
    pub(crate) fn near_home(rho_max: f64) -> Self {
        Self {
            gains: FILTER_GAINS,
            a_max: FILTER_A_MAX,
            budget: filter_budget(rho_max),
            speed: f64::INFINITY,
            v_max: SPEED_MAX,
        }
    }

    /// Of a stream held to the config's limits: each axis has the whole of its own, whatever the others do.
    pub(crate) fn of_axes(axes: &AxisLimits) -> Self {
        Self {
            a_max: axes.a_max,
            v_max: axes.v_max,
            budget: (0..AXES).map(|i| FILTER_GAINS[i] * axes.a_max[i]).sum(),
            ..Self::near_home(1.0)
        }
    }

    /// Of a brake under the config's limits: `of_axes` with the stop deceleration.
    pub(crate) fn stopping(axes: &AxisLimits) -> Self {
        Self::of_axes(&AxisLimits {
            a_max: axes.a_stop,
            ..*axes
        })
    }

    /// Of a stream in a cone where no crank turns more than `gains`: its stops take the whole of `A_G`, and so does an axis that moves alone.
    pub(crate) fn of_cone(gains: [f64; AXES]) -> Self {
        Self {
            gains,
            a_max: gains.map(|per_unit| A_G / per_unit),
            budget: A_G,
            speed: V_G,
            v_max: [f64::INFINITY; AXES],
        }
    }
}
