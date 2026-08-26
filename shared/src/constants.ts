export const TICK_MS = 80;
export const TICKS_PER_BEAT = 7;
export const BEAT_MS = TICK_MS * TICKS_PER_BEAT;
export const TICKS_PER_CYCLE = 10;
export const START_BOOST_BEATS = 1920;
export const SOFT_CAP_MULT = 100;
export const HARD_CAP_MULT = 150;
export const BOAT_SPAWN_FEE = 32 / 1024;
export const BOAT_RELOCATE_FEE = 8 / 1024;
export const WIN_LAND_FRAC = 0.98;
export const PEACE_MIN_FRAC = 0.1;
export const PEACE_MAX_ELECTORS = 5;
export const MAP_W = 1754;
export const MAP_H = 998;
export const WATER_ID = 0xffff;
export const UNOWNED_ID = 0;
export const DEFAULT_NATIONS = 48;
export const DEFAULT_ATTACK_PCT = 0.5;
export const MAX_ATTACK_PCT = 0.6;
export const PORT = 3847;
export const SPAWN_RADIUS = 5;
export const MIN_SPAWN_DISTANCE = 48;
export const STARTING_BALANCE_MULT = 1;
export const BOAT_SPEED_PPS = 8 / 0.56;
export const BOAT_ATTRITION_PER_BEAT = 0.035;
export const ZERO_BOAT_TROOPS = 60;
export const IDLE_BOAT_BEATS = 3;
export const SPAWN_PICK_MS = 10_000;
export const LOBBY_COUNTDOWN_MS = 15_000;
export const LOBBY_COUNTDOWN_SHORT_MS = 5_000;
export const RESULTS_MS = 15_000;
export const LEAVE_GRACE_MS = 20_000;
export const MAX_MSG_PER_SEC = 50;
export const MAX_WS_BYTES = 64 * 1024;
export const ATTACK_COOLDOWN_MS = 1000;
export const ATTACK_COOLDOWN_TICKS = Math.ceil(ATTACK_COOLDOWN_MS / TICK_MS);

/** Documented capture-depth speed (pixels of front per second) by land size. */
export const SPEED_TABLE: ReadonlyArray<readonly [number, number]> = [
  [0, 5.85],
  [10_000, 8.5],
  [30_000, 10.2],
  [60_000, 18.5],
  [90_000, 19.5],
  [160_000, 35],
  [300_000, 65],
];

export const PLAYER_PALETTE = [
  0xe74c3c, 0x3498db, 0x2ecc71, 0xf1c40f, 0x9b59b6, 0x1abc9c, 0xe67e22, 0xfd79a8,
  0x00cec9, 0x6c5ce7, 0x55efc4, 0xff7675, 0x74b9ff, 0xa29bfe, 0x00b894, 0xd63031,
  0x0984e3, 0x00a8ff, 0x44bd32, 0xfbc531, 0x8e44ad, 0x16a085, 0xd35400, 0xc44569,
  0x63cdda, 0x574b90, 0x78e08f, 0xf8c291, 0x786fa6, 0xcf6a87, 0x546de5, 0xe15f41,
  0x3dc1d3, 0x82589f, 0x26de81, 0xf7b731, 0xa55eea, 0x2bcbba, 0xfa8231, 0xfc5c65,
  0x4b7bec, 0x0fb9b1, 0x20bf6b, 0xfed330, 0x8854d0, 0x2d98da, 0xeb3b5a, 0x26a69a,
] as const;

export const EMOTES = ["⚔️", "☮️", "❤️", "☠️", "🤝", "🛡️", "😂", "👍", "❗", "🎯", "✌️", "❓"] as const;

export type Emote = (typeof EMOTES)[number];
