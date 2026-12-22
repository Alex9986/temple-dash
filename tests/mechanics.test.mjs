import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THEMES,
  THEME_LENGTH,
  THEME_BLEND,
  themeAtDistance,
  isNearMiss,
  arenaEventText,
  ARENA_EVENT_KINDS,
  LINK_KINDS,
} from '../src/mechanics.js';

test('theme zones cycle by distance and blend smoothly near boundaries', () => {
  assert.equal(themeAtDistance(0).index, 0);
  assert.equal(themeAtDistance(0).name, THEMES[0].name);
  assert.equal(themeAtDistance(0).blend, 0);
  assert.equal(themeAtDistance(THEME_LENGTH - THEME_BLEND).blend, 0);
  const mid = themeAtDistance(THEME_LENGTH - THEME_BLEND / 2);
  assert.equal(mid.index, 0);
  assert.equal(mid.nextIndex, 1);
  assert.ok(Math.abs(mid.blend - 0.5) < 1e-9);
  assert.equal(themeAtDistance(THEME_LENGTH).index, 1);
  assert.equal(themeAtDistance(THEME_LENGTH).blend, 0);
  assert.equal(themeAtDistance(THEME_LENGTH * THEMES.length).index, 0, 'zones cycle');
  assert.equal(themeAtDistance(-100).index, 0, 'negative distance is clamped');
});

test('near-miss detects close dodges but not clear hits or wide passes', () => {
  const jumpOver = { kind: 'obstacle', type: 'low', lanes: [0], collected: false };
  assert.equal(isNearMiss(jumpOver, { targetLane: 0, y: 0.5, slideT: 0, hazardClock: 0, hit: false }), true);
  assert.equal(isNearMiss(jumpOver, { targetLane: 0, y: 0, slideT: 0, hazardClock: 0, hit: true }), false);
  assert.equal(isNearMiss(jumpOver, { targetLane: 0, y: 1.5, slideT: 0, hazardClock: 0, hit: false }), false);

  const beam = { kind: 'obstacle', type: 'high', lanes: [-1, 0, 1], collected: false };
  assert.equal(isNearMiss(beam, { targetLane: 0, y: 0, slideT: 0.3, hazardClock: 0, hit: false }), true);
  assert.equal(isNearMiss(beam, { targetLane: 0, y: 0, slideT: 0, hazardClock: 0, hit: false }), false);

  const pillar = { kind: 'obstacle', type: 'block', lanes: [0], collected: false };
  assert.equal(isNearMiss(pillar, { targetLane: 1, y: 0, slideT: 0, hazardClock: 0, hit: false }), true);
  assert.equal(isNearMiss(pillar, { targetLane: -1, y: 0, slideT: 0, hazardClock: 0, hit: false }), true);

  const mace = {
    kind: 'obstacle',
    type: 'swing',
    lanes: [-1, 0, 1],
    collected: false,
    swing: { amp: 0.9, freq: 1.2, phase: 0, L: 3.15 },
  };
  assert.equal(isNearMiss(mace, { targetLane: 1, y: 0, slideT: 0, hazardClock: 0, hit: false }), true);
  assert.equal(isNearMiss(mace, { targetLane: 0, y: 0, slideT: 0, hazardClock: 0, hit: false }), false, 'ball is in lane 0 at t=0');
});

test('arena event text is server-authored for every allowed kind', () => {
  for (const kind of ARENA_EVENT_KINDS) {
    assert.match(arenaEventText(kind, '阿古', '夜色遗迹'), /阿古/);
  }
  assert.equal(arenaEventText('unknown', '阿古'), '');
  assert.ok(LINK_KINDS.has('coinRain') && LINK_KINDS.has('rescue'));
});
