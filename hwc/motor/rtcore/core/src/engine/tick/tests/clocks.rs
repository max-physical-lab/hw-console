use super::super::*;
use super::common::*;

/// #1727: the gyro alarm fits the ESP's clock by the link clock's own rise and rebase, which sp2-daemon's status_clock test compares with
/// the header: a typed copy fails here once the header changes.
#[test]
fn the_gyro_alarms_clock_takes_the_link_clocks_rise_and_rebase() {
    let engine = ControlEngine::new(symmetric_ik(), None, 800.0, 1);
    assert_eq!(
        [engine.machine.gyro.esp.rise, engine.machine.gyro.esp.rebase],
        [engine.clock.rise, engine.clock.rebase]
    );
}

#[test]
fn a_motion_dropped_with_the_cranks_at_speed_restarts_from_the_reads() {
    let ik = symmetric_ik();
    let q0 = ik.solve(&ZERO_POSE, None, None).unwrap();
    let mut eng = ControlEngine::new(ik, None, 800.0, 4096);
    let (mut t, mut seq, _) = bring_on(&mut eng, q0);
    // 400 deg/s on every crank, each read 12 ms old by the time of the tick: extrapolated, 4.8 deg past the read
    let (step, age) = ((400.0 * DT).to_radians(), 0.012);
    let mut q = q0;
    let mut drop_at = |eng: &mut ControlEngine, k: u32| {
        t += DT;
        seq += 1;
        q = q.map(|v| v + step);
        if k == 40 {
            eng.invalidate_motion(crate::engine::Abandon::LinkInterrupted);
        }
        let mut s = status(seq, crate::wire::BoardState::On, t, q);
        s.t_s = [t - age; AXES];
        let out = eng.step(TickInput {
            t,
            link_t: t,
            link_up: true,
            status: Some(s),
            emergency_stop: false,
        });
        (out, q)
    };
    for k in 0..40 {
        drop_at(&mut eng, k);
    }
    let (out, read) = drop_at(&mut eng, 40);
    assert_eq!(out.tripped, None);
    let sent = out.send_q.expect("the tick after the drop sends");
    assert!((sent[0] - read[0]).abs() < 0.1f64.to_radians());
}
