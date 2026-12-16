import * as THREE from 'three';
import './style.css';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { World } from './world.js';
import { Runner } from './player.js';
import { AudioEngine } from './audio.js';
import { makeSkyTexture } from './textures.js';
import {
  LANE_WIDTH,
  ROAD_WIDTH,
  START_SPEED,
  GRAVITY,
  JUMP_VELOCITY,
  SLIDE_TIME,
  MAGNET_TIME,
  SHIELD_TIME,
  speedAtDistance,
  MAX_SPEED,
  clamp,
  damp,
  angleDelta,
} from './config.js';

const $ = (id) => document.getElementById(id);

/** Render scale: high-DPI screens start at 1.25x so bloom + MSAA stay smooth. */
function canvasPixelRatio() {
  const dpr = window.devicePixelRatio || 1;
  // High-DPI desktop gets 1.0x (MSAA + bloom look better than raw pixels);
  // phones keep 1.25x because their CSS viewport is small.
  if (dpr >= 1.75) return window.innerWidth < 720 ? 1.25 : 1.0;
  return Math.min(dpr, 1.5);
}

// ------------------------------------------------------------------ renderer

const canvas = $('game');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(canvasPixelRatio());
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#d09a6d');
scene.fog = new THREE.FogExp2('#c8926a', 0.0088);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 900);

// ---------------------------------------------------------------------- sky

const skyTex = makeSkyTexture();
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(420, 32, 16),
  new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false, fog: false }),
);
sky.frustumCulled = false;
sky.renderOrder = -10;
scene.add(sky);

// sun glow at "infinity"
const sunDir = new THREE.Vector3(0.36, 0.14, -0.92).normalize();
const sunMat = new THREE.SpriteMaterial({
  map: null,
  color: 0xffd08a,
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false,
  fog: false,
  opacity: 0.85,
});
const sunSprite = new THREE.Sprite(sunMat);
sunSprite.scale.setScalar(110);
scene.add(sunSprite);

// layered mountain ridges that ride with the camera (soft silhouettes, not cones)
function makeRidge(radius, maxHeight, hexColor, seed) {
  const segments = 180;
  let s = seed >>> 0;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const ph = [rnd(), rnd(), rnd(), rnd(), rnd()].map((n) => n * Math.PI * 2);
  const shape = (a) => {
    let h = 0.42;
    h += 0.22 * Math.sin(a * 3 + ph[0]);
    h += 0.15 * Math.sin(a * 7 + ph[1]);
    h += 0.09 * Math.sin(a * 13 + ph[2]);
    h += 0.07 * Math.pow(Math.abs(Math.sin(a * 5.5 + ph[3])), 3);
    h += 0.05 * Math.sin(a * 29 + ph[4]);
    return Math.max(0.16, h);
  };

  const count = (segments + 1) * 2;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color(hexColor);
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    const h = shape(a) * maxHeight;
    const bottom = i * 6;
    positions[bottom] = x;
    positions[bottom + 1] = -22;
    positions[bottom + 2] = z;
    positions[bottom + 3] = x;
    positions[bottom + 4] = h;
    positions[bottom + 5] = z;
    colors[bottom] = c.r * 0.4;
    colors[bottom + 1] = c.g * 0.4;
    colors[bottom + 2] = c.b * 0.48;
    colors[bottom + 3] = c.r;
    colors[bottom + 4] = c.g;
    colors[bottom + 5] = c.b;
  }
  const indices = [];
  for (let i = 0; i < segments; i++) {
    const b = i * 2;
    indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    fog: false,
    side: THREE.DoubleSide,
  });
  return new THREE.Mesh(geo, mat);
}

const backdrop = new THREE.Group();
scene.add(backdrop);
backdrop.add(makeRidge(370, 76, '#6a4a68', 11));
backdrop.add(makeRidge(305, 56, '#473150', 23));
backdrop.add(makeRidge(245, 38, '#241c33', 37));

// ------------------------------------------------------------------- lights

