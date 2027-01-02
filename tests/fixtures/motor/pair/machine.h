/* A toy machine: two drives on one bus, geared differently, turning endlessly. */
#define FW_N 2
#define FW_NB 1
#define FW_PER_BUS 2
#define FW_FAN 0
#define FW_ESP 0
#define FW_RATIO_OF(i) ((i) ? 4.0 : 6.0)
#define FW_MAX_TURNS 32000
