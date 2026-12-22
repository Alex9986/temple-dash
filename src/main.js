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
  BOOST_TIME,
  DOUBLE_TIME,
  JUMP2_TIME,
  SLOWMO_TIME,
  SLOWMO_FACTOR,
  NEAR_MISS_WINDOW,
  NEAR_MISS_COINS,
  CRUMBLE_DELAY,
  ARENA_LIVES,
  ARENA_LIFE_OPTIONS,
  ARENA_DOWN_TIME,
  ARENA_RESPAWN_INVULN,
  speedAtDistance,
  boostMultiplier,
  MAX_SPEED,
  clamp,
  damp,
  angleDelta,
} from './config.js';
import { LanClient, paletteFor, sanitizeRoomCode } from './online.js';
import { spectateCandidates, nextSpectateId } from './arena.js';
import { bumpDecision, BUMP_SLOW_FACTOR } from './bump.js';
import { THEMES, themeAtDistance, isNearMiss, LINK_COOLDOWNS } from './mechanics.js';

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

const hemiLight = new THREE.HemisphereLight(0xffd7b0, 0x1c2b25, 1.05);
scene.add(hemiLight);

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
  boostT: 0,
  doubleT: 0,
  jump2T: 0,
  airJumpUsed: false,
  slowT: 0,
  invuln: 0,
  nearMisses: 0,
  nearMissStreak: 0,
  lastNearMissToast: 0,
  zoneIndex: 0,
  nextEntity: 0,
  streak: 0,
  streakT: 0,
  deathT: 0,
  deathReason: '',
  lastScore: 0,
  lastDistance: 0,
  lastCoins: 0,
  isNewBest: false,
  alive: true,
  downT: 0,
  lives: ARENA_LIVES,
  eliminated: false,
  bumpT: 0,
  bumpToLane: 0,
  bumpSlowT: 0,
};

let mode = 'title';
let time = 0;
let arenaElapsed = 0;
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
const remotePos = new THREE.Vector3();
const remoteAnchor = new THREE.Vector3();

/** LAN coin-arena session. `roundSeed` is non-null from countdown through results. */
const online = {
  client: null,
  selfId: null,
  room: null,
  lanUrls: [],
  remotes: new Map(),
  roundSeed: null,
  lastProgressSent: 0,
  lastCountdown: null,
  busy: false,
  lastRoomCode: '',
  lastEventId: 0,
  lastEventSentAt: 0,
  lastLinkAt: 0,
  lastLinkEffectAt: 0,
  lastZoneEvent: -1,
  bumpCooldowns: new Map(),
  linkCooldownKind: null,
  linkCooldownUntil: 0,
  // Spectator mode for eliminated players. `targetId` is a player id from the
  // current room snapshot; switching targets rebuilds the deterministic world
  // around that runner's own distance.
  spectate: {
    active: false,
    targetId: null,
    lastAnnounced: '',
  },
};

// DOM refs
const hud = $('hud');
const titleScreen = $('titleScreen');
const pauseScreen = $('pauseScreen');
const overScreen = $('overScreen');
const scoreLabelEl = $('scoreLabel');
const scoreEl = $('score');
const distanceEl = $('distance');
const coinCountEl = $('coinCount');
const livesPill = $('livesPill');
const livesHeartsEl = $('livesHearts');
const bestTopEl = $('bestTop');
const titleBestEl = $('titleBest');
const magnetChip = $('magnetChip');
const shieldChip = $('shieldChip');
const boostChip = $('boostChip');
const doubleChip = $('doubleChip');
const jump2Chip = $('jump2Chip');
const slowmoChip = $('slowmoChip');
const magnetTimeEl = $('magnetTime');
const shieldTimeEl = $('shieldTime');
const boostTimeEl = $('boostTime');
const doubleTimeEl = $('doubleTime');
const jump2TimeEl = $('jump2Time');
const slowmoTimeEl = $('slowmoTime');
const zoneLabelEl = $('zoneLabel');
const toastEl = $('toast');
const hintEl = $('hint');
const muteBtn = $('muteBtn');
const pauseBtn = $('pauseBtn');
const newBestEl = $('newBest');
const remoteLabels = $('remoteLabels');
const arenaPanel = $('arenaPanel');
const arenaTimerEl = $('arenaTimer');
const arenaMyCoinsEl = $('arenaMyCoins');
const arenaRankEl = $('arenaRank');
const arenaEventsEl = $('arenaEvents');
const arenaLinkBtn = $('arenaLinkBtn');
const arenaRescueBtn = $('arenaRescueBtn');
const arenaOutEl = $('arenaOut');
const arenaOutTextEl = $('arenaOutText');
const spectatorBarEl = $('spectatorBar');
const spectateNameEl = $('spectateName');
const spectatePrevBtn = $('spectatePrevBtn');
const spectateNextBtn = $('spectateNextBtn');
const arenaSideLeaveBtn = $('arenaSideLeaveBtn');
const arenaCountdown = $('arenaCountdown');
const arenaCountdownNum = $('arenaCountdownNum');
const lobbyScreen = $('lobbyScreen');
const lobbyEntry = $('lobbyEntry');
const lobbyRoom = $('lobbyRoom');
const lobbyEntryTitle = $('lobbyEntryTitle');
const lobbyEntrySub = $('lobbyEntrySub');
const lobbyEntryNotice = $('lobbyEntryNotice');
const lobbyRoomNotice = $('lobbyRoomNotice');
const lobbyConnectStatus = $('lobbyConnectStatus');
const playerNameInput = $('playerName');
const roomCodeInput = $('roomCodeInput');
const createRoomBtn = $('createRoomBtn');
const joinRoomBtn = $('joinRoomBtn');
const startArenaBtn = $('startArenaBtn');
const lobbyWaitHost = $('lobbyWaitHost');
const lobbyPlayersEl = $('lobbyPlayers');
const lobbyRoomCodeEl = $('lobbyRoomCode');
const lobbyPlayerCountEl = $('lobbyPlayerCount');
const lobbyRoundText = $('lobbyRoundText');
const lobbyLivesOptions = $('lobbyLivesOptions');
const arenaRuleLivesEl = $('arenaRuleLives');
const inviteLinkInput = $('inviteLink');
const copyInviteBtn = $('copyInviteBtn');
const arenaResultScreen = $('arenaResultScreen');
const arenaResultNotice = $('arenaResultNotice');
const arenaResultList = $('arenaResultList');
const arenaTopCoinsEl = $('arenaTopCoins');
const arenaWinner = $('arenaWinner');
const arenaRematchBtn = $('arenaRematchBtn');
const arenaWaitHost = $('arenaWaitHost');

const REASONS = {
  low: '被横木绊倒了',
  spikes: '踩中了地刺陷阱',
  high: '撞上了垂下的石梁',
  block: '撞上了断柱石像',
  swing: '被摆锤砸中了',
  crumble: '踩塌了石板',
  unknown: '旅程在此中断',
};

function fmt(n) {
  return Math.floor(n).toLocaleString('en-US');
}

function heartsFor(lives, maxLives = ARENA_LIVES) {
  const filled = Math.max(0, Math.min(maxLives, Math.floor(lives)));
  return '♥'.repeat(filled) + '♡'.repeat(maxLives - filled);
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
  clearSpectate();
  titleScreen.classList.remove('hidden');
  overScreen.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  lobbyScreen.classList.add('hidden');
  arenaResultScreen.classList.add('hidden');
  arenaCountdown.classList.add('hidden');
  hud.classList.add('hidden');
  arenaPanel.classList.add('hidden');
  pauseBtn.classList.remove('hidden');
  livesPill.classList.add('hidden');
  arenaOutEl.classList.add('hidden');
  document.body.classList.remove('arena-mode');
  clearRemoteRunners();
  runner.setColors(null);
  runner.setGhost(false);
  audio.setMusicMode('title');
  audio.setMusicSpeed(START_SPEED);
}

function updateMuteUi() {
  muteBtn.classList.toggle('muted', audio.muted);
  muteBtn.setAttribute('aria-label', audio.muted ? '开启声音' : '关闭声音');
}

// ---------------------------------------------------------------- theme zones

const skyCache = new Map([['dusk', skyTex]]);
const themeA = new THREE.Color();
const themeB = new THREE.Color();
const themeC = new THREE.Color();
const baseLeafColors = [
  world.mats.leafA.color.clone(),
  world.mats.leafB.color.clone(),
  world.mats.leafC.color.clone(),
];
const baseGrassColor = world.mats.grass.color.clone();
sky.userData.theme = 'dusk';

/** Smoothly blend lighting, fog, sky and world tints across distance zones. */
function applyTheme(viewS) {
  const t = themeAtDistance(viewS);
  const a = THEMES[t.index];
  const b = THEMES[t.nextIndex];
  const mix = (key) => themeA.set(a[key]).lerp(themeB.set(b[key]), t.blend);
  const lerp = (key) => a[key] + (b[key] - a[key]) * t.blend;

  scene.fog.color.copy(mix('fog'));
  scene.fog.density = lerp('fogDensity');
  scene.background.copy(mix('bg'));
  sunLight.color.copy(mix('sun'));
  sunLight.intensity = lerp('sunIntensity');
  hemiLight.color.copy(mix('hemiSky'));
  hemiLight.groundColor.copy(mix('hemiGround'));
  hemiLight.intensity = lerp('hemiIntensity');
  rimLight.color.copy(mix('rim'));
  rimLight.intensity = lerp('rimIntensity');
  torchLight.color.copy(mix('torch'));
  sunMat.color.copy(mix('sun'));
  fireflies.material.color.copy(mix('firefly'));

  world.mats.floor.color.copy(mix('floorTint'));
  world.mats.ground.color.copy(mix('groundTint'));
  const leafTint = mix('leafTint');
  world.mats.leafA.color.copy(baseLeafColors[0]).multiply(leafTint);
  world.mats.leafB.color.copy(baseLeafColors[1]).multiply(leafTint);
  world.mats.leafC.color.copy(baseLeafColors[2]).multiply(leafTint);
  world.mats.grass.color.copy(baseGrassColor).multiply(leafTint);
  backdrop.children.forEach((ridge, i) => {
    ridge.material.color.copy(themeA.set(a.ridge[i]).lerp(themeC.set(b.ridge[i]), t.blend));
  });

  if (sky.userData.theme !== a.id) {
    if (!skyCache.has(a.sky)) skyCache.set(a.sky, makeSkyTexture(a.sky));
    sky.material.map = skyCache.get(a.sky);
    sky.material.needsUpdate = true;
    sky.userData.theme = a.id;
  }
  return t;
}