scene.add(new THREE.HemisphereLight(0xffd7b0, 0x1c2b25, 1.05));

const sunLight = new THREE.DirectionalLight(0xffb56e, 2.6);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024);
sunLight.shadow.camera.left = -24;
sunLight.shadow.camera.right = 24;
sunLight.shadow.camera.top = 24;
sunLight.shadow.camera.bottom = -24;
sunLight.shadow.camera.near = 1;
sunLight.shadow.camera.far = 90;
sunLight.shadow.bias = -0.0007;
sunLight.shadow.normalBias = 0.05;
scene.add(sunLight, sunLight.target);

const rimLight = new THREE.DirectionalLight(0x7b9cff, 0.65);
rimLight.position.set(-10, 12, 8);
scene.add(rimLight);

const torchLight = new THREE.PointLight(0xffa44e, 26, 22, 2);
scene.add(torchLight);

// ------------------------------------------------------------ post-processing

const composer = new EffectComposer(
  renderer,
  new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }),
);
composer.addPass(new RenderPass(scene, camera));

const bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.33, 0.46, 0.92);
composer.addPass(bloomPass);

const gradePass = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 } },
  vertexShader: [
    'varying vec2 vUv;',
    'void main() {',
    '  vUv = uv;',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '}',
  ].join('\n'),
  fragmentShader: [
    'uniform sampler2D tDiffuse;',
    'uniform float uTime;',
    'varying vec2 vUv;',
    'float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
    'void main() {',
    '  vec4 tex = texture2D(tDiffuse, vUv);',
    '  vec3 c = tex.rgb;',
    '  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));',
    '  c *= mix(vec3(0.93, 0.985, 1.07), vec3(1.05, 1.0, 0.93), smoothstep(0.05, 0.8, lum));',
    '  c = mix(vec3(lum), c, 1.08);',
    '  vec2 q = vUv - 0.5;',
    '  float vig = 1.0 - smoothstep(0.44, 0.92, length(q * vec2(1.05, 1.15)));',
    '  c *= mix(0.8, 1.0, vig);',
    '  float grain = hash21(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 23.0) - 0.5;',
    '  c += grain * 0.014;',
    '  gl_FragColor = vec4(c, tex.a);',
    '}',
  ].join('\n'),
});
composer.addPass(gradePass);
composer.addPass(new OutputPass());
composer.setSize(window.innerWidth, window.innerHeight);

// -------------------------------------------------------------------- objects

const world = new World(scene);
sunMat.map = world.tex.glow;
sunMat.needsUpdate = true;
const runner = new Runner(scene);
const audio = new AudioEngine();

// fireflies drifting near the camera
const fireflyCount = 64;
const fireflyPositions = new Float32Array(fireflyCount * 3);
const fireflyBase = new Float32Array(fireflyCount * 3);
const fireflyPhase = new Float32Array(fireflyCount);
for (let i = 0; i < fireflyCount; i++) {
  fireflyBase[i * 3] = (Math.random() - 0.5) * 44;
  fireflyBase[i * 3 + 1] = 0.6 + Math.random() * 6;
  fireflyBase[i * 3 + 2] = (Math.random() - 0.5) * 44;
  fireflyPhase[i] = Math.random() * 20;
  fireflyPositions[i * 3] = fireflyBase[i * 3];
  fireflyPositions[i * 3 + 1] = fireflyBase[i * 3 + 1];
  fireflyPositions[i * 3 + 2] = fireflyBase[i * 3 + 2];
}
const fireflyGeo = new THREE.BufferGeometry();
fireflyGeo.setAttribute('position', new THREE.BufferAttribute(fireflyPositions, 3));
const fireflies = new THREE.Points(
  fireflyGeo,
  new THREE.PointsMaterial({
    size: 0.34,
    map: world.tex.glow,
    color: 0xffd985,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  }),
);
fireflies.frustumCulled = false;
scene.add(fireflies);

// ---------------------------------------------------------------------- state

