import test from 'node:test';
import assert from 'node:assert/strict';
import { spectateCandidates, nextSpectateId } from '../src/arena.js';
import { BOOST_TIME, boostMultiplier } from '../src/config.js';

const player = (id, extra = {}) => ({
  id,
  connected: true,
  eliminated: false,
  name: id,
  ...extra,
});

test('spectator rotation skips self, eliminated and disconnected players', () => {
  const room = {
    players: [
      player('me'),
      player('out', { eliminated: true }),
      player('offline', { connected: false }),
      player('a'),
      player('b'),
      player('c'),
    ],
  };
  assert.deepEqual(spectateCandidates(room, 'me').map((p) => p.id), ['a', 'b', 'c']);
  assert.equal(nextSpectateId(room, 'me', null, 1), 'a');
  assert.equal(nextSpectateId(room, 'me', 'a', 1), 'b');
  assert.equal(nextSpectateId(room, 'me', 'b', 1), 'c');
  assert.equal(nextSpectateId(room, 'me', 'c', 1), 'a', 'forward rotation wraps');
  assert.equal(nextSpectateId(room, 'me', 'a', -1), 'c', 'backward rotation wraps');
  assert.equal(nextSpectateId(room, 'me', 'out', 1), 'a', 'a finished target falls back to the first candidate');
});

test('spectator rotation follows the room order when a target drops out', () => {
  const room = { players: [player('me'), player('a'), player('b'), player('c')] };
  assert.equal(nextSpectateId(room, 'me', 'b', 1), 'c');
  room.players[2].eliminated = true;
  assert.equal(nextSpectateId(room, 'me', 'b', 1), 'a', 'a finished target falls back to the first remaining player');
  room.players[1].eliminated = true;
  assert.equal(nextSpectateId(room, 'me', 'b', 1), 'c', 'only c remains watchable');
});

test('no spectator target remains when everyone else is out', () => {
  const room = { players: [player('me'), player('a', { eliminated: true }), player('b', { connected: false })] };
  assert.equal(spectateCandidates(room, 'me').length, 0);
  assert.equal(nextSpectateId(room, 'me', 'a', 1), null);
});

test('speed burst ramps up over four seconds and ends at normal speed', () => {
  assert.equal(boostMultiplier(0), 1);
  assert.equal(boostMultiplier(-1), 1);
  assert.equal(boostMultiplier(BOOST_TIME), 1);
  const half = boostMultiplier(BOOST_TIME / 2);
  const almost = boostMultiplier(0.2);
  assert.ok(half > 1 && half < 1.85);
  assert.ok(almost > half, 'speed keeps increasing until the burst expires');
  assert.ok(almost <= 1.85 + 1e-9);
});