function checkZone(viewS) {
  const t = themeAtDistance(viewS);
  if (t.index === G.zoneIndex) return;
  G.zoneIndex = t.index;
  zoneLabelEl.textContent = t.name;
  showToast(`进入 ${t.name}`);
  audio.powerup();
  if (online.roundSeed !== null) sendArenaEvent('zone', t.name);
}

function sendArenaEvent(kind, detail = '') {
  if (!online.client || !online.room || online.room.status !== 'racing') return;
  const now = performance.now();
  if (now - online.lastEventSentAt < 750) return;
  online.lastEventSentAt = now;
  online.client.sendEvent(kind, detail);
}

// ------------------------------------------------------------------ run setup

function resetRunState(seed = null, startLane = 0) {
  world.reset(seed);
  G.s = 0;
  G.secIndex = 0;
  G.targetLane = startLane;
  G.laneValue = startLane;
  G.y = 0;
  G.vy = 0;
  G.grounded = true;
  G.slideT = 0;
  G.slideQueued = false;
  G.speed = START_SPEED;
  G.coins = 0;
  G.magnetT = 0;
  G.shieldT = 0;
  G.boostT = 0;
  G.doubleT = 0;
  G.jump2T = 0;
  G.airJumpUsed = false;
  G.slowT = 0;
  G.invuln = 0;
  G.nearMisses = 0;
  G.nearMissStreak = 0;
  G.lastNearMissToast = 0;
  G.zoneIndex = 0;
  G.nextEntity = 0;
  G.streak = 0;
  G.streakT = 0;
  G.deathT = 0;
  G.deathReason = '';
  G.lastScore = 0;
  G.lastDistance = 0;
  G.lastCoins = 0;
  G.isNewBest = false;
  G.alive = true;
  G.downT = 0;
  G.lives = ARENA_LIVES;
  G.eliminated = false;
  G.bumpT = 0;
  G.bumpToLane = 0;
  G.bumpSlowT = 0;
  online.bumpCooldowns.clear();

  world.ensureAhead(0, 200);
  world.lanePointAt(0, startLane, pathPos);
  renderPos.copy(pathPos);
  camHeading = 0;
  runnerHeading = 0;

  runner.root.position.set(renderPos.x, 0, renderPos.z);
  runner.root.rotation.y = 0;
  runner.root.visible = true;
  runner.setGhost(false);
  runner.setShield(false);
  runner.setBoost(false);

  world.lanePointAt(7, startLane, v1);
  camLook.set(v1.x, v1.y + 1.35, v1.z);
  camera.position.set(
    renderPos.x - Math.sin(camHeading) * 8.8,
    4.15,
    renderPos.z + Math.cos(camHeading) * 8.8,
  );
  camera.fov = baseFov();
  camera.lookAt(camLook);
  camera.updateProjectionMatrix();

  shakeT = 0;
  shakeAmp = 0;
  magnetChip.classList.add('hidden');
  shieldChip.classList.add('hidden');
  boostChip.classList.add('hidden');
  doubleChip.classList.add('hidden');
  jump2Chip.classList.add('hidden');
  slowmoChip.classList.add('hidden');
  zoneLabelEl.textContent = THEMES[0].name;
  applyTheme(0);
  toastEl.classList.remove('show');
  hintEl.classList.remove('fade');
  updateBestLabels();
  updateHud();
}

function startRun() {
  if (online.client) return;
  online.roundSeed = null;
  audio.ensure();
  resetRunState();
  mode = 'playing';
  titleScreen.classList.add('hidden');
  overScreen.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  hud.classList.remove('hidden');
  arenaPanel.classList.add('hidden');
  livesPill.classList.add('hidden');
  arenaOutEl.classList.add('hidden');
  clearTimeout(hintTimer);
  hintEl.classList.remove('hidden', 'fade');
  hintTimer = setTimeout(() => hintEl.classList.add('fade'), 7000);
  audio.start();
  audio.setMusicMode('play');
  audio.setMusicSpeed(START_SPEED);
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
  audio.setMusicMode('results');
  audio.gameover();
  if (G.isNewBest) {
    setTimeout(() => {
      if (mode === 'gameover') audio.record();
    }, 550);
  }
}

// ================================================================= LAN coin arena

function setNotice(el, message) {
  el.textContent = message || '';
  el.classList.toggle('hidden', !message);
}

function showTitleNotice(message = '') {
  setNotice($('titleNotice'), message);
}

function fmtClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// ---------------------------------------------------------- spectator mode

function clearSpectate() {
  online.spectate.active = false;
  online.spectate.targetId = null;
  online.spectate.lastAnnounced = '';
  spectatorBarEl.classList.add('hidden');
  runner.root.visible = true;
}

/** Rebuild the shared seeded world around a spectated runner's own distance. */
function rebuildWorldAroundRunner(r) {
  if (online.roundSeed === null || !r) return;
  world.reset(online.roundSeed);
  world.ensureAhead(r.distance, 200);
  const index = world.sections.findIndex((sec) => r.distance < sec.endS);
  G.secIndex = Math.max(0, index);
  world.lanePointAt(r.distance, r.laneValue, remotePos);
  r.runner.root.position.set(remotePos.x, r.y, remotePos.z);
  r.heading = pathHeadingAt(r.distance, r.laneValue);
  r.runner.root.rotation.y = -r.heading;
  r.runner.root.visible = true;
  camHeading = r.heading;
}

/** Camera/world view: the watched runner while spectating, else the local runner. */
function spectatorView() {
  if (!online.spectate.active || online.room?.status !== 'racing') return null;
  const r = online.remotes.get(online.spectate.targetId);
  if (!r || !r.connected || r.eliminated) return null;
  return {
    id: r.id,
    name: r.name,
    s: r.distance,
    lane: r.laneValue,
    y: r.y,
    x: r.runner.root.position.x,
    z: r.runner.root.position.z,
    heading: r.heading,
    speed: speedAtDistance(r.distance) * boostMultiplier(r.boost),
  };
}

function refreshSpectate(announce = false) {
  const watching =
    online.roundSeed !== null &&
    online.room?.status === 'racing' &&
    G.eliminated;
  if (!watching) {
    if (online.spectate.active) clearSpectate();
    return;
  }

  const candidates = spectateCandidates(online.room, online.selfId);
  runner.root.visible = false;
  arenaOutEl.classList.remove('hidden');

  if (candidates.length === 0) {
    online.spectate.active = false;
    online.spectate.targetId = null;
    spectatorBarEl.classList.add('hidden');
    arenaOutTextEl.textContent = '生命用完了 · 暂无其他玩家可观战';
    return;
  }

  if (!candidates.some((p) => p.id === online.spectate.targetId)) {
    online.spectate.targetId = candidates[0].id;
    rebuildWorldAroundRunner(online.remotes.get(online.spectate.targetId));
  }

  const target = candidates.find((p) => p.id === online.spectate.targetId);
  online.spectate.active = true;
  spectateNameEl.textContent = target?.name || '—';
  spectatePrevBtn.disabled = spectateNextBtn.disabled = candidates.length < 2;
  spectatorBarEl.classList.remove('hidden');
  arenaOutTextEl.textContent = `正在观战 ${target?.name || '玩家'} · ←/→ 或 Tab 切换`;
  if (announce && target?.name && online.spectate.lastAnnounced !== target.name) {
    online.spectate.lastAnnounced = target.name;
    showToast(`已切换到观战：${target.name}`);
  }
}

function cycleSpectate(step = 1) {
  if (!online.spectate.active) return;
  const nextId = nextSpectateId(
    online.room,
    online.selfId,
    online.spectate.targetId,
    step,
  );
  if (!nextId || nextId === online.spectate.targetId) return;
  online.spectate.targetId = nextId;
  rebuildWorldAroundRunner(online.remotes.get(nextId));
  refreshSpectate(false);
  const name = spectateNameEl.textContent;
  if (name && name !== online.spectate.lastAnnounced) {
    online.spectate.lastAnnounced = name;
    showToast(`已切换到 ${name}`);
  }
  audio.lane();
}

function savedPlayerName() {
  try {
    return localStorage.getItem('temple-dash-name') || '';
  } catch {
    return '';
  }
}

function rememberPlayerName(name) {
  try {
    localStorage.setItem('temple-dash-name', name);
  } catch {
    /* private-mode storage can be disabled */
  }
}

function inviteBase() {
  const host = window.location.hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  return local ? online.lanUrls[0] || window.location.origin : window.location.origin;
}

function renderLivesOptions(room) {
  const isHost = room.hostId === online.selfId;
  const maxLives = room.maxLives ?? ARENA_LIVES;
  for (const btn of lobbyLivesOptions.querySelectorAll('button[data-lives]')) {
    const value = Number(btn.dataset.lives);
    btn.classList.toggle('is-active', value === maxLives);
    btn.disabled = !isHost || online.busy;
    btn.setAttribute('aria-pressed', String(value === maxLives));
  }
}