const BEST_KEY = 'temple-dash-best';
let best = 0;
try {
  best = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0;
} catch {
  best = 0;
}

const G = {
  s: 0,
  secIndex: 0,
  targetLane: 0,
  laneValue: 0,
  y: 0,
  vy: 0,
  grounded: true,
  slideT: 0,
  slideQueued: false,
  speed: START_SPEED,
  coins: 0,
  magnetT: 0,
  shieldT: 0,
  invuln: 0,
  nextEntity: 0,
  streak: 0,
  streakT: 0,
  deathT: 0,
  deathReason: '',
  lastScore: 0,
  lastDistance: 0,
  lastCoins: 0,
  isNewBest: false,
};

let mode = 'title';
let time = 0;
let camHeading = 0;
let runnerHeading = 0;
let shakeT = 0;
let shakeAmp = 0;
let hintTimer = 0;
let toastTimer = 0;
let qualityLevel = 0;
let perfTime = 0;
let perfFrames = 0;
const renderPos = new THREE.Vector3();
const camLook = new THREE.Vector3();
const desiredCam = new THREE.Vector3();
const torchPos = new THREE.Vector3();
const v1 = new THREE.Vector3();
const sunOffset = new THREE.Vector3();

// DOM refs
const hud = $('hud');
const titleScreen = $('titleScreen');
const pauseScreen = $('pauseScreen');
const overScreen = $('overScreen');
const scoreEl = $('score');
const distanceEl = $('distance');
const coinCountEl = $('coinCount');
const bestTopEl = $('bestTop');
const titleBestEl = $('titleBest');
const magnetChip = $('magnetChip');
const shieldChip = $('shieldChip');
const magnetTimeEl = $('magnetTime');
const shieldTimeEl = $('shieldTime');
const toastEl = $('toast');
const hintEl = $('hint');
const muteBtn = $('muteBtn');
const newBestEl = $('newBest');

const REASONS = {
  low: '被横木绊倒了',
  spikes: '踩中了地刺陷阱',
  high: '撞上了垂下的石梁',
  block: '撞上了断柱石像',
  swing: '被摆锤砸中了',
  unknown: '旅程在此中断',
};

function fmt(n) {
  return Math.floor(n).toLocaleString('en-US');
}

/** Wider field of view in portrait so the whole track stays readable. */
function baseFov() {
  const a = camera.aspect;
  if (a >= 1.15) return 60;
  return Math.min(84, 60 + (1.15 - a) * 30);
}

function readScore() {
  return Math.floor(G.s) + G.coins * 10;
}

function saveBest(value) {
  try {
    localStorage.setItem(BEST_KEY, String(value));
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------------ UI helpers

function showToast(text, duration = 1.5) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), duration * 1000);
}

function shake(amount) {
  shakeAmp = Math.max(shakeAmp, amount);
  shakeT = Math.max(shakeT, 0.25);
}

function updateBestLabels() {
  bestTopEl.textContent = fmt(best);
  titleBestEl.textContent = fmt(best);
}

function showTitle() {
  mode = 'title';
  titleScreen.classList.remove('hidden');
  overScreen.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  hud.classList.add('hidden');
}

function updateMuteUi() {
  muteBtn.classList.toggle('muted', audio.muted);
  muteBtn.setAttribute('aria-label', audio.muted ? '开启声音' : '关闭声音');
}

// ------------------------------------------------------------------ run setup

