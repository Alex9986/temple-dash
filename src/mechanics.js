// Pure gameplay rules shared by the renderer, the arena client and unit tests.

import { LANE_WIDTH } from './config.js';

export const THEME_LENGTH = 500;
export const THEME_BLEND = 60;

export const THEMES = [
  {
    id: 'dusk',
    name: '黄昏神庙',
    fog: '#c8926a',
    bg: '#d09a6d',
    fogDensity: 0.0088,
    sun: '#ffb56e',
    sunIntensity: 2.6,
    hemiSky: '#ffd7b0',
    hemiGround: '#1c2b25',
    hemiIntensity: 1.05,
    rim: '#7b9cff',
    rimIntensity: 0.65,
    torch: '#ffa44e',
    floorTint: '#ffffff',
    groundTint: '#9ba795',
    leafTint: '#ffffff',
    sky: 'dusk',
    ridge: ['#6a4a68', '#473150', '#241c33'],
    firefly: '#ffd985',
  },
  {
    id: 'night',
    name: '夜色遗迹',
    fog: '#1d2a44',
    bg: '#162138',
    fogDensity: 0.0095,
    sun: '#a9c4ff',
    sunIntensity: 1.5,
    hemiSky: '#8fb1e8',
    hemiGround: '#101c2a',
    hemiIntensity: 0.85,
    rim: '#5ce0c8',
    rimIntensity: 0.9,
    torch: '#ffb35e',
    floorTint: '#93abc9',
    groundTint: '#4e6573',
    leafTint: '#86adc0',
    sky: 'night',
    ridge: ['#274063', '#1a2c48', '#101a2c'],
    firefly: '#9ff7e4',
  },
  {
    id: 'volcano',
    name: '熔岩神殿',
    fog: '#6b2c1d',
    bg: '#4e1d14',
    fogDensity: 0.0102,
    sun: '#ff7a3c',
    sunIntensity: 2.3,
    hemiSky: '#ffb98a',
    hemiGround: '#2a120d',
    hemiIntensity: 0.95,
    rim: '#ffd06a',
    rimIntensity: 0.8,
    torch: '#ff6a2c',
    floorTint: '#c7a595',
    groundTint: '#7d5645',
    leafTint: '#a87a55',
    sky: 'volcano',
    ridge: ['#6b2b28', '#451b1b', '#261011'],
    firefly: '#ff9e57',
  },
];

function smoothstep(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/** Zone index and seamless blend toward the next zone near each boundary. */
export function themeAtDistance(s) {
  const dist = Math.max(0, Number.isFinite(s) ? s : 0);
  const index = Math.floor(dist / THEME_LENGTH) % THEMES.length;
  const nextIndex = (index + 1) % THEMES.length;
  const into = dist % THEME_LENGTH;
  const blend = smoothstep((into - (THEME_LENGTH - THEME_BLEND)) / THEME_BLEND);
  return { index, nextIndex, blend, name: THEMES[index].name };
}

/** True when the runner cleared a hazard by a small margin. */
export function isNearMiss(e, { targetLane, y, slideT, hazardClock, hit }) {
  if (!e || e.kind !== 'obstacle' || e.collected || hit) return false;
  if (e.type === 'crumble') {
    if (y > 0.35) return false;
    return e.lanes.some((l) => Math.abs(Math.abs(l - targetLane) - 1) < 0.2);
  }
  if (e.type === 'block') {
    if (y > 0.35) return false;
    return e.lanes.some((l) => Math.abs(Math.abs(l - targetLane) - 1) < 0.2);
  }
  if (e.type === 'low' || e.type === 'spikes') {
    if (y < 0.12 || y >= 1.08) return false;
    return e.lanes.length === 3 || e.lanes.some((l) => Math.abs(l - targetLane) < 0.62);
  }
  if (e.type === 'high') {
    if (slideT <= 0) return false;
    return e.lanes.length === 3 || e.lanes.some((l) => Math.abs(l - targetLane) < 0.62);
  }
  if (e.type === 'swing' && e.swing) {
    const ang = e.swing.amp * Math.sin(e.swing.freq * hazardClock + e.swing.phase);
    const swingLane = (Math.sin(ang) * e.swing.L) / LANE_WIDTH;
    const d = Math.abs(swingLane - targetLane);
    return d >= 0.66 && d <= 1.35;
  }
  return false;
}

export const ARENA_EVENT_TEMPLATES = {
  hit: (name) => `${name} 撞上机关，损失 1 条命`,
  out: (name) => `${name} 两条命用尽，转入观战`,
  boost: (name) => `${name} 拾取疾风无敌，全速冲刺`,
  magnet: (name) => `${name} 吸走了附近的金币`,
  shield: (name) => `${name} 撑起了护盾`,
  double: (name) => `${name} 开启金币翻倍`,
  jump2: (name) => `${name} 获得二段跳`,
  slowmo: (name) => `${name} 触发了子弹时间`,
  nearMiss: (name) => `${name} 连续擦身躲避`,
  coinRain: (name) => `${name} 召唤金币雨，全员赛道撒币！`,
  rescue: (name) => `${name} 给落后同事送出了补给`,
  zone: (name, detail) => `${name} 进入了${detail || '新区域'}`,
};

export const ARENA_EVENT_KINDS = new Set(Object.keys(ARENA_EVENT_TEMPLATES));
export const LINK_KINDS = new Set(['coinRain', 'rescue']);

export function arenaEventText(kind, name, detail = '') {
  const template = ARENA_EVENT_TEMPLATES[kind];
  return typeof template === 'function' ? template(name, detail) : '';
}

export const LINK_COOLDOWNS = { coinRain: 12_000, rescue: 18_000 };
