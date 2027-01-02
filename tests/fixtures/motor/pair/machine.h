/* A toy machine: two drives on one bus, geared differently, turning endlessly, fed through a switch of the host's. Every figure is
 * made up: enough for the core to build and run in simulation. */
#define FW_N 2
#define FW_NB 1
#define FW_PER_BUS 2
#define FW_FAN 0
#define FW_LIGHT 0
#define FW_ESP 0
#define FW_DIAG_TEXT_N 2816 /* LOG!'s text */
#define FW_MPWR_DWELL_S 3.0
#define FW_RATIO_OF(i) ((i) ? 4.0 : 6.0)
#define FW_MAX_TURNS 32000
#define FW_RPM_MAX 1000.0
#define FW_F5_RPM 1200
#define FW_F5_LEAD_MS 20 /* a moving axis runs at the path's speed (fw_cfg.h): stop-and-go frames were loud, and a speed ripple of 106 % */
#define FW_ENDLESS 1
#define FW_ADOPT_ORIGIN 1
#define FW_ACCEL_OF(i) 2000.0
#define FW_ACCEL_LIM_OF(i) 2001.0
#define FW_ACCEL_SEED 1
#define FW_F5_TURNS 511.0
#define FW_Q_LO_OF(i, c) ((c) - FW_F5_TURNS * FW_TWO_PI / FW_RATIO_OF(i))
#define FW_Q_HI_OF(i, c) ((c) + FW_F5_TURNS * FW_TWO_PI / FW_RATIO_OF(i))
#define FW_FOLLOW_MOVE_OF(i) (4.0 / FW_RATIO_OF(i))
#define FW_FOLLOW_SPAN_OF(i) (8.0 / FW_RATIO_OF(i))
#define FW_PROVE_DEG_OF(i) (16.0 / FW_RATIO_OF(i))
#define FW_PROVE_LAG_OF(i) (4.8 / FW_RATIO_OF(i))
#define FW_PROVE_T 1.5
#define FW_PROVE_WAY_OF(i, home, lo, hi) ((void)(home), (void)(lo), (void)(hi), 1.0)
#define FW_JUMP_TOL_OF(i) (0.14 / FW_RATIO_OF(i))
#define FW_JUMP_MARGIN 2.0
#define FW_STALL_ERR 12000
#define FW_STALL_ON 1
#define FW_STALL_TIME 10
#define FW_SILENCE_MS 300
#define FW_WORKMODE 4
#define FW_WORKMODE_OF(i) ((i) ? 5 : FW_WORKMODE) /* (a mode of its own for one axis) */
#define FW_PID_WRITE 1 /* (the emulated drive's factory Kd, Kv with another Ki: only the Kp/Ki half differs) */
#define FW_KP 220
#define FW_KI 30
#define FW_KD 270
#define FW_KV 320
#define FW_CURRENT_MA_CAP 1600
#define FW_CURRENT_MA_DEFAULT 1000
#define FW_AUTO35_OFF 1
#define FW_SUBDIV 16
#define FW_HOLD_CUR 4
#define FW_CANBITS_CONST 0