function resetRunState() {
  world.reset();
  G.s = 0;
  G.secIndex = 0;
  G.targetLane = 0;
  G.laneValue = 0;
  G.y = 0;
  G.vy = 0;
  G.grounded = true;
  G.slideT = 0;
  G.slideQueued = false;
  G.speed = START_SPEED;
  G.coins = 0;
  G.magnetT = 0;
  G.shieldT = 0;
  G.invuln = 0;
  G.nextEntity = 0;
  G.streak = 0;
  G.streakT = 0;
  G.deathT = 0;
  G.deathReason = '';
  G.lastScore = 0;
  G.lastDistance = 0;
  G.lastCoins = 0;
  G.isNewBest = false;

  world.ensureAhead(0, 200);
  renderPos.set(0, 0, 0);
  camHeading = 0;
  runnerHeading = 0;

  runner.root.position.set(0, 0, 0);
  runner.root.rotation.y = 0;
  runner.setShield(false);

  world.pointAt(7, v1);
  camLook.set(v1.x, v1.y + 1.35, v1.z);
  camera.position.set(-Math.sin(camHeading) * 8.8, 4.15, Math.cos(camHeading) * 8.8);
  camera.fov = baseFov();
  camera.lookAt(camLook);
  camera.updateProjectionMatrix();

  shakeT = 0;
  shakeAmp = 0;
  magnetChip.classList.add('hidden');
  shieldChip.classList.add('hidden');
  toastEl.classList.remove('show');
  hintEl.classList.remove('fade');
  updateBestLabels();
  updateHud();
}

function startRun() {
  audio.ensure();
  resetRunState();
  mode = 'playing';
  titleScreen.classList.add('hidden');
  overScreen.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  hud.classList.remove('hidden');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => hintEl.classList.add('fade'), 7000);
  audio.start();
}

function home() {
  resetRunState();
  showTitle();
}

function endRunToOver() {
  mode = 'gameover';
  hud.classList.add('hidden');
  $('overReason').textContent = REASONS[G.deathReason] || REASONS.unknown;
  $('finalScore').textContent = fmt(G.lastScore);
  $('finalDistance').textContent = fmt(G.lastDistance);
  $('finalCoins').textContent = fmt(G.lastCoins);
  $('finalBest').textContent = fmt(best);
  newBestEl.classList.toggle('hidden', !G.isNewBest);
  overScreen.classList.remove('hidden');
  updateBestLabels();
  audio.gameover();
  if (G.isNewBest) {
    setTimeout(() => {
      if (mode === 'gameover') audio.record();
    }, 550);
  }
}

// -------------------------------------------------------------------- gameplay

/** Inside a corner pad lane changes are disabled and lanes follow smooth arcs. */
function inCornerZone(s) {
  const sec = world.sections[G.secIndex];
  if (!sec) return false;
  const H = ROAD_WIDTH / 2;
  return (
    (sec.turn !== 0 && s > sec.endS - H) ||
    (sec.prevTurn !== 0 && s < sec.startS + H)
  );
}

const headingA = new THREE.Vector3();
const headingB = new THREE.Vector3();
const pathPos = new THREE.Vector3();

/** Heading of the lane curve at progress s (includes the bend arcs). */
function pathHeadingAt(s, lane) {
  world.lanePointAt(s, lane, headingA);
  world.lanePointAt(s + 0.25, lane, headingB);
  const dx = headingB.x - headingA.x;
  const dz = headingB.z - headingA.z;
  if (dx * dx + dz * dz < 1e-8) {
    return world.sections[G.secIndex]?.heading || 0;
  }
  return Math.atan2(dx, -dz);
}

function doSwipe(dir) {
  if (mode !== 'playing') return;
  const sec = world.sections[G.secIndex];

  if (dir === 'left' || dir === 'right') {
    // Inside the corner pad a lane keeps following its own arc; lane changes
    // resume once the bend is behind us.
    if (inCornerZone(G.s)) return;
    const next = clamp(G.targetLane + (dir === 'right' ? 1 : -1), -1, 1);
    if (next !== G.targetLane) {
      G.targetLane = next;
      audio.lane();
    }
    return;
  }

  if (dir === 'up') {
    if (!G.grounded) return;
    G.vy = JUMP_VELOCITY;
    G.grounded = false;
    G.slideT = 0;
    G.slideQueued = false;
    audio.jump();
  } else if (dir === 'down') {
    if (G.grounded) {
      if (G.slideT <= 0) audio.slide();
      G.slideT = SLIDE_TIME;
    } else {
      G.slideQueued = true;
      G.vy = Math.min(G.vy, -34);
    }
  }
}