function refreshLobbyControls() {
  const client = online.client;
  const connected = !!client?.connected;
  const busy = online.busy;
  const entryVisible = !lobbyEntry.classList.contains('hidden');

  if (entryVisible) {
    playerNameInput.disabled = busy;
    roomCodeInput.disabled = busy;
    // Stay clickable after a failed connect: the handler retries before sending.
    createRoomBtn.disabled = busy;
    joinRoomBtn.disabled = busy;
  }

  const room = online.room;
  if (room && mode === 'lobby') {
    const isHost = room.hostId === online.selfId;
    const readyCount = room.players.filter((p) => p.connected).length;
    startArenaBtn.classList.toggle('hidden', !isHost);
    lobbyWaitHost.classList.toggle('hidden', isHost);
    startArenaBtn.disabled = busy || !connected || readyCount < 2;
    startArenaBtn.title = readyCount < 2 ? '至少需要 2 位同事才能开始' : '';
    copyInviteBtn.disabled = busy;
    renderLivesOptions(room);
  }

  if (room && mode === 'results') {
    const isHost = room.hostId === online.selfId;
    const readyCount = room.players.filter((p) => p.connected).length;
    arenaRematchBtn.classList.toggle('hidden', !isHost);
    arenaWaitHost.classList.toggle('hidden', isHost);
    arenaRematchBtn.disabled = busy || !connected || readyCount < 2;
    arenaRematchBtn.title = readyCount < 2 ? '至少需要 2 位同事才能再来一局' : '';
  }
}

function setLobbyConnectionStatus(text, kind = '') {
  lobbyConnectStatus.textContent = text;
  lobbyConnectStatus.classList.toggle('is-ready', kind === 'ready');
  lobbyConnectStatus.classList.toggle('is-error', kind === 'error');
}

async function ensureLobbyConnected() {
  const client = online.client;
  if (!client || mode !== 'lobby') return false;
  if (client.connected) return true;
  if (online.busy) return false;
  online.busy = true;
  setLobbyConnectionStatus('正在连接主机…');
  refreshLobbyControls();
  try {
    await client.connect();
    if (online.client !== client) return false;
    setLobbyConnectionStatus('已连接主机 · 现在可以创建或加入房间', 'ready');
    setNotice(lobbyEntryNotice, '');
    return true;
  } catch {
    if (online.client === client) {
      setLobbyConnectionStatus('未连接到主机', 'error');
      setNotice(
        lobbyEntryNotice,
        '无法连接到房主的服务器。请确认已运行 npm run lan，并且你们在同一个 WiFi；再点一次创建 / 加入即可重试。',
      );
    }
    return false;
  } finally {
    if (online.client === client) {
      online.busy = false;
      refreshLobbyControls();
    }
  }
}

function renderLobbyEntryForInvite(code) {
  const inviteCode = sanitizeRoomCode(code);
  roomCodeInput.value = inviteCode;
  createRoomBtn.hidden = !!inviteCode;
  if (inviteCode) {
    lobbyEntryTitle.textContent = '加入同事的金币竞技';
    lobbyEntrySub.textContent = `房间码 ${inviteCode} · 同一 WiFi · 电脑键盘`;
  } else {
    lobbyEntryTitle.textContent = '各跑各的，看谁金币多';
    lobbyEntrySub.textContent = `同一 WiFi · 电脑键盘 · 2–8 人 · 每人 ${ARENA_LIVES} 条命`;
  }
}

async function openOnlineLobby(options = {}) {
  if (online.client) return;
  const inviteCode = sanitizeRoomCode(options.code || online.lastRoomCode || '');
  online.selfId = null;
  online.room = null;
  online.roundSeed = null;
  online.lanUrls = [];
  online.busy = true;
  online.lastCountdown = null;
  online.lastRoomCode = '';
  online.lastEventId = 0;
  online.lastLinkEffectAt = 0;
  online.linkCooldownUntil = 0;
  arenaEventsEl.replaceChildren();
  arenaElapsed = 0;
  clearSpectate();
  audio.setMusicMode('title');
  clearRemoteRunners();
  runner.setColors(null);
  runner.setGhost(false);
  runner.setBoost(false);
  document.body.classList.remove('arena-mode');
  pauseBtn.classList.remove('hidden');
  titleScreen.classList.add('hidden');
  overScreen.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  arenaResultScreen.classList.add('hidden');
  arenaCountdown.classList.add('hidden');
  hud.classList.add('hidden');
  arenaPanel.classList.add('hidden');
  arenaOutEl.classList.add('hidden');
  livesPill.classList.add('hidden');
  remoteLabels.classList.add('hidden');
  showTitleNotice('');
  lobbyScreen.classList.remove('hidden');
  lobbyEntry.classList.remove('hidden');
  lobbyRoom.classList.add('hidden');
  setNotice(lobbyEntryNotice, options.message || '');
  setNotice(lobbyRoomNotice, '');
  setNotice(arenaResultNotice, '');
  playerNameInput.value = savedPlayerName() || `探险者${Math.floor(10 + Math.random() * 90)}`;
  renderLobbyEntryForInvite(inviteCode);
  setLobbyConnectionStatus('正在连接主机…');
  mode = 'lobby';
  refreshLobbyControls();

  const client = new LanClient();
  online.client = client;
  client.onWelcome = (msg) => {
    if (online.client !== client) return;
    online.selfId = msg.selfId;
    online.lastRoomCode = msg.roomCode;
    online.busy = false;
  };
  client.onRoom = (room) => {
    if (online.client === client) handleIncomingRoom(room);
  };
  client.onEvent = (event) => {
    if (online.client === client) handleArenaEvent(event);
  };
  client.onError = (error) => {
    if (online.client === client) handleServerError(error);
  };
  client.onClose = () => {
    if (online.client !== client) return;
    leaveOnline({
      message: '与主机的连接断开了。请确认房主仍开着服务器，再重新进入房间。',
      keepRoomCode: true,
    });
  };

  try {
    await client.connect();
  } catch {
    /* handled after checking that this is still the current client */
  }
  if (online.client !== client || online.room) return;
  online.busy = false;
  if (client.connected) {
    setLobbyConnectionStatus('已连接主机 · 现在可以创建或加入房间', 'ready');
    setNotice(lobbyEntryNotice, '');
  } else {
    setLobbyConnectionStatus('未连接到主机', 'error');
    setNotice(
      lobbyEntryNotice,
      '无法连接到房主的服务器。请确认已运行 npm run lan，并且你们在同一个 WiFi；再点一次创建 / 加入即可重试。',
    );
  }
  refreshLobbyControls();
}

function renderLobby(room) {
  lobbyEntry.classList.add('hidden');
  lobbyRoom.classList.remove('hidden');
  lobbyRoomCodeEl.textContent = room.code;
  lobbyRoundText.textContent = `无终点 · ${room.maxLives ?? ARENA_LIVES} 条命`;
  renderLivesOptions(room);
  lobbyPlayerCountEl.textContent = String(room.players.length);
  inviteLinkInput.value = `${inviteBase()}/?room=${encodeURIComponent(room.code)}`;

  const selfId = online.selfId;
  const hostId = room.hostId;
  lobbyPlayersEl.replaceChildren();
  for (const p of room.players) {
    const pal = paletteFor(p.color);
    const li = document.createElement('li');
    li.className = `lobby-player${p.id === selfId ? ' is-self' : ''}`;
    li.style.setProperty('--player-color', pal.shirt);
    const avatar = document.createElement('span');
    avatar.className = 'lobby-avatar';
    avatar.textContent = Array.from(p.name)[0]?.toUpperCase() || '探';
    const name = document.createElement('span');
    name.className = 'lobby-player-name';
    name.textContent = p.name;
    const tags = document.createElement('span');
    tags.className = 'lobby-player-tags';
    if (p.id === hostId) {
      const tag = document.createElement('span');
      tag.className = 'lobby-tag host';
      tag.textContent = '房主';
      tags.append(tag);
    }
    if (p.id === selfId) {
      const tag = document.createElement('span');
      tag.className = 'lobby-tag';
      tag.textContent = '你';
      tags.append(tag);
    }
    if (!p.connected) {
      const tag = document.createElement('span');
      tag.className = 'lobby-tag';
      tag.textContent = '离线';
      tags.append(tag);
    }
    li.append(avatar, name, tags);
    lobbyPlayersEl.append(li);
  }
  setNotice(lobbyRoomNotice, '');
  refreshLobbyControls();
}

async function submitLobbyForm(kind) {
  const client = online.client;
  if (!client || online.busy || mode !== 'lobby') return;
  const name = playerNameInput.value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  setNotice(lobbyEntryNotice, '');
  if (!name) {
    setNotice(lobbyEntryNotice, '请先输入一个昵称');
    playerNameInput.focus();
    return;
  }
  let code = '';
  if (kind === 'join') {
    code = sanitizeRoomCode(roomCodeInput.value);
    roomCodeInput.value = code;
    if (code.length !== 4) {
      setNotice(lobbyEntryNotice, '请输入 4 位房间码');
      roomCodeInput.focus();
      return;
    }
  }
  if (!(await ensureLobbyConnected())) return;
  if (online.client !== client || online.busy) return;
  rememberPlayerName(name);
  audio.ensure();
  online.busy = true;
  refreshLobbyControls();
  if (kind === 'create') client.create(name);
  else client.join(code, name);
}

function requestStartArena() {
  const room = online.room;
  const client = online.client;
  if (!room || !client || !client.connected || online.busy || mode !== 'lobby') return;
  if (room.hostId !== online.selfId) return;
  if (room.players.filter((p) => p.connected).length < 2) {
    setNotice(lobbyRoomNotice, '至少需要 2 位同事才能开始金币竞技，先把邀请链接发给他们吧。');
    return;
  }
  setNotice(lobbyRoomNotice, '');
  audio.ensure();
  online.busy = true;
  refreshLobbyControls();
  client.start();
}

