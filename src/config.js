// Shared tuning values for 古庙狂奔 / Temple Dash

export const LANE_WIDTH = 2.1;
export const ROAD_WIDTH = 6.9;

export const START_SPEED = 16;
export const MAX_SPEED = 26;

export const GRAVITY = 70;
export const JUMP_VELOCITY = 21;
export const SLIDE_TIME = 0.68;

export const MAGNET_TIME = 8;
export const SHIELD_TIME = 10;

// Invincible speed burst: four seconds of immunity while speed ramps up.
export const BOOST_TIME = 4;
export const BOOST_MAX_MULTIPLIER = 1.85;

// Extra power-ups and near-miss rewards.
export const DOUBLE_TIME = 10;
export const JUMP2_TIME = 10;
export const SLOWMO_TIME = 2.5;
export const SLOWMO_FACTOR = 0.62;
export const NEAR_MISS_WINDOW = 1.6;
export const NEAR_MISS_COINS = 2;
export const CRUMBLE_DELAY = 0.5;
export const CRUMBLE_LENGTH = 8;

// LAN coin-arena tuning. Every client owns its own endless run; a hit costs
// one life and freezes that player briefly before they rejoin at their own s.
export const ARENA_LIVES = 2;
export const ARENA_LIFE_OPTIONS = [2, 3, 5, 10];
export const ARENA_DOWN_TIME = 1.5;
export const ARENA_RESPAWN_INVULN = 1.5;

export function speedAtDistance(s) {
  return Math.min(MAX_SPEED, START_SPEED + Math.max(0, s) * 0.011);
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/** Speed multiplier during a speed burst, eased from 1x up to the cap. */
export function boostMultiplier(remaining = 0) {
  if (!(remaining > 0)) return 1;
  const progress = clamp(1 - remaining / BOOST_TIME, 0, 1);
  const eased = progress * progress * (3 - 2 * progress);
  return 1 + (BOOST_MAX_MULTIPLIER - 1) * eased;
}

export function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function angleDelta(from, to) {
  return normalizeAngle(to - from);
}
