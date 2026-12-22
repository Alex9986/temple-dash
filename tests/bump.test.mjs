import test from 'node:test';
import assert from 'node:assert/strict';
import { bumpDecision, BUMP_COOLDOWN_MS, BUMP_SLOW_FACTOR } from '../src/bump.js';

const base = {
  selfId: 'a',
  otherId: 'b',
  selfS: 100,
  otherS: 100.4,
  selfLane: 0,
  otherLane: 0,
  selfY: 0,
  otherY: 0,
  now: 5000,
  cooldownUntil: 0,
};

test('same-lane contact pushes both runners to opposite lanes deterministically', () => {
  const a = bumpDecision(base);
  const b = bumpDecision({ ...base, selfId: 'b', otherId: 'a' });
  assert.ok(a && b, 'both runners register contact');
  assert.notEqual(a.toLane, b.toLane, 'the two runners are separated, not stacked');
  assert.equal(a.toLane, -1);
  assert.equal(b.toLane, 1);
  assert.equal(a.dir, -1);
  assert.equal(b.dir, 1);
  assert.ok(a.slowT > 0 && a.pushT > 0);
  assert.equal(a.cooldownUntil, base.now + BUMP_COOLDOWN_MS);
});

test('contact requires close distance, overlapping height and matching lane', () => {
  assert.equal(bumpDecision({ ...base, otherS: 104 }), null, 'too far along track');
  assert.equal(bumpDecision({ ...base, otherLane: 1 }), null, 'adjacent lane');
  assert.equal(bumpDecision({ ...base, selfY: 1.4 }), null, 'jumped over teammate');
  assert.equal(bumpDecision({ ...base, otherY: 1.4 }), null, 'teammate jumped over');
});

test('cooldown and immunity states prevent repeated or unfair shoves', () => {
  assert.equal(bumpDecision({ ...base, cooldownUntil: 6000 }), null, 'pair cooldown');
  assert.equal(bumpDecision({ ...base, immune: true }), null, 'invulnerable / shield / boost');
  assert.equal(bumpDecision({ ...base, alive: false }), null, 'stunned or eliminated');
  assert.equal(bumpDecision({ ...base, selfId: 'a', otherId: 'a' }), null, 'self');
});

test('an outer-lane runner rebounds inward instead of off the track', () => {
  const left = bumpDecision({ ...base, selfId: 'a', otherId: 'b', selfLane: -1, otherLane: -1 });
  const right = bumpDecision({ ...base, selfId: 'b', otherId: 'a', selfLane: -1, otherLane: -1 });
  assert.equal(left.toLane, 0);
  assert.equal(right.toLane, 0);
  assert.equal(left.dir, 1);
});

test('a shove changes the committed lane so ordinary obstacle checks can hit', () => {
  const decision = bumpDecision({ ...base, selfLane: 0, otherLane: 0 });
  assert.notEqual(decision.toLane, 0, 'targetLane becomes a different lane');
  assert.ok(BUMP_SLOW_FACTOR < 1, 'the shove also applies a mild slowdown');
});
