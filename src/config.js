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

// LAN coin-arena tuning. Every client owns its own endless run; a hit costs
// one life and freezes that player briefly before they rejoin at their own s.
export const ARENA_LIVES = 2;
export const ARENA_DOWN_TIME = 1.5;
export const ARENA_RESPAWN_INVULN = 1.5;

export function speedAtDistance(s) {
  return Math.min(MAX_SPEED, START_SPEED + Math.max(0, s) * 0.011);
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