function collectCoin(e) {
  e.collected = true;
  e.mesh.visible = false;
  G.coins++;
  G.streak++;
  G.streakT = 1.1;
  audio.coin(G.streak);
}

function collectPowerup(e) {
  e.collected = true;
  e.mesh.visible = false;
  if (e.power === 'magnet') {
    G.magnetT = MAGNET_TIME;
    showToast('磁铁 · 自动吸取金币');
  } else {
    G.shieldT = SHIELD_TIME;
    showToast('护盾 · 可抵挡一次撞击');
  }
  audio.powerup();
}

function lanesHit(lanes) {
  for (const l of lanes) {
    // Use the lane the player has committed to (targetLane), not the visual
    // interpolation: once you swipe, the choice is locked in immediately.
    if (Math.abs(l - G.targetLane) < 0.56) return true;
  }
  return false;
}

function die(reason) {
  if (mode !== 'playing') return;
  G.deathReason = reason;
  mode = 'dying';
  G.deathT = 0;
  G.lastScore = readScore();
  G.lastDistance = Math.floor(G.s);
  G.lastCoins = G.coins;
  G.isNewBest = G.lastScore > best;
  if (G.isNewBest) {
    best = G.lastScore;
    saveBest(best);
  }
  audio.hit();
  shake(0.55);
}

function handleEntities() {
  const ents = world.entities;
  while (G.nextEntity < ents.length && ents[G.nextEntity].s <= G.s) {
    const e = ents[G.nextEntity++];
    if (e.collected) continue;

    if (e.kind === 'coin') {
      if (G.magnetT > 0 || Math.abs(G.targetLane - e.lane) < 0.62) collectCoin(e);
      continue;
    }
    if (e.kind === 'powerup') {
      if (Math.abs(G.targetLane - e.lane) < 0.72) collectPowerup(e);
      continue;
    }

    // obstacle
    let hit = false;
    if (e.type === 'swing') {
      // its lane is the horizontal position of the ball at this instant
      const ang = e.swing.amp * Math.sin(e.swing.freq * time + e.swing.phase);
      const swingLane = (Math.sin(ang) * e.swing.L) / LANE_WIDTH;
      hit = Math.abs(swingLane - G.targetLane) < 0.66;
    } else if (lanesHit(e.lanes)) {
      if (e.type === 'low' || e.type === 'spikes') hit = G.y < 1.08;
      else if (e.type === 'high') hit = G.slideT <= 0;
      else hit = true;
    }

    if (!hit) continue;

    if (G.invuln > 0) {
      e.collected = true;
      e.mesh.visible = false;
      continue;
    }
    if (G.shieldT > 0) {
      G.shieldT = 0;
      G.invuln = 1.2;
      e.collected = true;
      e.mesh.visible = false;
      audio.shieldBreak();
      shake(0.35);
      showToast('护盾抵挡了撞击！');
      runner.setShield(false);
      continue;
    }
    die(e.type);
    return;
  }
}

function updateHud() {
  scoreEl.textContent = fmt(readScore());
  distanceEl.textContent = fmt(G.s);
  coinCountEl.textContent = G.coins;

  magnetChip.classList.toggle('hidden', G.magnetT <= 0);
  if (G.magnetT > 0) magnetTimeEl.textContent = G.magnetT.toFixed(1) + 's';
  shieldChip.classList.toggle('hidden', G.shieldT <= 0);
  if (G.shieldT > 0) shieldTimeEl.textContent = G.shieldT.toFixed(1) + 's';
}

