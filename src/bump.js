// Pure rules for player-to-player shoulder bumps in the LAN coin arena.
// A bump never deducts a life by itself: it shoves the runner into a different
// lane (and briefly slows them), so the ordinary obstacle collision code can
// then hit them. Every client evaluates only its own body against remote
// snapshots, so no server arbitration is needed and one contact can never be
// counted twice.

import { clamp } from './config.js';

export const BUMP_S_WINDOW = 1.7; // metres along the shared track
export const BUMP_LANE_WINDOW = 0.62; // lane units (~shoulder width)
export const BUMP_Y_WINDOW = 0.9; // jumping over a teammate clears the contact
export const BUMP_COOLDOWN_MS = 900; // per pair of players
export const BUMP_PUSH_TIME = 0.32; // seconds the shove holds the new lane
export const BUMP_SLOW_TIME = 0.35; // seconds of mild slowdown
export const BUMP_SLOW_FACTOR = 0.82;

/**
 * Decide whether the local runner is shoulder-bumped by a nearby teammate.
 * Returns null when there is no contact or the runner is out of reach.
 * The returned `dir` is the direction the LOCAL runner is pushed; the other
 * client computes the opposite direction from its own perspective.
 */
export function bumpDecision({
  selfId,
  otherId,
  selfS,
  otherS,
  selfLane,
  otherLane,
  selfY = 0,
  otherY = 0,
  immune = false,
  alive = true,
  now = 0,
  cooldownUntil = 0,
}) {
  if (!alive || immune) return null;
  if (now < cooldownUntil) return null;
  if (selfId && otherId && selfId === otherId) return null;
  if (Math.abs(selfS - otherS) > BUMP_S_WINDOW) return null;
  if (Math.abs(selfLane - otherLane) > BUMP_LANE_WINDOW) return null;
  if (Math.abs(selfY - otherY) > BUMP_Y_WINDOW) return null;

  const fromLane = clamp(Math.round(selfLane), -1, 1);
  const diff = selfLane - otherLane;
  // Same-lane contact uses a deterministic ID tie-break, so both clients push
  // away from each other instead of into the same lane.
  const requestedDir =
    Math.abs(diff) > 0.18 ? Math.sign(diff) : String(selfId) < String(otherId) ? -1 : 1;

  let toLane = clamp(fromLane + requestedDir, -1, 1);
  if (toLane === fromLane) {
    // Already on the outer lane: rebound back toward the centre.
    toLane = clamp(fromLane - requestedDir, -1, 1);
  }
  if (toLane === fromLane) return null;

  return {
    fromLane,
    toLane,
    dir: Math.sign(toLane - fromLane),
    pushT: BUMP_PUSH_TIME,
    slowT: BUMP_SLOW_TIME,
    cooldownUntil: now + BUMP_COOLDOWN_MS,
  };
}
