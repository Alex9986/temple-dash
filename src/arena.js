// Pure helpers for the LAN coin arena's spectator rotation.
// Kept free of DOM / Three.js so the switching rules can be unit-tested.

/** Players an eliminated runner may watch: connected, alive in the round, not self. */
export function spectateCandidates(room, selfId) {
  const players = room?.players;
  if (!Array.isArray(players)) return [];
  return players.filter((p) => p.id !== selfId && p.connected && !p.eliminated);
}

/**
 * Next spectator target in room order. `step` may be +1 or -1; the list wraps.
 * Returns null when nobody is watchable, or the first candidate when the
 * current target has finished / disconnected.
 */
export function nextSpectateId(room, selfId, currentId, step = 1) {
  const candidates = spectateCandidates(room, selfId);
  if (candidates.length === 0) return null;
  const index = candidates.findIndex((p) => p.id === currentId);
  if (index < 0) return candidates[0].id;
  const direction = step < 0 ? -1 : 1;
  return candidates[(index + direction + candidates.length) % candidates.length].id;
}