function updatePlaying(dt) {
  world.ensureAhead(G.s, 190);
  G.speed = speedAtDistance(G.s);
  G.s += G.speed * dt;

  // move to the next section — corners steer the runner automatically
  let guard = 0;
  while (guard++ < 4) {
    const sec = world.sections[G.secIndex];
    if (!sec || G.s < sec.endS) break;
    G.secIndex++;
  }
  const sec = world.sections[G.secIndex];
  if (!sec) return;

  // lane movement
  G.laneValue = damp(G.laneValue, G.targetLane, 18, dt);
  if (Math.abs(G.laneValue - G.targetLane) < 0.003) G.laneValue = G.targetLane;

  // jump / fall
  if (!G.grounded) {
    G.vy -= GRAVITY * dt;
    G.y += G.vy * dt;
    if (G.y <= 0) {
      G.y = 0;
      G.vy = 0;
      G.grounded = true;
      if (G.slideQueued) {
        G.slideQueued = false;
        G.slideT = SLIDE_TIME;
      }
    }
  }

  // timers
  G.slideT = Math.max(0, G.slideT - dt);
  G.magnetT = Math.max(0, G.magnetT - dt);
  G.shieldT = Math.max(0, G.shieldT - dt);
  G.invuln = Math.max(0, G.invuln - dt);
  if (G.streakT > 0) {
    G.streakT -= dt;
    if (G.streakT <= 0) G.streak = 0;
  }

  handleEntities();
  if (mode !== 'playing') return;

  // recycle old scenery and consumed entity records
  const removed = world.cleanup(G.s);
  if (removed) G.secIndex -= removed;
  if (G.nextEntity > 500) {
    world.entities.splice(0, G.nextEntity);
    G.nextEntity = 0;
  }

  // lane-aware path: around corners each lane follows its own arc, so a runner
  // keeps the left/centre/right position they had before the bend
  world.lanePointAt(G.s, G.laneValue, pathPos);
  renderPos.x = damp(renderPos.x, pathPos.x, 30, dt);
  renderPos.z = damp(renderPos.z, pathPos.z, 30, dt);

  runner.root.position.set(renderPos.x, G.y, renderPos.z);
  runnerHeading +=
    angleDelta(runnerHeading, pathHeadingAt(G.s, G.laneValue)) *
    (1 - Math.exp(-dt * 14));
  runner.root.rotation.y = -runnerHeading;
  runner.update(dt, {
    speed: G.speed,
    grounded: G.grounded,
    sliding: G.slideT > 0 && G.grounded,
    lean: G.targetLane - G.laneValue,
    moving: true,
    dead: false,
  });
  runner.setShield(G.shieldT > 0);

  updateHud();
}

function updateDying(dt) {
  G.deathT += dt;
  runner.root.position.set(renderPos.x, G.y, renderPos.z);
  runner.update(dt, {
    speed: 0,
    grounded: G.grounded,
    sliding: false,
    lean: 0,
    moving: false,
    dead: true,
  });
  runner.setShield(false);
  if (G.deathT > 0.85) endRunToOver();
}

// --------------------------------------------------------------------- camera

