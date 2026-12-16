import test from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../src/rng.js';
import { MAX_SPEED, START_SPEED, distanceAtElapsed, speedAtDistance } from '../src/config.js';

test('mulberry32 produces the same stream for the same seed', () => {
  const a = mulberry32(0x1234abcd);
  const b = mulberry32(0x1234abcd);
  const c = mulberry32(0x1234abce);
  const left = Array.from({ length: 64 }, () => a());
  const right = Array.from({ length: 64 }, () => b());
  assert.deepEqual(left, right);
  assert.notDeepEqual(left, Array.from({ length: 64 }, () => c()));
  assert.ok(left.every((v) => v >= 0 && v < 1));
});

test('mulberry32 accepts a room seed of zero and stays deterministic', () => {
  const a = Array.from({ length: 4 }, mulberry32(0));
  const b = Array.from({ length: 4 }, mulberry32(0));
  assert.deepEqual(a, b);
  assert.ok(a.some((v) => v !== 0));
});

test('distanceAtElapsed is the shared-speed integral', () => {
  assert.equal(distanceAtElapsed(0), 0);
  assert.equal(distanceAtElapsed(-1), 0);

  let last = 0;
  for (const seconds of [0.1, 1, 5, 15, 30, 44, 60, 120]) {
    const distance = distanceAtElapsed(seconds);
    assert.ok(distance > last);
    last = distance;
    const dt = 0.0001;
    const numericSpeed = (distanceAtElapsed(seconds + dt) - distanceAtElapsed(seconds - dt)) / (2 * dt);
    assert.ok(Math.abs(numericSpeed - speedAtDistance(distance)) < 0.01);
  }
  assert.ok(Math.abs(speedAtDistance(distanceAtElapsed(200)) - MAX_SPEED) < 1e-9);
  assert.ok(Math.abs(distanceAtElapsed(61) - distanceAtElapsed(60) - MAX_SPEED) < 0.01);
  assert.ok(distanceAtElapsed(1) > START_SPEED);
});
