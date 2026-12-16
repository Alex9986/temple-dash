// Shared tuning values for 古庙狂奔 / Temple Dash

export const LANE_WIDTH = 2.1;
export const ROAD_WIDTH = 6.9;

export const START_SPEED = 15;
export const MAX_SPEED = 24;

export const GRAVITY = 70;
export const JUMP_VELOCITY = 21;
export const SLIDE_TIME = 0.72;

export const MAGNET_TIME = 8;
export const SHIELD_TIME = 10;

export function speedAtDistance(s) {
  return Math.min(MAX_SPEED, START_SPEED + Math.max(0, s) * 0.009);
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