function updateCamera(dt) {
  sky.position.copy(camera.position);
  sunOffset.copy(sunDir).multiplyScalar(330);
  sunSprite.position.copy(camera.position).add(sunOffset);
  backdrop.position.set(camera.position.x, 0, camera.position.z);

  // a warm pool of light from the nearest brazier follows the runner
  let nearestTorch = Infinity;
  for (const s of world.sections) {
    for (const f of s.flames) {
      f.sprite.getWorldPosition(torchPos);
      const dx = torchPos.x - renderPos.x;
      const dz = torchPos.z - renderPos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < nearestTorch) {
        nearestTorch = d2;
        torchLight.position.copy(torchPos);
      }
    }
  }
  torchLight.position.y -= 0.25;
  torchLight.intensity = 24 + Math.sin(time * 17) * 3.5 + Math.sin(time * 29 + 1) * 2;

  if (mode === 'title') {
    const t = time;
    camera.position.set(2.2 + Math.sin(t * 0.22) * 0.35, 3.0 + Math.sin(t * 0.37) * 0.1, 8.3);
    camLook.set(-4.6, 1.25, -4.5);
    camera.lookAt(camLook);
    const titleFov = Math.max(55, baseFov() - 5);
    if (Math.abs(camera.fov - titleFov) > 0.01) {
      camera.fov = titleFov;
      camera.updateProjectionMatrix();
    }
    return;
  }

  if (mode === 'paused' || mode === 'gameover') return;

  const sec = world.sections[G.secIndex];
  if (!sec) return;

  camHeading +=
    angleDelta(camHeading, pathHeadingAt(G.s, G.laneValue)) *
    (1 - Math.exp(-dt * 8.5));
  const fx = Math.sin(camHeading);
  const fz = -Math.cos(camHeading);

  desiredCam.set(renderPos.x - fx * 8.8, 4.15 + G.y * 0.36, renderPos.z - fz * 8.8);
  camera.position.lerp(desiredCam, 1 - Math.exp(-dt * 10));

  world.lanePointAt(G.s + 7, G.laneValue, v1);
  v1.y += 1.35;
  camLook.lerp(v1, 1 - Math.exp(-dt * 10));
  camera.lookAt(camLook);

  const targetFov =
    baseFov() + 7 * clamp((G.speed - START_SPEED) / (MAX_SPEED - START_SPEED), 0, 1);
  camera.fov = damp(camera.fov, targetFov, 3, dt);
  camera.updateProjectionMatrix();

  if (shakeT > 0) {
    const k = shakeAmp * Math.min(1, shakeT / 0.25);
    camera.position.x += (Math.random() - 0.5) * k;
    camera.position.y += (Math.random() - 0.5) * k;
    camera.position.z += (Math.random() - 0.5) * k;
    shakeT -= dt;
    if (shakeT <= 0) shakeAmp = 0;
  }

  // the key light and its shadow frustum follow the runner
  sunLight.position.set(renderPos.x + 16, 24, renderPos.z + 10);
  sunLight.target.position.set(renderPos.x, 0, renderPos.z);
  sunLight.target.updateMatrixWorld();
}

function updateFireflies(t) {
  fireflies.position.set(camera.position.x, 0, camera.position.z);
  for (let i = 0; i < fireflyCount; i++) {
    const ph = fireflyPhase[i];
    fireflyPositions[i * 3] = fireflyBase[i * 3] + Math.sin(t * 0.32 + ph) * 2.2;
    fireflyPositions[i * 3 + 1] =
      fireflyBase[i * 3 + 1] + Math.sin(t * 0.6 + ph * 1.7) * 0.55;
    fireflyPositions[i * 3 + 2] = fireflyBase[i * 3 + 2] + Math.cos(t * 0.27 + ph * 1.3) * 2.2;
  }
  fireflyGeo.attributes.position.needsUpdate = true;
}

// ------------------------------------------------------------------- controls

function togglePause() {
  if (mode === 'playing') {
    mode = 'paused';
    pauseScreen.classList.remove('hidden');
  } else if (mode === 'paused') {
    mode = 'playing';
    pauseScreen.classList.add('hidden');
  }
}

function toggleMute() {
  audio.ensure();
  audio.toggleMute();
  updateMuteUi();
}

window.addEventListener('keydown', (e) => {
  const code = e.code;
  if (e.repeat) return;

  if (mode === 'title') {
    if (code === 'Enter' || code === 'Space') {
      e.preventDefault();
      startRun();
    }
    return;
  }
  if (mode === 'gameover') {
    if (code === 'Enter' || code === 'Space') {
      e.preventDefault();
      startRun();
    } else if (code === 'Escape') {
      home();
    }
    return;
  }
  if (code === 'KeyP' || code === 'Escape') {
    if (mode === 'playing' || mode === 'paused') {
      e.preventDefault();
      togglePause();
    }
    return;
  }
  if (mode !== 'playing') return;

  if (code === 'ArrowLeft' || code === 'KeyA') {
    e.preventDefault();
    doSwipe('left');
  } else if (code === 'ArrowRight' || code === 'KeyD') {
    e.preventDefault();
    doSwipe('right');
  } else if (code === 'ArrowUp' || code === 'KeyW' || code === 'Space') {
    e.preventDefault();
    doSwipe('up');
  } else if (code === 'ArrowDown' || code === 'KeyS') {
    e.preventDefault();
    doSwipe('down');
  }
});

