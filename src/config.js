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

// LAN co-op ("并肩跑") tuning. The server owns the round clock; every client
// derives the same shared distance, coins and knockdown penalty from it.
export const COOP_DOWN_TIME = 2;
export const COOP_RESPAWN_INVULN = 1.5;
export const COOP_DOWN_PENALTY = 25;

export function speedAtDistance(s) {
  return Math.min(MAX_SPEED, START_SPEED + Math.max(0, s) * 0.011);
}

/**
 * Closed-form integral of ds/dt = speedAtDistance(s).
 * Used by co-op rounds so every PC is at the same metre at the same instant.
 */
export function distanceAtElapsed(seconds) {
  const t = Math.max(0, seconds);
  const accel = 0.011;
  const tToMax = Math.log(MAX_SPEED / START_SPEED) / accel;
  const sAtMax = (MAX_SPEED - START_SPEED) / accel;
  if (t < tToMax) return (START_SPEED / accel) * (Math.exp(accel * t) - 1);
  return sAtMax + MAX_SPEED * (t - tToMax);
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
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
