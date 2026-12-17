import test from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../src/rng.js';
import { MAX_SPEED, START_SPEED, speedAtDistance } from '../src/config.js';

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

test('each runner still gets the normal distance-based speed curve', () => {
  assert.equal(speedAtDistance(0), START_SPEED);
  assert.ok(speedAtDistance(100) > START_SPEED);
  assert.equal(speedAtDistance(100_000), MAX_SPEED);
});