// pointer swipes on the canvas
let pointerStart = null;
canvas.addEventListener('pointerdown', (e) => {
  if (mode !== 'playing') return;
  pointerStart = { x: e.clientX, y: e.clientY, id: e.pointerId };
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
});
canvas.addEventListener('pointerup', (e) => {
  if (!pointerStart || pointerStart.id !== e.pointerId) return;
  const dx = e.clientX - pointerStart.x;
  const dy = e.clientY - pointerStart.y;
  pointerStart = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
  if (Math.abs(dx) > Math.abs(dy)) doSwipe(dx > 0 ? 'right' : 'left');
  else doSwipe(dy > 0 ? 'down' : 'up');
});
canvas.addEventListener('pointercancel', () => {
  pointerStart = null;
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// buttons
$('startBtn').addEventListener('click', (e) => {
  e.currentTarget.blur();
  startRun();
});
$('retryBtn').addEventListener('click', (e) => {
  e.currentTarget.blur();
  startRun();
});
$('restartBtn').addEventListener('click', (e) => {
  e.currentTarget.blur();
  startRun();
});
$('pauseBtn').addEventListener('click', (e) => {
  e.currentTarget.blur();
  togglePause();
});
$('resumeBtn').addEventListener('click', (e) => {
  e.currentTarget.blur();
  togglePause();
});
$('pauseHomeBtn').addEventListener('click', home);
$('homeBtn').addEventListener('click', home);
muteBtn.addEventListener('click', (e) => {
  e.currentTarget.blur();
  toggleMute();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && mode === 'playing') togglePause();
});
window.addEventListener('blur', () => {
  if (mode === 'playing') togglePause();
});

window.addEventListener('resize', () => {
  renderer.setPixelRatio(canvasPixelRatio());
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
});

// ---------------------------------------------------------------------- start

updateBestLabels();
updateMuteUi();
resetRunState();
showTitle();

let lastNow = performance.now();

/** If the device cannot hold a smooth frame rate, drop resolution + bloom. */
function degradeQuality() {
  qualityLevel = 1;
  const pr = Math.min(window.devicePixelRatio || 1, 1.25);
  renderer.setPixelRatio(pr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  composer.setPixelRatio(pr);
  composer.setSize(window.innerWidth, window.innerHeight);
  bloomPass.enabled = false;
}

function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - lastNow) / 1000;
  lastNow = now;
  if (dt > 0.05) dt = 0.05;
  if (!(dt > 0)) dt = 0.016;
  time += dt;

  if (mode === 'playing' && qualityLevel === 0) {
    perfTime += dt;
    perfFrames++;
    if (perfFrames >= 45) {
      if (perfTime / perfFrames > 1 / 43) degradeQuality();
      perfTime = 0;
      perfFrames = 0;
    }
  }

  if (mode === 'playing') {
    updatePlaying(dt);
  } else if (mode === 'dying') {
    updateDying(dt);
  } else if (mode === 'title') {
    runner.root.position.set(0, 0, 0);
    runner.root.rotation.y = 0;
    runner.update(dt, {
      speed: 0,
      grounded: true,
      sliding: false,
      lean: 0,
      moving: false,
      dead: false,
    });
  }

  updateCamera(dt);
  world.update(time);
  updateFireflies(time);
  gradePass.uniforms.uTime.value = time;
  composer.render();
}
requestAnimationFrame(frame);

// handy for debugging / automated smoke tests
window.__templeDash = {
  get mode() {
    return mode;
  },
  get state() {
    return G;
  },
  get best() {
    return best;
  },
  get time() {
    return time;
  },
  get qualityLevel() {
    return qualityLevel;
  },
  world,
  camera,
  renderer,
  composer,
  startRun,
  home,
  togglePause,
  info() {
    return {
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      sections: world.sections.length,
      entities: world.entities.length,
    };
  },
};