function requestRematch() {
  const room = online.room;
  const client = online.client;
  if (!room || !client || !client.connected || online.busy || mode !== 'results') return;
  if (room.hostId !== online.selfId) return;
  if (room.players.filter((p) => p.connected).length < 2) {
    setNotice(arenaResultNotice, '至少需要 2 位同事才能再来一局金币竞技。');
    return;
  }
  setNotice(arenaResultNotice, '');
  audio.ensure();
  online.busy = true;
  refreshLobbyControls();
  client.rematch();
}

function requestLink(kind) {
  const room = online.room;
  const client = online.client;
  if (!room || !client || !client.connected || online.busy || room.status !== 'racing') return;
  if (!(kind in LINK_COOLDOWNS)) return;
  audio.ensure();
  online.linkCooldownKind = kind;
  online.linkCooldownUntil = Date.now() + LINK_COOLDOWNS[kind];
  client.sendLink(kind);
  updateArenaHud(room);
}

function requestSetLives(value) {
  const room = online.room;
  const client = online.client;
  if (!room || !client?.connected || mode !== 'lobby' || online.busy) return;
  if (room.hostId !== online.selfId) return;
  if (!ARENA_LIFE_OPTIONS.includes(value) || value === room.maxLives) return;
  client.setLives(value);
}

function handleServerError(error) {
  online.busy = false;
  const message = error?.message || '操作没有成功，请重试';
  if (mode === 'lobby') {
    if (!lobbyRoom.classList.contains('hidden')) setNotice(lobbyRoomNotice, message);
    else setNotice(lobbyEntryNotice, message);
  } else if (mode === 'results') {
    setNotice(arenaResultNotice, message);
  } else {
    showToast(message);
  }
  refreshLobbyControls();
}

function leaveOnline(options = {}) {
  const client = online.client;
  const lastCode = online.room?.code || online.lastRoomCode;
  if (client) {
    client.onRoom = null;
    client.onWelcome = null;
    client.onError = null;
    client.onClose = null;
    client.leave();
    client.close();
  }
  online.client = null;
  online.selfId = null;
  online.room = null;
  online.roundSeed = null;
  online.lanUrls = [];
  online.busy = false;
  online.lastCountdown = null;
  online.lastRoomCode = options.keepRoomCode ? lastCode : '';
  online.lastEventId = 0;
  online.lastLinkEffectAt = 0;
  online.linkCooldownUntil = 0;
  arenaEventsEl.replaceChildren();
  clearSpectate();
  clearRemoteRunners();
  runner.setColors(null);
  runner.setGhost(false);
  runner.setBoost(false);
  lobbyScreen.classList.add('hidden');
  arenaResultScreen.classList.add('hidden');
  arenaCountdown.classList.add('hidden');
  remoteLabels.classList.add('hidden');
  document.body.classList.remove('arena-mode');
  livesPill.classList.add('hidden');
  arenaOutEl.classList.add('hidden');
  pauseBtn.classList.remove('hidden');
  home();
  showTitleNotice(options.message || '');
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
    return world.sectionAt(s)?.heading || 0;
  }
  return Math.atan2(dx, -dz);
}

