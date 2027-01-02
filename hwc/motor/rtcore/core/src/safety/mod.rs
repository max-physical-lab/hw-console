//! Runtime safety guards, trim ramp, and source-switch continuity.

pub mod accel;
pub mod level;
pub mod switch;
pub mod turnjump;

pub use accel::{A_TRIM, AccelGuard, ENABLE_GAP_RAD, GuardTrip, check_jump, guard_reading, within};
pub use level::{RAMP, RAMP_ACC, ramp, settle};
pub use switch::{SWITCH_MAX, SourceLabel, SourceSwitch, SwitchEvent};