function doSwipe(dir) {
  if (mode !== 'playing' || !G.alive) return;
  const sec = world.sections[G.secIndex];

  if (dir === 'left' || dir === 'right') {
    // Inside the corner pad a lane keeps following its own arc; lane changes
    // resume once the bend is behind us.
    if (inCornerZone(G.s)) return;
    // A deliberate lane change breaks out of a teammate's shove.
    if (G.bumpT > 0) G.bumpT = 0;
    const next = clamp(G.targetLane + (dir === 'right' ? 1 : -1), -1, 1);
    if (next !== G.targetLane) {
      G.targetLane = next;
      audio.lane();
    }
    return;
  }

  if (dir === 'up') {
    if (!G.grounded) {
      if (G.jump2T > 0 && !G.airJumpUsed) {
        G.airJumpUsed = true;
        G.vy = JUMP_VELOCITY * 0.92;
        G.slideT = 0;
        G.slideQueued = false;
        audio.jump();
        showToast('二段跳！');
      }
      return;
    }
    G.vy = JUMP_VELOCITY;
    G.grounded = false;
    G.airJumpUsed = false;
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
  G.coins += G.doubleT > 0 ? 2 : 1;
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
    audio.powerup();
  } else if (e.power === 'boost') {
    G.boostT = BOOST_TIME;
    G.invuln = Math.max(G.invuln, BOOST_TIME);
    runner.setBoost(true);
    audio.setMusicMode('boost');
    showToast('疾风无敌 · 4 秒加速且免疫机关');
    audio.boost();
    shake(0.18);
  } else if (e.power === 'double') {
    G.doubleT = DOUBLE_TIME;
    showToast('金币 ×2 · 10 秒内金币翻倍');
    audio.powerup();
  } else if (e.power === 'jump2') {
    G.jump2T = JUMP2_TIME;
    G.airJumpUsed = false;
    showToast('二段跳 · 空中可再跳一次');
    audio.powerup();
  } else if (e.power === 'slowmo') {
    G.slowT = SLOWMO_TIME;
    showToast('子弹时间 · 2.5 秒减速慢行');
    audio.powerup();
  } else {
    G.shieldT = SHIELD_TIME;
    showToast('护盾 · 可抵挡一次撞击');
    audio.powerup();
  }
  if (online.roundSeed !== null) sendArenaEvent(e.power);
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
  if (online.roundSeed !== null) {
    if (!G.alive || G.eliminated) return;
    // Arena rules: two lives. A hit costs one life and freezes this runner
    // in place briefly; the last life ends the run (the room keeps playing
    // until everyone has run out of lives).
    G.lives = Math.max(0, G.lives - 1);
    G.eliminated = G.lives === 0;
    G.alive = false;
    G.downT = G.eliminated ? 0 : ARENA_DOWN_TIME;
    G.deathReason = reason;
    G.lastDistance = Math.floor(G.s);
    G.lastCoins = G.coins;
    G.y = 0;
    G.vy = 0;
    G.grounded = true;
    G.slideT = 0;
    G.slideQueued = false;
    runner.setGhost(!G.eliminated);
    runner.setShield(false);
    arenaOutEl.classList.toggle('hidden', !G.eliminated);
    audio.hit();
    shake(0.55);
    showToast(
      G.eliminated
        ? `${REASONS[reason] || REASONS.unknown} · 生命用完了`
        : `${REASONS[reason] || REASONS.unknown} · 还剩 ${G.lives} 条命`,
    );
    updateHud();
    sendArenaProgress();
    if (G.eliminated) refreshSpectate(true);
    return;
  }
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

function applyObstacleHit(e, reason) {
  if (G.invuln > 0) {
    e.collected = true;
    e.mesh.visible = false;
    return false;
  }
  if (G.shieldT > 0) {
    G.shieldT = 0;
    G.invuln = Math.max(G.invuln, 1.2);
    e.collected = true;
    e.mesh.visible = false;
    audio.shieldBreak();
    shake(0.35);
    showToast('护盾抵挡了撞击！');
    runner.setShield(false);
    return false;
  }
  G.nearMissStreak = 0;
  die(reason);
  return true;
}

function awardNearMiss(hazardClock) {
  G.nearMisses++;
  G.nearMissStreak++;
  G.coins += G.doubleT > 0 ? NEAR_MISS_COINS * 2 : NEAR_MISS_COINS;
  audio.nearMiss();
  const now = performance.now();
  if (G.nearMissStreak >= 3 || now - G.lastNearMissToast > 900) {
    G.lastNearMissToast = now;
    showToast(`擦身而过 · +${G.doubleT > 0 ? NEAR_MISS_COINS * 2 : NEAR_MISS_COINS} 金币`);
  }
  if (G.nearMissStreak === 3) sendArenaEvent('nearMiss');
}

function handleEntities() {
  const hazardClock = online.roundSeed === null ? time : arenaElapsed;
  const ents = world.entities;
  while (G.nextEntity < ents.length && ents[G.nextEntity].s <= G.s) {
    const e = ents[G.nextEntity++];
    if (e.collected) continue;
    if (!G.alive) continue;

    if (e.kind === 'coin') {
      if (G.magnetT > 0 || Math.abs(G.targetLane - e.lane) < 0.62) collectCoin(e);
      continue;
    }
    if (e.kind === 'powerup') {
      if (Math.abs(G.targetLane - e.lane) < 0.72) collectPowerup(e);
      continue;
    }
    // Crumbling slabs run their own timed collapse check.
    if (e.type === 'crumble') continue;

    // obstacle
    let hit = false;
    if (e.type === 'swing') {
      // its lane is the horizontal position of the ball at this instant
      const ang = e.swing.amp * Math.sin(e.swing.freq * hazardClock + e.swing.phase);
      const swingLane = (Math.sin(ang) * e.swing.L) / LANE_WIDTH;
      hit = Math.abs(swingLane - G.targetLane) < 0.66;
    } else if (lanesHit(e.lanes)) {
      if (e.type === 'low' || e.type === 'spikes') hit = G.y < 1.08;
      else if (e.type === 'high') hit = G.slideT <= 0;
      else hit = true;
    }

    if (!hit) {
      if (G.invuln <= 0 && G.shieldT <= 0 && Math.abs(e.s - G.s) <= NEAR_MISS_WINDOW) {
        if (isNearMiss(e, { targetLane: G.targetLane, y: G.y, slideT: G.slideT, hazardClock, hit })) {
          awardNearMiss(hazardClock);
        }
      }
      continue;
    }

    if (applyObstacleHit(e, e.type)) return;
  }
}

/** Timed collapse for fragile stone slabs; jumping or switching lane escapes. */
function updateCrumble(hazardClock) {
  if (!G.alive || G.eliminated) return;
  for (const e of world.entities) {
    if (e.collected || e.type !== 'crumble') continue;
    if (e.endS < G.s - 2) {
      e.collected = true;
      continue;
    }
    if (e.s > G.s + 6) continue;
    const onTile = G.s >= e.s - 0.2 && G.s <= e.endS && lanesHit(e.lanes) && G.y < 0.35;
    if (!e.triggered && onTile) {
      e.triggered = true;
      e.triggerAt = hazardClock;
      audio.crumble();
    }
    if (!e.triggered) continue;
    const p = clamp((hazardClock - e.triggerAt) / CRUMBLE_DELAY, 0, 1);
    for (const slab of e.crumbleSlabs || []) {
      slab.mesh.position.y = 0.09 - p * p * 1.6;
      slab.mesh.rotation.z = p * (slab.lane % 2 ? 0.1 : -0.1);
      slab.crack.visible = true;
    }
    if (p >= 1) {
      e.collected = true;
      e.mesh.visible = false;
      if (onTile && applyObstacleHit(e, 'crumble')) return;
    }
  }
}

function updateHud() {
  scoreEl.textContent = online.roundSeed === null ? fmt(readScore()) : fmt(G.coins);
  scoreLabelEl.textContent = online.roundSeed === null ? '分数 · SCORE' : '金币 · COINS';
  distanceEl.textContent = fmt(G.s);
  coinCountEl.textContent = G.coins;
  const maxLives = online.roundSeed !== null ? online.room?.maxLives ?? ARENA_LIVES : ARENA_LIVES;
  livesHeartsEl.textContent = heartsFor(G.lives, maxLives);
  livesHeartsEl.setAttribute('aria-label', `剩余 ${G.lives} 条命`);

  magnetChip.classList.toggle('hidden', G.magnetT <= 0);
  if (G.magnetT > 0) magnetTimeEl.textContent = G.magnetT.toFixed(1) + 's';
  shieldChip.classList.toggle('hidden', G.shieldT <= 0);
  if (G.shieldT > 0) shieldTimeEl.textContent = G.shieldT.toFixed(1) + 's';
  boostChip.classList.toggle('hidden', G.boostT <= 0);
  if (G.boostT > 0) boostTimeEl.textContent = G.boostT.toFixed(1) + 's';
  doubleChip.classList.toggle('hidden', G.doubleT <= 0);
  if (G.doubleT > 0) doubleTimeEl.textContent = G.doubleT.toFixed(1) + 's';
  jump2Chip.classList.toggle('hidden', G.jump2T <= 0);
  if (G.jump2T > 0) jump2TimeEl.textContent = G.jump2T.toFixed(1) + 's';
  slowmoChip.classList.toggle('hidden', G.slowT <= 0);
  if (G.slowT > 0) slowmoTimeEl.textContent = G.slowT.toFixed(1) + 's';
}

/** Countdowns shared by solo and arena play, including the speed burst. */
function tickTimers(dt) {
  G.slideT = Math.max(0, G.slideT - dt);
  G.magnetT = Math.max(0, G.magnetT - dt);
  G.shieldT = Math.max(0, G.shieldT - dt);
  G.boostT = Math.max(0, G.boostT - dt);
  G.doubleT = Math.max(0, G.doubleT - dt);
  G.jump2T = Math.max(0, G.jump2T - dt);
  G.slowT = Math.max(0, G.slowT - dt);
  G.invuln = Math.max(0, G.invuln - dt);
  if (G.boostT === 0) runner.setBoost(false);
  if (G.grounded) G.airJumpUsed = false;
  if (G.streakT > 0) {
    G.streakT -= dt;
    if (G.streakT <= 0) G.streak = 0;
  }
}

function currentSpeed() {
  return (
    speedAtDistance(G.s) *
    boostMultiplier(G.boostT) *
    (G.slowT > 0 ? SLOWMO_FACTOR : 1) *
    (G.bumpSlowT > 0 ? BUMP_SLOW_FACTOR : 1)
  );
}

/**
 * Shoulder bumps: a contact shoves the local runner into a neighbouring lane
 * and slows them briefly. It never deducts a life directly — the new lane is
 * applied BEFORE handleEntities(), so a shove into a hazard resolves through
 * the normal deterministic obstacle collision path.
 */
function applyBumpInteraction(dt) {
  G.bumpT = Math.max(0, G.bumpT - dt);
  G.bumpSlowT = Math.max(0, G.bumpSlowT - dt);
  if (G.bumpT > 0) G.targetLane = G.bumpToLane;

  const immune = G.invuln > 0 || G.shieldT > 0 || G.boostT > 0;
  if (!G.alive || G.eliminated || immune) return;

  const now = performance.now();
  for (const r of online.remotes.values()) {
    if (!r.connected || r.eliminated || !r.alive) continue;
    const decision = bumpDecision({
      selfId: online.selfId,
      otherId: r.id,
      selfS: G.s,
      otherS: r.distance,
      selfLane: G.laneValue,
      otherLane: r.laneValue,
      selfY: G.y,
      otherY: r.y,
      immune,
      alive: G.alive && !G.eliminated,
      now,
      cooldownUntil: online.bumpCooldowns.get(r.id) ?? 0,
    });
    if (!decision) continue;

    online.bumpCooldowns.set(r.id, decision.cooldownUntil);
    G.bumpT = decision.pushT;
    G.bumpToLane = decision.toLane;
    G.targetLane = decision.toLane;
    G.bumpSlowT = decision.slowT;
    r.bumpKick = -decision.dir * 0.45;
    audio.bump();
    shake(0.18);
    showToast(`被 ${r.name} 挤了一下 · 当心机关`, 1.1);
    break;
  }
}

function updatePlaying(dt) {
  world.ensureAhead(G.s, 190);
  G.speed = currentSpeed();
  G.s += G.speed * dt;

  // move to the next section — corners steer the runner automatically
  let guard = 0;
  while (guard++ < 8) {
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
  tickTimers(dt);

  handleEntities();
  if (mode !== 'playing') return;
  updateCrumble(time);
  if (mode !== 'playing') return;
  checkZone(G.s);

  // recycle old scenery and consumed entity records
  const removed = world.cleanup(G.s);
  if (removed) G.secIndex = Math.max(0, G.secIndex - removed);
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

function sortedPlayers(room) {
  return [...room.players].sort(
    (a, b) =>
      b.coins - a.coins ||
      b.distance - a.distance ||
      b.lives - a.lives ||
      (a.name || '').localeCompare(b.name || '', 'zh-CN'),
  );
}

function handleArenaEvent(event) {
  if (!event || event.id <= online.lastEventId) return;
  online.lastEventId = event.id;
  const li = document.createElement('li');
  li.className = `arena-event-row${event.link ? ' is-link' : ''}`;
  li.textContent = event.text;
  arenaEventsEl.prepend(li);
  while (arenaEventsEl.children.length > 4) arenaEventsEl.lastElementChild.remove();
  if (event.link) {
    audio.powerup();
    showToast(event.text, 2.2);
  }
}

function handleLinkEffect(effect) {
  if (!effect || effect.at <= online.lastLinkEffectAt) return;
  online.lastLinkEffectAt = effect.at;
  if (effect.kind === 'coinRain') {
    const n = world.spawnCoinRain(G.s, 24);
    if (n > 0) showToast(`金币雨 · 前方出现 ${n} 枚金币`, 2);
    audio.powerup();
  } else if (effect.kind === 'rescue' && effect.targetId === online.selfId) {
    G.coins += 5;
    G.doubleT = DOUBLE_TIME;
    showToast('收到同事补给 · +5 金币与金币翻倍', 2.2);
    audio.powerup();
  }
}

function updateArenaHud(room) {
  arenaTimerEl.textContent = fmtClock(getArenaElapsedSeconds());
  arenaRuleLivesEl.textContent = `每人 ${room.maxLives ?? ARENA_LIVES} 条命`;
  const me = room.players.find((p) => p.id === online.selfId);
  const cd = Math.max(0, online.linkCooldownUntil - Date.now());
  const linkReady = room.status === 'racing' && !online.busy && online.client?.connected;
  arenaLinkBtn.disabled = !linkReady || cd > 0;
  arenaRescueBtn.disabled = !linkReady || cd > 0;
  arenaLinkBtn.textContent =
    cd > 0 && online.linkCooldownKind === 'coinRain' ? `金币雨 ${Math.ceil(cd / 1000)}s` : '金币雨';
  arenaRescueBtn.textContent =
    cd > 0 && online.linkCooldownKind === 'rescue' ? `补给 ${Math.ceil(cd / 1000)}s` : '落后补给';
  arenaMyCoinsEl.textContent = fmt(me?.coins ?? 0);
  if (mode === 'playing') arenaOutEl.classList.toggle('hidden', !(me?.eliminated || G.eliminated));

  arenaRankEl.replaceChildren();
  sortedPlayers(room).forEach((p, index) => {
    const li = document.createElement('li');
    const stateClass = !p.connected
      ? ' is-offline'
      : p.eliminated
        ? ' is-out'
        : !p.alive
          ? ' is-stunned'
          : '';
    li.className = `arena-rank-row${p.id === online.selfId ? ' is-self' : ''}${stateClass}`;
    const no = document.createElement('span');
    no.className = 'arena-rank-no';
    no.textContent = String(index + 1);
    const dot = document.createElement('span');
    dot.className = 'arena-rank-dot';
    dot.style.setProperty('--player-color', paletteFor(p.color).shirt);
    const name = document.createElement('span');
    name.className = 'arena-rank-name';
    name.textContent = `${p.name}${p.id === online.selfId ? ' · 你' : ''}`;
    const hearts = document.createElement('span');
    hearts.className = 'arena-rank-hearts';
    hearts.textContent = heartsFor(p.lives, room.maxLives);
    hearts.title = `剩余 ${p.lives} 条命`;
    const coins = document.createElement('span');
    coins.className = 'arena-rank-coins';
    coins.textContent = fmt(p.coins);
    li.append(no, dot, name, hearts, coins);
    li.title = `${p.name} · ${p.coins} 枚金币 · ${Math.floor(p.distance)} 米`;
    arenaRankEl.append(li);
  });
}

function renderArenaResults(room) {
  setNotice(arenaResultNotice, '');
  const players = sortedPlayers(room);
  const top = players[0];
  arenaTopCoinsEl.textContent = fmt(top?.coins ?? 0);
  arenaWinner.textContent = top ? `金币王：${top.name} · ${fmt(top.coins)} 枚` : '';

  arenaResultList.replaceChildren();
  players.forEach((p, index) => {
    const li = document.createElement('li');
    li.className = `arena-result-row${p.id === online.selfId ? ' is-self' : ''}`;
    const rank = document.createElement('span');
    rank.className = 'arena-result-rank';
    rank.textContent = String(index + 1);
    const dot = document.createElement('span');
    dot.className = 'arena-result-dot';
    dot.style.setProperty('--player-color', paletteFor(p.color).shirt);
    const name = document.createElement('span');
    name.className = 'arena-result-name';
    name.textContent = `${p.name}${p.id === online.selfId ? '（你）' : ''}`;
    const meta = document.createElement('span');
    meta.className = 'arena-result-meta';
    meta.textContent = `距离 ${fmt(p.distance)} m · 生命 ${p.lives}/${room.maxLives}${p.connected ? '' : ' · 离线'}`;
    const coins = document.createElement('span');
    coins.className = 'arena-result-score';
    coins.textContent = fmt(p.coins);
    li.append(rank, dot, name, meta, coins);
    arenaResultList.append(li);
  });
  refreshLobbyControls();
}

function getArenaElapsedSeconds() {
  const room = online.room;
  if (!room || room.startAt === null) return 0;
  const now = online.client?.serverNow() ?? Date.now();
  const end = room.status === 'results' && room.endedAt !== null ? room.endedAt : now;
  return Math.max(0, end - room.startAt) / 1000;
}

function sendArenaProgress() {
  if (!online.client || !online.room || online.room.status !== 'racing') return;
  online.client.sendProgress({
    coins: G.coins,
    distance: Number(G.s.toFixed(2)),
    lives: G.lives,
    eliminated: G.eliminated,
    lane: G.targetLane,
    y: Number(G.y.toFixed(3)),
    sliding: G.slideT > 0 && G.grounded && G.alive,
    alive: G.alive,
    boost: Number(G.boostT.toFixed(2)),
  });
}

function prepareArenaRound(room) {
  online.roundSeed = room.seed;
  online.lastCountdown = null;
  online.lastProgressSent = 0;
  online.busy = false;
  online.lastEventId = 0;
  online.lastLinkEffectAt = 0;
  online.linkCooldownUntil = 0;
  online.lastZoneEvent = -1;
  arenaEventsEl.replaceChildren();
  arenaElapsed = 0;
  clearSpectate();
  const me = room.players.find((p) => p.id === online.selfId);
  resetRunState(room.seed, me?.lane ?? 0);
  G.lives = room.maxLives ?? ARENA_LIVES;
  online.bumpCooldowns.clear();
  if (me) runner.setColors(paletteFor(me.color));
  prepareRemoteRunners(room);
  updateRemoteStates(room);
  clearTimeout(hintTimer);
  hintEl.classList.add('hidden');
  titleScreen.classList.add('hidden');
  lobbyScreen.classList.add('hidden');
  overScreen.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  arenaResultScreen.classList.add('hidden');
  hud.classList.add('hidden');
  arenaPanel.classList.add('hidden');
  arenaOutEl.classList.add('hidden');
  livesPill.classList.remove('hidden');
  arenaCountdown.classList.remove('hidden');
  arenaCountdownNum.textContent = '3';
  remoteLabels.classList.remove('hidden');
  document.body.classList.add('arena-mode');
  pauseBtn.classList.add('hidden');
  arenaTimerEl.textContent = '00:00';
  arenaMyCoinsEl.textContent = '0';
  setNotice(arenaResultNotice, '');
  setNotice(lobbyRoomNotice, '');
  mode = 'countdown';
}

function beginArenaRound(room) {
  mode = 'playing';
  online.busy = false;
  titleScreen.classList.add('hidden');
  lobbyScreen.classList.add('hidden');
  overScreen.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  arenaResultScreen.classList.add('hidden');
  arenaCountdown.classList.add('hidden');
  hud.classList.remove('hidden');
  arenaPanel.classList.remove('hidden');
  arenaOutEl.classList.add('hidden');
  livesPill.classList.remove('hidden');
  clearTimeout(hintTimer);
  hintEl.classList.remove('hidden', 'fade');
  hintTimer = setTimeout(() => hintEl.classList.add('fade'), 7000);
  audio.ensure();
  audio.start();
  audio.setMusicMode('play');
  arenaElapsed = getArenaElapsedSeconds();
  updateArenaHud(room);
}

function finishArenaRound(room) {
  const first = mode !== 'results';
  mode = 'results';
  clearSpectate();
  online.busy = false;
  arenaElapsed = getArenaElapsedSeconds();
  arenaCountdown.classList.add('hidden');
  lobbyScreen.classList.add('hidden');
  hud.classList.add('hidden');
  arenaPanel.classList.add('hidden');
  arenaOutEl.classList.add('hidden');
  livesPill.classList.add('hidden');
  remoteLabels.classList.add('hidden');
  renderArenaResults(room);
  arenaResultScreen.classList.remove('hidden');
  audio.setMusicMode('results');
  if (first) audio.record();
}

function handleIncomingRoom(room) {
  if (!online.selfId || !room.players.some((p) => p.id === online.selfId)) return;
  online.room = room;
  online.busy = false;
  online.lanUrls = Array.isArray(online.client?.lanUrls) ? [...online.client.lanUrls] : online.lanUrls;
  online.lastRoomCode = room.code;

  if (room.status === 'racing') {
    for (const event of room.events || []) handleArenaEvent(event);
    handleLinkEffect(room.linkEffect);
  }

  if (room.status === 'lobby') {
    if (mode !== 'lobby') return;
    renderLobby(room);
    return;
  }

  if (room.status === 'countdown') {
    if (online.roundSeed !== room.seed) prepareArenaRound(room);
    else updateRemoteStates(room);
    return;
  }

  if (room.status === 'racing') {
    if (online.roundSeed !== room.seed) prepareArenaRound(room);
    updateRemoteStates(room);
    if (mode !== 'playing') beginArenaRound(room);
    updateArenaHud(room);
    refreshSpectate();
    return;
  }

  if (room.status === 'results') {
    if (online.roundSeed !== room.seed) prepareArenaRound(room);
    updateRemoteStates(room);
    finishArenaRound(room);
  }
}

function clearRemoteRunners() {
  for (const r of online.remotes.values()) {
    r.runner.dispose();
    r.label.remove();
  }
  online.remotes.clear();
  remoteLabels.replaceChildren();
}

function prepareRemoteRunners(room) {
  clearRemoteRunners();
  room.players.forEach((p, index) => {
    if (p.id === online.selfId) return;
    const pal = paletteFor(p.color);
    const remote = new Runner(scene, pal);
    const label = document.createElement('div');
    label.className = 'remote-label';
    label.style.setProperty('--player-color', pal.shirt);
    const dot = document.createElement('span');
    dot.className = 'remote-label-dot';
    const labelName = document.createElement('span');
    labelName.className = 'remote-label-name';
    labelName.textContent = p.name;
    const labelStatus = document.createElement('span');
    labelStatus.className = 'remote-label-status';
    label.append(dot, labelName, labelStatus);
    remoteLabels.append(label);
    online.remotes.set(p.id, {
      id: p.id,
      name: p.name,
      color: p.color,
      order: index,
      runner: remote,
      label,
      labelName,
      labelStatus,
      distanceTarget: p.distance,
      distance: p.distance,
      laneTarget: p.lane,
      laneValue: p.lane,
      yTarget: p.y,
      y: p.y,
      offset: 0,
      desiredOffset: 0,
      bumpKick: 0,
      heading: 0,
      sliding: p.sliding,
      alive: p.alive,
      boost: p.boost ?? 0,
      lives: p.lives,
      eliminated: p.eliminated,
      connected: p.connected,
      _status: '__unset__',
    });
  });
}

function updateRemoteStates(room) {
  for (const p of room.players) {
    if (p.id === online.selfId) continue;
    const r = online.remotes.get(p.id);
    if (!r) continue;
    r.name = p.name;
    r.color = p.color;
    r.distanceTarget = p.distance;
    r.laneTarget = p.lane;
    r.yTarget = p.y;
    r.sliding = p.sliding;
    r.alive = p.alive;
    r.boost = p.boost ?? 0;
    r.lives = p.lives;
    r.eliminated = p.eliminated;
    r.connected = p.connected;
    if (r.labelName.textContent !== p.name) r.labelName.textContent = p.name;
    r.label.style.setProperty('--player-color', paletteFor(p.color).shirt);
    const status = !p.connected ? '离线' : p.eliminated ? '已出局' : !p.alive ? '倒地中' : '';
    if (r._status !== status) {
      r._status = status;
      r.labelStatus.textContent = status;
      r.label.classList.toggle('is-down', p.connected && !p.eliminated && !p.alive);
      r.label.classList.toggle('is-out', p.eliminated);
      r.label.classList.toggle('is-offline', !p.connected);
    }
  }
}

/**
 * Remote players are cosmetic ghosts on their own independent progress.
 * Their metres come from their own snapshots; we interpolate and only draw
 * them inside the section range generated for the local runner. A small
 * cosmetic lateral offset is used only when runners are actually neck-and-neck
 * in the same lane, so tied players do not stack on top of each other.
 */
function updateRemoteRunners(dt, moving) {
  if (online.remotes.size === 0 || online.roundSeed === null) return;

  for (const r of online.remotes.values()) {
    r.distance += (r.distanceTarget - r.distance) * (1 - Math.exp(-dt * 18));
    r.laneValue = damp(r.laneValue, r.laneTarget, 18, dt);
    r.y += (r.yTarget - r.y) * (1 - Math.exp(-dt * 22));
  }

  const groups = new Map([
    [-1, []],
    [0, []],
    [1, []],
  ]);
  const watched = spectatorView();
  const compareS = watched ? watched.s : G.s;
  for (const r of online.remotes.values()) {
    // Keep the spectated runner centred instead of applying the cosmetic
    // neck-and-neck offset that is used for ordinary ghost teammates.
    if (watched && r.id === watched.id) {
      r.desiredOffset = 0;
      continue;
    }
    if (Math.abs(r.distance - compareS) > 2.5) {
      r.desiredOffset = 0;
      continue;
    }
    const lane = Math.round(r.laneTarget);
    if (groups.has(lane)) groups.get(lane).push(r);
  }
  const localLane = watched ? Math.round(watched.lane) : G.targetLane;
  for (const [lane, arr] of groups) {
    arr.sort((a, b) => a.order - b.order);
    const n = arr.length;
    if (!n) continue;
    let offsets;
    if (lane === localLane) {
      if (n === 1) offsets = [0.68];
      else if (n === 2) offsets = [-0.68, 0.68];
      else offsets = [-0.68, 0.68, -0.34, 0.34, -0.88, 0.88, -0.12].slice(0, n);
    } else if (n === 1) {
      offsets = [0];
    } else {
      const span = Math.min(0.72, (n - 1) * 0.36);
      offsets = arr.map((_, i) => -span + (2 * span * i) / (n - 1));
    }
    arr.forEach((r, i) => {
      r.desiredOffset = offsets[i];
    });
  }

  camera.updateMatrixWorld();
  const firstS = world.sections[0]?.startS ?? 0;
  const tailS = world.tail?.s ?? 0;
  for (const r of online.remotes.values()) {
    r.bumpKick *= Math.exp(-dt * 8);
    if (Math.abs(r.bumpKick) < 0.001) r.bumpKick = 0;
    const targetOffset = r.desiredOffset + r.bumpKick;
    r.offset += (targetOffset - r.offset) * (1 - Math.exp(-dt * 14));
    const inGeneratedTrack = r.distance >= firstS && r.distance <= tailS - 10;
    r.runner.root.visible = inGeneratedTrack;
    if (!inGeneratedTrack) {
      r.label.classList.add('label-hidden');
      continue;
    }

    world.lanePointAt(r.distance, r.laneValue + r.offset / LANE_WIDTH, remotePos);
    r.heading +=
      angleDelta(r.heading, pathHeadingAt(r.distance, r.laneValue)) * (1 - Math.exp(-dt * 14));
    r.runner.root.position.set(remotePos.x, r.y, remotePos.z);
    r.runner.root.rotation.y = -r.heading;
    const stunned = r.connected && !r.eliminated && !r.alive;
    r.runner.setGhost(!r.connected || stunned);
    r.runner.setShield(false);
    r.runner.setBoost(r.boost > 0 && r.connected && !r.eliminated);
    r.runner.update(dt, {
      speed: speedAtDistance(r.distance) * boostMultiplier(r.boost),
      grounded: r.y <= 0.01,
      sliding: r.sliding && r.alive && r.connected,
      lean: r.laneTarget - r.laneValue,
      moving: moving && r.alive && r.connected && !r.eliminated,
      dead: !r.alive,
    });

    remoteAnchor.set(remotePos.x, r.y + 2.55, remotePos.z);
    remoteAnchor.project(camera);
    const sx = (remoteAnchor.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-remoteAnchor.y * 0.5 + 0.5) * window.innerHeight;
    const visible =
      remoteAnchor.z > -1 &&
      remoteAnchor.z < 1 &&
      sx > -30 &&
      sx < window.innerWidth + 30 &&
      sy > 0 &&
      sy < window.innerHeight + 60;
    r.label.classList.toggle('label-hidden', !visible);
    if (visible) {
      r.label.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
    }
  }
}

function updateArenaCountdown(dt) {
  arenaElapsed = 0;
  G.s = 0;
  G.speed = START_SPEED;
  G.laneValue = damp(G.laneValue, G.targetLane, 18, dt);
  runner.root.position.set(renderPos.x, 0, renderPos.z);
  runner.update(dt, {
    speed: START_SPEED,
    grounded: true,
    sliding: false,
    lean: 0,
    moving: false,
    dead: false,
  });
  runner.setShield(false);
  const room = online.room;
  if (!room || room.startAt === null) return;
  const stillMs = room.startAt - (online.client?.serverNow() ?? Date.now());
  const count = Math.max(1, Math.min(99, Math.ceil(stillMs / 1000)));
  if (count !== online.lastCountdown) {
    online.lastCountdown = count;
    arenaCountdownNum.textContent = String(count);
    arenaCountdownNum.style.animation = 'none';
    void arenaCountdownNum.offsetWidth;
    arenaCountdownNum.style.animation = '';
  }
}

function updateArenaPlaying(dt) {
  arenaElapsed = getArenaElapsedSeconds();

  // Eliminated players watch a still-running teammate. Their own s stays
  // frozen; only the camera-side world is generated around the watched s.
  const watched = spectatorView();
  if (watched) {
    world.ensureAhead(watched.s, 190);
    tickTimers(dt);
    const removed = world.cleanup(watched.s);
    if (removed) G.secIndex = Math.max(0, G.secIndex - removed);
    runner.root.visible = false;
    checkZone(watched.s);
    updateHud();
    const stamp = performance.now();
    if (stamp - online.lastProgressSent >= 120) {
      online.lastProgressSent = stamp;
      sendArenaProgress();
    }
    return;
  }
  runner.root.visible = true;

  G.speed = currentSpeed();
  world.ensureAhead(G.s, 190);

  // First hit: freeze this runner in place for a short recovery, then let
  // them continue from their own metre. Second hit (eliminated) never resumes.
  if (!G.alive && !G.eliminated) {
    G.downT = Math.max(0, G.downT - dt);
    if (G.downT === 0) {
      G.alive = true;
      G.invuln = Math.max(G.invuln, ARENA_RESPAWN_INVULN);
      runner.setGhost(false);
      showToast('重新起身 · 短暂无敌');
      audio.powerup();
    }
  }

  if (G.alive && !G.eliminated) {
    // Individual progress: every runner integrates its own distance locally.
    G.s += G.speed * dt;
    applyBumpInteraction(dt);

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

    tickTimers(dt);
    handleEntities();
    if (mode !== 'playing') return;
    updateCrumble(arenaElapsed);
    if (mode !== 'playing') return;
    checkZone(G.s);
  } else {
    // Stunned runners do not advance their own distance, but power-up timers
    // and streak decay should still elapse normally.
    G.slideT = 0;
    G.slideQueued = false;
    tickTimers(dt);
  }

  let guard = 0;
  while (guard++ < 8) {
    const sec = world.sections[G.secIndex];
    if (!sec || G.s < sec.endS) break;
    G.secIndex++;
  }
  const sec = world.sections[G.secIndex];
  if (!sec) return;

  G.laneValue = damp(G.laneValue, G.targetLane, G.bumpT > 0 ? 28 : 18, dt);
  if (Math.abs(G.laneValue - G.targetLane) < 0.003) G.laneValue = G.targetLane;

  const removed = world.cleanup(G.s);
  if (removed) G.secIndex = Math.max(0, G.secIndex - removed);
  if (G.nextEntity > 500) {
    world.entities.splice(0, G.nextEntity);
    G.nextEntity = 0;
  }

  world.lanePointAt(G.s, G.laneValue, pathPos);
  renderPos.x = damp(renderPos.x, pathPos.x, 30, dt);
  renderPos.z = damp(renderPos.z, pathPos.z, 30, dt);

  runner.root.position.set(renderPos.x, G.y, renderPos.z);
  runnerHeading +=
    angleDelta(runnerHeading, pathHeadingAt(G.s, G.laneValue)) * (1 - Math.exp(-dt * 14));
  runner.root.rotation.y = -runnerHeading;
  runner.update(dt, {
    speed: G.speed,
    grounded: G.grounded,
    sliding: G.slideT > 0 && G.grounded && G.alive,
    lean: G.targetLane - G.laneValue,
    moving: G.alive && !G.eliminated,
    dead: !G.alive,
  });
  runner.setShield(G.alive && G.shieldT > 0);
  runner.setBoost(G.alive && G.boostT > 0);
  updateHud();

  const stamp = performance.now();
  if (stamp - online.lastProgressSent >= 60) {
    online.lastProgressSent = stamp;
    sendArenaProgress();
  }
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

  const watched = spectatorView();
  const viewX = watched ? watched.x : renderPos.x;
  const viewZ = watched ? watched.z : renderPos.z;
  const viewY = watched ? watched.y : G.y;
  const viewS = watched ? watched.s : G.s;
  const viewLane = watched ? watched.lane : G.laneValue;
  const viewSpeed = watched ? watched.speed : G.speed;
  applyTheme(viewS);
  audio.setMusicSpeed(viewSpeed, G.boostT > 0);

  // a warm pool of light from the nearest brazier follows the viewed runner
  let nearestTorch = Infinity;
  for (const s of world.sections) {
    for (const f of s.flames) {
      f.sprite.getWorldPosition(torchPos);
      const dx = torchPos.x - viewX;
      const dz = torchPos.z - viewZ;
      const d2 = dx * dx + dz * dz;
      if (d2 < nearestTorch) {
        nearestTorch = d2;
        torchLight.position.copy(torchPos);
      }
    }
  }
  torchLight.position.y -= 0.25;
  torchLight.intensity = 24 + Math.sin(time * 17) * 3.5 + Math.sin(time * 29 + 1) * 2;

  if (mode === 'title' || mode === 'lobby') {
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

  if (mode === 'paused' || mode === 'gameover' || mode === 'results') return;

  audio.setMusicMode(
    online.spectate.active ? 'spectate' : G.boostT > 0 ? 'boost' : 'play',
  );

  if (!world.sectionAt(viewS)) return;

  camHeading +=
    angleDelta(camHeading, pathHeadingAt(viewS, viewLane)) *
    (1 - Math.exp(-dt * 8.5));
  const fx = Math.sin(camHeading);
  const fz = -Math.cos(camHeading);

  desiredCam.set(viewX - fx * 8.8, 4.15 + viewY * 0.36, viewZ - fz * 8.8);
  camera.position.lerp(desiredCam, 1 - Math.exp(-dt * 10));

  world.lanePointAt(viewS + 7, viewLane, v1);
  v1.y += 1.35;
  camLook.lerp(v1, 1 - Math.exp(-dt * 10));
  camera.lookAt(camLook);

  const targetFov =
    baseFov() + 7 * clamp((viewSpeed - START_SPEED) / (MAX_SPEED - START_SPEED), 0, 1);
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

  // the key light and its shadow frustum follow the viewed runner
  sunLight.position.set(viewX + 16, 24, viewZ + 10);
  sunLight.target.position.set(viewX, 0, viewZ);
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
  if (online.roundSeed !== null) return;
  if (mode === 'playing') {
    mode = 'paused';
    pauseScreen.classList.remove('hidden');
    audio.setMusicMode('spectate');
  } else if (mode === 'paused') {
    mode = 'playing';
    pauseScreen.classList.add('hidden');
    audio.setMusicMode('play');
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

  if (mode === 'lobby') {
    if (
      (code === 'Enter' || code === 'Space') &&
      !lobbyRoom.classList.contains('hidden') &&
      online.room?.hostId === online.selfId &&
      document.activeElement?.tagName !== 'BUTTON'
    ) {
      e.preventDefault();
      requestStartArena();
    }
    return;
  }
  if (mode === 'results') {
    if (
      (code === 'Enter' || code === 'Space') &&
      online.room?.hostId === online.selfId &&
      document.activeElement?.tagName !== 'BUTTON'
    ) {
      e.preventDefault();
      requestRematch();
    }
    return;
  }
  if (mode === 'countdown') return;

  if (mode === 'playing' && online.spectate.active) {
    if (code === 'ArrowLeft' || code === 'KeyA' || code === 'KeyQ' || (code === 'Tab' && e.shiftKey)) {
      e.preventDefault();
      cycleSpectate(-1);
      return;
    }
    if (code === 'ArrowRight' || code === 'KeyD' || code === 'KeyE' || code === 'Tab') {
      e.preventDefault();
      cycleSpectate(1);
      return;
    }
  }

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
  if (mode === 'playing' && online.roundSeed !== null) {
    if (code === 'KeyP' || code === 'Escape') {
      e.preventDefault();
      return;
    }
  } else if (code === 'KeyP' || code === 'Escape') {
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
  if (online.spectate.active) {
    if (Math.abs(dx) > Math.abs(dy)) cycleSpectate(dx > 0 ? 1 : -1);
    return;
  }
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
$('arenaBtn').addEventListener('click', (e) => {
  e.currentTarget.blur();
  openOnlineLobby();
});
$('lobbyBackBtn').addEventListener('click', () => leaveOnline());
$('createRoomBtn').addEventListener('click', () => submitLobbyForm('create'));
$('joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  submitLobbyForm('join');
});
roomCodeInput.addEventListener('input', () => {
  const clean = sanitizeRoomCode(roomCodeInput.value);
  if (roomCodeInput.value !== clean) roomCodeInput.value = clean;
});
startArenaBtn.addEventListener('click', (e) => {
  e.currentTarget.blur();
  requestStartArena();
});
arenaRematchBtn.addEventListener('click', (e) => {
  e.currentTarget.blur();
  requestRematch();
});
$('arenaLeaveBtn').addEventListener('click', () => leaveOnline());
arenaSideLeaveBtn.addEventListener('click', (e) => {
  e.currentTarget.blur();
  leaveOnline();
});
spectatePrevBtn.addEventListener('click', (e) => {
  e.currentTarget.blur();
  cycleSpectate(-1);
});
spectateNextBtn.addEventListener('click', (e) => {
  e.currentTarget.blur();
  cycleSpectate(1);
});
arenaLinkBtn.addEventListener('click', (e) => {
  e.currentTarget.blur();
  requestLink('coinRain');
});
arenaRescueBtn.addEventListener('click', (e) => {
  e.currentTarget.blur();
  requestLink('rescue');
});
lobbyLivesOptions.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-lives]');
  if (!btn) return;
  btn.blur();
  requestSetLives(Number(btn.dataset.lives));
});
copyInviteBtn.addEventListener('click', async (e) => {
  e.currentTarget.blur();
  let copied = false;
  try {
    await navigator.clipboard.writeText(inviteLinkInput.value);
    copied = true;
  } catch {
    inviteLinkInput.focus();
    inviteLinkInput.select();
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
  }
  copyInviteBtn.textContent = copied ? '已复制' : '请手动复制';
  setTimeout(() => {
    copyInviteBtn.textContent = '复制链接';
  }, 1600);
});
muteBtn.addEventListener('click', (e) => {
  e.currentTarget.blur();
  toggleMute();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && mode === 'playing' && online.roundSeed === null) togglePause();
});
window.addEventListener('blur', () => {
  if (mode === 'playing' && online.roundSeed === null) togglePause();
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
const invitedRoom = sanitizeRoomCode(new URLSearchParams(window.location.search).get('room') || '');
if (invitedRoom.length === 4) void openOnlineLobby({ code: invitedRoom });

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
    if (online.roundSeed !== null) updateArenaPlaying(dt);
    else updatePlaying(dt);
  } else if (mode === 'countdown') {
    updateArenaCountdown(dt);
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
  if (online.roundSeed !== null && (mode === 'countdown' || mode === 'playing')) {
    updateRemoteRunners(dt, mode === 'playing');
  }
  world.update(online.roundSeed !== null ? arenaElapsed : time);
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
  /** Debug/test hook: trigger the normal hit path (solo game over / arena life loss). */
  knockdown(reason = 'low') {
    die(reason);
  },
  /** Debug/test hook: grant the invincible speed burst without hunting a pickup. */
  giveBoost() {
    collectPowerup({ kind: 'powerup', power: 'boost', collected: false, mesh: { visible: true } });
  },
  /** Debug/test hook: grant any power-up without hunting a pickup. */
  givePower(type) {
    collectPowerup({ kind: 'powerup', power: type, collected: false, mesh: { visible: true } });
  },
  get zone() {
    return themeAtDistance(G.s).name;
  },
  get audio() {
    return audio;
  },
  get arena() {
    const room = online.room;
    return {
      selfId: online.selfId,
      roundSeed: online.roundSeed,
      connected: !!online.client?.connected,
      clockOffset: online.client?.clockOffset ?? 0,
      elapsed: arenaElapsed,
      alive: G.alive,
      downT: G.downT,
      lives: G.lives,
      eliminated: G.eliminated,
      boostT: G.boostT,
      invuln: G.invuln,
      bumpT: G.bumpT,
      bumpToLane: G.bumpToLane,
      bumpSlowT: G.bumpSlowT,
      spectating: online.spectate.active,
      spectateTargetId: online.spectate.targetId,
      spectateTargetName: spectateNameEl.textContent,
      localShirt: `#${runner._colorSlots.shirt.color.getHexString()}`,
      room: room
        ? {
            code: room.code,
            status: room.status,
            hostId: room.hostId,
            seed: room.seed,
            startAt: room.startAt,
            endedAt: room.endedAt,
            elapsedMs: room.elapsedMs,
            maxLives: room.maxLives,
            round: room.round,
            players: room.players.map((p) => ({ ...p })),
          }
        : null,
      remotes: [...online.remotes.values()].map((r) => ({
        id: r.id,
        name: r.name,
        color: r.color,
        distance: r.distance,
        distanceTarget: r.distanceTarget,
        lane: r.laneTarget,
        offset: r.offset,
        bumpKick: r.bumpKick,
        alive: r.alive,
        lives: r.lives,
        eliminated: r.eliminated,
        connected: r.connected,
        boost: r.boost,
        boosting: r.runner._boost,
        ghost: r.runner._ghost,
        shirt: `#${r.runner._colorSlots.shirt.color.getHexString()}`,
        x: r.runner.root.position.x,
        y: r.runner.root.position.y,
        z: r.runner.root.position.z,
        label: r.labelName.textContent,
        labelStatus: r.labelStatus.textContent,
        labelHidden: r.label.classList.contains('label-hidden'),
      })),
      visibleLabels: remoteLabels.querySelectorAll('.remote-label:not(.label-hidden)').length,
    };
  },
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
