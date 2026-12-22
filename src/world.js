import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  LANE_WIDTH,
  ROAD_WIDTH,
  CRUMBLE_LENGTH,
  clamp,
  speedAtDistance,
  normalizeAngle,
} from './config.js';
import { makeStoneTexture, makeWoodTexture, makeGlowTexture, makeGroundTexture } from './textures.js';
import { mulberry32 } from './rng.js';

const ALL_LANES = [-1, 0, 1];
const TEMPLATE_SEED = 0x51ed270b;

/**
 * Generates the endless path: track sections, set dressing, coins and hazards.
 * All section meshes live in a local frame where forward is -Z.
 */
export class World {
  constructor(scene) {
    this.root = new THREE.Group();
    this.root.name = 'world';
    scene.add(this.root);

    this.tex = {
      stone: makeStoneTexture(),
      wood: makeWoodTexture(),
      glow: makeGlowTexture(),
      ground: makeGroundTexture(),
    };
    this.tex.ground.repeat.set(34, 17);
    // Decorative templates use a fixed seed; every round re-seeds the RNG
    // below so the same room seed builds the same course on every PC.
    this.setSeed(TEMPLATE_SEED);
    this._makeMaterials();
    this._makeGeometries();
    this._makeTemplates();

    this.sections = [];
    this.entities = [];
    this.tail = null;
    this.reset();
  }

  setSeed(seed) {
    this.seed = seed == null ? null : seed >>> 0;
    this._rng = this.seed == null ? Math.random : mulberry32(this.seed);
  }

  random() {
    return this._rng();
  }

  rand(a, b) {
    return a + this._rng() * (b - a);
  }

  randInt(a, b) {
    return Math.floor(this.rand(a, b + 1));
  }

  pick(arr) {
    return arr[Math.floor(this._rng() * arr.length)];
  }

  _makeMaterials() {
    this.mats = {
      floor: new THREE.MeshStandardMaterial({ map: this.tex.stone, roughness: 0.96, metalness: 0 }),
      ground: new THREE.MeshStandardMaterial({
        map: this.tex.ground,
        color: '#9ba795',
        roughness: 1,
      }),
      curb: new THREE.MeshStandardMaterial({ color: '#6b5c46', roughness: 0.95 }),
      inlay: new THREE.MeshStandardMaterial({
        color: '#b88c47',
        roughness: 0.5,
        metalness: 0.35,
        emissive: '#3d2a10',
        emissiveIntensity: 0.7,
      }),
      wood: new THREE.MeshStandardMaterial({ map: this.tex.wood, roughness: 0.9 }),
      woodDark: new THREE.MeshStandardMaterial({ color: '#3f2a1b', roughness: 0.95 }),
      stone: new THREE.MeshStandardMaterial({ color: '#7e7361', roughness: 0.95, flatShading: true }),
      stoneDark: new THREE.MeshStandardMaterial({ color: '#514739', roughness: 0.95, flatShading: true }),
      stoneMoss: new THREE.MeshStandardMaterial({ color: '#56633d', roughness: 1, flatShading: true }),
      gold: new THREE.MeshStandardMaterial({
        color: '#f2b43c',
        roughness: 0.32,
        metalness: 0.65,
        emissive: '#7a4b0b',
        emissiveIntensity: 0.55,
      }),
      leafA: new THREE.MeshStandardMaterial({ color: '#2d6a3a', roughness: 0.9, flatShading: true }),
      leafB: new THREE.MeshStandardMaterial({ color: '#3f8248', roughness: 0.9, flatShading: true }),
      leafC: new THREE.MeshStandardMaterial({ color: '#1f4c35', roughness: 0.9, flatShading: true }),
      trunk: new THREE.MeshStandardMaterial({ color: '#4a3423', roughness: 1, flatShading: true }),
      rune: new THREE.MeshBasicMaterial({ color: '#ffc65c' }),
      vine: new THREE.MeshStandardMaterial({ color: '#3c6b3a', roughness: 0.95, flatShading: true }),
      magnet: new THREE.MeshStandardMaterial({
        color: '#e2574c',
        roughness: 0.4,
        metalness: 0.4,
        emissive: '#5c1410',
        emissiveIntensity: 0.8,
      }),
      shieldGem: new THREE.MeshStandardMaterial({
        color: '#6ac8ff',
        roughness: 0.25,
        metalness: 0.4,
        emissive: '#164e6e',
        emissiveIntensity: 0.9,
      }),
      boostGem: new THREE.MeshStandardMaterial({
        color: '#ffd25e',
        roughness: 0.22,
        metalness: 0.45,
        emissive: '#ff7218',
        emissiveIntensity: 1.3,
        flatShading: true,
      }),
      doubleGem: new THREE.MeshStandardMaterial({
        color: '#d39aff',
        roughness: 0.24,
        metalness: 0.4,
        emissive: '#6a28ad',
        emissiveIntensity: 1.1,
        flatShading: true,
      }),
      jumpGem: new THREE.MeshStandardMaterial({
        color: '#8df2b4',
        roughness: 0.28,
        metalness: 0.35,
        emissive: '#1a7a46',
        emissiveIntensity: 1.0,
        flatShading: true,
      }),
      slowGem: new THREE.MeshStandardMaterial({
        color: '#86e6ff',
        roughness: 0.2,
        metalness: 0.4,
        emissive: '#186a8c',
        emissiveIntensity: 1.1,
        flatShading: true,
      }),
      crumbleSlab: new THREE.MeshStandardMaterial({
        color: '#9b805d',
        roughness: 0.94,
        flatShading: true,
      }),
      crumbleCrack: new THREE.MeshBasicMaterial({ color: '#ffb057' }),
      grass: new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 1,
        flatShading: true,
        side: THREE.DoubleSide,
      }),
      pit: new THREE.MeshStandardMaterial({ color: '#14110d', roughness: 0.96 }),
      spike: new THREE.MeshStandardMaterial({
        color: '#b7c0c3',
        roughness: 0.36,
        metalness: 0.68,
        emissive: '#1a1d20',
        emissiveIntensity: 0.6,
        flatShading: true,
      }),
      swingMetal: new THREE.MeshStandardMaterial({
        color: '#c9964f',
        roughness: 0.33,
        metalness: 0.62,
        emissive: '#38230c',
        emissiveIntensity: 0.55,
        flatShading: true,
      }),
      chain: new THREE.MeshStandardMaterial({
        color: '#5d5348',
        roughness: 0.58,
        metalness: 0.45,
        flatShading: true,
      }),
      banner: new THREE.MeshStandardMaterial({
        color: '#8f3026',
        roughness: 0.92,
        emissive: '#2c0906',
        emissiveIntensity: 0.8,
      }),
    };
  }

  _makeGeometries() {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const taper = new THREE.CylinderGeometry(0.72, 1, 1, 8);
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 10);
    const flat = new THREE.PlaneGeometry(1, 1);
    flat.rotateX(-Math.PI / 2);
    const torus = new THREE.TorusGeometry(0.32, 0.1, 8, 20);
    const coinCore = new THREE.CylinderGeometry(0.2, 0.2, 0.05, 16);
    coinCore.rotateX(Math.PI / 2);
    this.geos = {
      box,
      taper,
      cyl,
      flat,
      torus,
      coinCore,
      ico: new THREE.IcosahedronGeometry(1, 0),
      sphere: new THREE.SphereGeometry(1, 10, 8),
      cone: new THREE.ConeGeometry(1, 1, 6),
    };
    const tuft = new THREE.ConeGeometry(0.14, 1, 5, 1, true);
    tuft.translate(0, 0.5, 0);
    this.geos.tuft = tuft;
  }

  _makeTemplates() {
    const g = this.geos;
    const m = this.mats;
    const add = (parent, geo, material, sx, sy, sz, x, y, z) => {
      const mesh = new THREE.Mesh(geo, material);
      mesh.scale.set(sx, sy, sz);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // --- palm ---
    const palm = new THREE.Group();
    add(palm, g.taper, m.trunk, 0.26, 5.4, 0.26, 0, 2.7, 0);
    for (let i = 0; i < 7; i++) {
      const pivot = new THREE.Group();
      pivot.position.set(0, 5.25, 0);
      pivot.rotation.y = (i / 7) * Math.PI * 2 + this.rand(-0.2, 0.2);
      const leaf = add(pivot, g.sphere, i % 2 ? m.leafB : m.leafA, 1.7, 0.13, 0.44, 1.0, 0, 0);
      leaf.rotation.z = -0.28;
      palm.add(pivot);
    }
    this.templates = [palm];

    // --- broadleaf tree ---
    const broad = new THREE.Group();
    add(broad, g.taper, m.trunk, 0.3, 4.0, 0.3, 0, 2.0, 0);
    add(broad, g.ico, m.leafC, 1.7, 1.25, 1.7, 0, 4.7, 0);
    add(broad, g.ico, m.leafA, 1.25, 0.95, 1.2, 0.85, 4.15, 0.5);
    add(broad, g.ico, m.leafB, 1.1, 0.85, 1.05, -0.8, 4.3, -0.35);
    add(broad, g.ico, m.leafC, 0.95, 0.8, 0.95, 0.1, 5.45, -0.3);
    this.templates.push(broad);

    // --- fern bush ---
    const bush = new THREE.Group();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const leaf = add(
        bush,
        g.cone,
        i % 2 ? m.leafB : m.leafA,
        this.rand(0.35, 0.5),
        this.rand(1.0, 1.7),
        this.rand(0.35, 0.5),
        Math.cos(a) * 0.33,
        this.rand(0.5, 0.8),
        Math.sin(a) * 0.33,
      );
      leaf.rotation.z = Math.cos(a) * 0.35;
      leaf.rotation.x = -Math.sin(a) * 0.35;
    }
    this.templates.push(bush);

    // --- mossy boulder / ruin ---
    const ruin = new THREE.Group();
    add(ruin, g.ico, m.stone, 1.15, 0.8, 1.0, 0, 0.55, 0);
    add(ruin, g.box, m.stoneDark, 1.2, 0.35, 0.7, 0.55, 1.0, 0.1).rotation.y = 0.4;
    add(ruin, g.ico, m.stoneMoss, 0.6, 0.28, 0.55, -0.35, 1.14, 0.1);
    this.templates.push(ruin);
  }

  /** Pass the room's shared seed for an arena round, or null for a fresh solo run. */
  reset(seed = null) {
    this.setSeed(seed);
    for (const sec of this.sections) {
      this.root.remove(sec.group);
      for (const geo of sec.disposable) geo.dispose();
    }
    this.sections.length = 0;
    this.entities.length = 0;
    this.tail = {
      s: 0,
      index: 0,
      heading: 0,
      start: new THREE.Vector3(0, 0, 0),
    };
    this.lastTurns = [];
    this.generateNext();
  }

  _chooseTurn(heading) {
    const recent = this.lastTurns.slice(-2);
    let turn;
    if (heading > 1.15) turn = -1;
    else if (heading < -1.15) turn = 1;
    else if (heading > 0.35) turn = this._rng() < 0.64 ? -1 : 1;
    else if (heading < -0.35) turn = this._rng() < 0.64 ? 1 : -1;
    else turn = this._rng() < 0.5 ? 1 : -1;

    if (recent.length === 2 && recent[0] === turn && recent[1] === turn) turn = -turn;
    return turn;
  }

  generateNext() {
    const tail = this.tail;
    const index = tail.index;
    // Vary the rhythm: short, medium and long corridors, never the same
    // size twice in a row. (Every section ends in a corner now — no straights.)
    let length = 64;
    if (index > 0) {
      const prevLen = this.sections[this.sections.length - 1].length;
      const roll = this._rng();
      if (roll < 0.32) length = this.randInt(54, 66);
      else if (roll < 0.76) length = this.randInt(76, 92);
      else length = this.randInt(100, 122);
      if (Math.abs(length - prevLen) < 10) {
        length += length < prevLen ? 18 : -18;
      }
      length = clamp(Math.round(length), 50, 132);
    }
    const turn = this._chooseTurn(tail.heading);
    const prevTurn = index === 0 ? 0 : this.lastTurns[index - 1] || 0;
    this.lastTurns.push(turn);

    const forward = new THREE.Vector3(Math.sin(tail.heading), 0, -Math.cos(tail.heading));
    const right = new THREE.Vector3(Math.cos(tail.heading), 0, Math.sin(tail.heading));
    // the incoming frame of the corner at this section's start (for lane arcs)
    const prevHeading = normalizeAngle(tail.heading - prevTurn * (Math.PI / 2));
    const entryForward = new THREE.Vector3(Math.sin(prevHeading), 0, -Math.cos(prevHeading));
    const entryRight = new THREE.Vector3(Math.cos(prevHeading), 0, Math.sin(prevHeading));

    const group = new THREE.Group();
    group.position.copy(tail.start);
    group.rotation.y = -tail.heading;
    this.root.add(group);

    const sec = {
      index,
      startS: tail.s,
      endS: tail.s + length,
      length,
      start: tail.start.clone(),
      heading: tail.heading,
      forward,
      right,
      entryForward,
      entryRight,
      turn,
      prevTurn,
      turnDone: false,
      group,
      disposable: [],
      flames: [],
    };

    this.sections.push(sec);
    this._buildTrack(sec);
    this._decorate(sec);
    this._populate(sec);

    const nextHeading = normalizeAngle(tail.heading + turn * (Math.PI / 2));
    this.tail = {
      s: tail.s + length,
      index: index + 1,
      heading: nextHeading,
      start: tail.start.clone().addScaledVector(forward, length),
    };
    return sec;
  }

  ensureAhead(s, ahead) {
    while (this.tail.s < s + ahead) this.generateNext();
  }

  sectionAt(s) {
    for (const sec of this.sections) {
      if (s < sec.endS) return sec;
    }
    return this.sections[this.sections.length - 1];
  }

  pointAt(s, out) {
    const sec = this.sectionAt(s);
    const d = clamp(s - sec.startS, 0, sec.length);
    return out.copy(sec.start).addScaledVector(sec.forward, d);
  }

  /**
   * Position of a runner at lane offset `lane` (in lane units) and progress s.
   *
   * Outside corners this is the usual straight lane. Around a bend every lane
   * follows its own 90° arc around the inner corner (radius H - turn*lane*W),
   * so a runner in the left lane stays in the left lane through a right turn
   * without any snap to the middle. The arc spans the 2H of s centred on the
   * boundary, which matches the curved corner pad geometry.
   */
  lanePointAt(s, lane, out) {
    const sec = this.sectionAt(s);
    const H = ROAD_WIDTH / 2;
    const exit = sec.turn !== 0 && s > sec.endS - H;
    const enter = !exit && sec.prevTurn !== 0 && s < sec.startS + H;
    if (exit || enter) {
      const forward = exit ? sec.forward : sec.entryForward;
      const right = exit ? sec.right : sec.entryRight;
      const turn = exit ? sec.turn : sec.prevTurn;
      const sB = exit ? sec.endS : sec.startS;
      const t = clamp((s - (sB - H)) / (2 * H), 0, 1);
      const a0 = turn > 0 ? Math.PI : 0;
      const a = a0 + (Math.PI / 2 - a0) * t;
      const r = H - turn * lane * LANE_WIDTH;
      const u = turn * H + Math.cos(a) * r;
      const f = -H + Math.sin(a) * r;
      if (exit) out.copy(sec.start).addScaledVector(forward, sec.length);
      else out.copy(sec.start);
      return out.addScaledVector(right, u).addScaledVector(forward, f);
    }
    const d = clamp(s - sec.startS, 0, sec.length);
    return out
      .copy(sec.start)
      .addScaledVector(sec.forward, d)
      .addScaledVector(sec.right, lane * LANE_WIDTH);
  }

  /** Remove old sections and their meshes. Returns how many were shifted off the front. */
  cleanup(s) {
    let removed = 0;
    while (this.sections.length > 2 && this.sections[0].endS < s - 24) {
      const sec = this.sections.shift();
      this.root.remove(sec.group);
      for (const geo of sec.disposable) geo.dispose();
      removed++;
    }
    return removed;
  }

  // -------------------------------------------------------------- building

  _box(group, material, sx, sy, sz, x, y, z, ry = 0) {
    const mesh = new THREE.Mesh(this.geos.box, material);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  }

  _addFlame(sec, x, y, z) {
    const mat = new THREE.SpriteMaterial({
      map: this.tex.glow,
      color: 0xffb347,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      opacity: 0.9,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    const size = this.rand(1.8, 2.5);
    sprite.scale.setScalar(size);
    sec.group.add(sprite);
    sec.flames.push({ sprite, phase: this.rand(0, 10), base: size });
  }

  _buildTrack(sec) {
    const g = sec.group;
    const len = sec.length;
    const w = ROAD_WIDTH;
    const H = w / 2;
    // The last / first H metres of a section are replaced by a shared corner
    // pad (see _buildCorner) so the two roads meet without any overlap or gap.
    const insetStart = sec.prevTurn !== 0 ? H : 0;
    const insetEnd = sec.turn !== 0 ? H : 0;
    const floorLen = len - insetStart - insetEnd;
    const floorMidZ = -(insetStart + floorLen / 2);

    // dark jungle floor underneath
    const ground = new THREE.Mesh(this.geos.flat, this.mats.ground);
    ground.scale.set(360, 1, len + 90);
    ground.position.set(0, -0.44, -len / 2);
    g.add(ground);

    // stone road
    const floorGeo = new THREE.PlaneGeometry(w, floorLen, 1, 1);
    floorGeo.rotateX(-Math.PI / 2);
    const uv = floorGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(
        i,
        uv.getX(i) * (w / 3.4),
        uv.getY(i) * (floorLen / 3.4) + insetStart / 3.4,
      );
    }
    const floor = new THREE.Mesh(floorGeo, this.mats.floor);
    floor.position.set(0, 0, floorMidZ);
    floor.receiveShadow = true;
    g.add(floor);
    sec.disposable.push(floorGeo);

    // glowing inlay strips
    for (const side of [-1, 1]) {
      const strip = new THREE.Mesh(this.geos.flat, this.mats.inlay);
      strip.scale.set(0.1, 1, Math.max(0.5, floorLen - 0.4));
      strip.position.set(side * (w / 2 - 0.36), 0.015, floorMidZ);
      g.add(strip);
    }

    // curbs
    for (const side of [-1, 1]) {
      const curb = this._box(
        g,
        this.mats.curb,
        0.5,
        0.34,
        floorLen,
        side * (w / 2 + 0.3),
        0.15,
        floorMidZ,
      );
      curb.castShadow = false;
      curb.receiveShadow = true;
      // outer lip
      this._box(
        g,
        this.mats.stoneDark,
        0.58,
        0.22,
        floorLen,
        side * (w / 2 + 0.72),
        0.07,
        floorMidZ,
      ).castShadow = false;
    }

    // columns & torches (kept away from both ends so corners stay readable)
    for (let z = -(insetStart + 6.5); z > -(len - insetEnd - 6.5); z -= 10.5) {
      for (const side of [-1, 1]) {
        if (this._rng() < 0.28) continue;
        const x = side * (w / 2 + 0.98);
        const intact = this._rng() < 0.6;
        const base = this._box(g, this.mats.stoneDark, 1.0, 0.32, 1.0, x, 0.16, z);
        base.receiveShadow = true;
        if (intact) {
          const shaft = new THREE.Mesh(this.geos.cyl, this.mats.stone);
          shaft.scale.set(0.28, 2.75, 0.28);
          shaft.position.set(x, 1.68, z);
          shaft.castShadow = true;
          g.add(shaft);
          const cap = this._box(g, this.mats.stoneDark, 0.82, 0.22, 0.82, x, 3.15, z);
          cap.castShadow = true;
          // brazier bowl + flame
          const bowl = new THREE.Mesh(this.geos.cyl, this.mats.stoneDark);
          bowl.scale.set(0.32, 0.22, 0.32);
          bowl.position.set(x, 3.42, z);
          g.add(bowl);
          this._addFlame(sec, x, 3.85, z);
        } else {
          const h = this.rand(0.55, 1.5);
          const shaft = new THREE.Mesh(this.geos.cyl, this.mats.stone);
          shaft.scale.set(0.28, h, 0.28);
          shaft.position.set(x, 0.3 + h / 2, z);
          shaft.rotation.z = this.rand(-0.12, 0.12);
          shaft.castShadow = true;
          g.add(shaft);
          // mossy top
          const top = new THREE.Mesh(this.geos.ico, this.mats.stoneMoss);
          top.scale.set(0.35, 0.18, 0.35);
          top.position.set(x, 0.34 + h, z);
          g.add(top);
        }
      }
    }

    // a broken arch every now and then for silhouette interest
    if (this._rng() < 0.35 && floorLen > 26) {
      const z = floorMidZ + this.rand(-0.22, 0.22) * floorLen;
      const x = (w / 2 + 1.0) * (this._rng() < 0.5 ? -1 : 1);
      for (let i = 0; i < 4; i++) {
        this._box(
          g,
          i % 2 ? this.mats.stoneDark : this.mats.stone,
          0.65 - i * 0.08,
          0.7,
          0.8,
          x - Math.sign(x) * i * 0.36,
          0.35 + i * 0.68,
          z,
          this.rand(-0.06, 0.06),
        );
      }
    }

    if (sec.turn !== 0) this._buildCorner(sec);

    // an entry courtyard behind the start line, so the camera never sees a hole
    if (sec.index === 0) {
      const padLen = 20;
      const padGeo = new THREE.PlaneGeometry(w, padLen, 1, 1);
      padGeo.rotateX(-Math.PI / 2);
      const puv = padGeo.attributes.uv;
      for (let i = 0; i < puv.count; i++) {
        puv.setXY(i, puv.getX(i) * (w / 3.4), puv.getY(i) * (padLen / 3.4));
      }
      const padFloor = new THREE.Mesh(padGeo, this.mats.floor);
      padFloor.position.set(0, 0.002, padLen / 2);
      padFloor.receiveShadow = true;
      g.add(padFloor);
      sec.disposable.push(padGeo);

      const padGround = new THREE.Mesh(this.geos.flat, this.mats.ground);
      padGround.scale.set(360, 1, padLen + 90);
      padGround.position.set(0, -0.43, padLen / 2);
      g.add(padGround);

      for (const side of [-1, 1]) {
        this._box(g, this.mats.curb, 0.5, 0.34, padLen, side * (w / 2 + 0.3), 0.15, padLen / 2);
        this._box(g, this.mats.stoneDark, 0.58, 0.22, padLen, side * (w / 2 + 0.72), 0.07, padLen / 2);
      }

      // grand gateway at the start
      for (const side of [-1, 1]) {
        const x = side * (w / 2 + 1.05);
        this._box(g, this.mats.stoneDark, 1.3, 0.5, 1.3, x, 0.25, 3.4);
        const shaft = new THREE.Mesh(this.geos.cyl, this.mats.stone);
        shaft.scale.set(0.42, 4.3, 0.42);
        shaft.position.set(x, 2.6, 3.4);
        shaft.castShadow = true;
        g.add(shaft);
        this._box(g, this.mats.stoneDark, 1.05, 0.35, 1.05, x, 4.95, 3.4);
        this._addFlame(sec, x, 5.65, 3.4);
        // hanging banner-ish panels
        this._box(g, this.mats.banner, 0.5, 0.9, 0.06, x - side * 0.52, 4.25, 3.4);
        this._box(g, this.mats.inlay, 0.58, 0.07, 0.09, x - side * 0.52, 4.73, 3.4);
      }
      this._box(g, this.mats.stoneDark, w + 4.4, 0.55, 1.0, 0, 5.35, 3.4);
      this._box(g, this.mats.inlay, w - 0.8, 0.08, 1.04, 0, 5.2, 3.38);
    }
  }

  /**
   * A rounded corner pad that joins the incoming and outgoing roads.
   *
   * Coordinates here are (u, f): u = local x (right), f = forward along the
   * incoming road. The inner corner of the bend is (d*H, -H); the pad is a
   * 90° fan around it with radius 2H. Both adjacent floors are shortened by
   * H, so the pad's radial edges meet their floor edges EXACTLY (same UVs on
   * the incoming seam) — no overlap, no gap, no z-fighting.
   * The outer border is a curved stone curb in place of the old crossing boxes.
   */
  _buildCorner(sec) {
    const w = ROAD_WIDTH;
    const H = w / 2;
    const R = 2 * H;
    const len = sec.length;
    const d = sec.turn; // +1 = right turn, -1 = left turn
    const g = sec.group;
    const cx = d * H;
    const cf = -H;
    const a0 = d > 0 ? Math.PI : 0;
    const a1 = Math.PI / 2;
    const zOf = (f) => -len - f;
    const N = 26;

    const pos = [cx, 0, zOf(cf)];
    const uvs = [(cx + H) / 3.4, -zOf(cf) / 3.4];
    const idx = [];
    for (let i = 0; i <= N; i++) {
      const a = a0 + (a1 - a0) * (i / N);
      const u = cx + Math.cos(a) * R;
      const f = cf + Math.sin(a) * R;
      pos.push(u, 0, zOf(f));
      uvs.push((u + H) / 3.4, -zOf(f) / 3.4);
    }
    for (let i = 1; i <= N; i++) idx.push(0, i, i + 1);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    if (geo.attributes.normal.getY(0) < 0) {
      for (let i = 0; i < idx.length; i += 3) {
        const t = idx[i + 1];
        idx[i + 1] = idx[i + 2];
        idx[i + 2] = t;
      }
      geo.setIndex(idx);
      geo.computeVertexNormals();
    }
    const pad = new THREE.Mesh(geo, this.mats.floor);
    pad.receiveShadow = true;
    g.add(pad);
    sec.disposable.push(geo);

    // Curved outer curb + its lower outer lip. The overlapping short box
    // segments are merged into ONE mesh per material (instead of ~20 meshes)
    // to keep draw calls low.
    const segs = 10;
    const arcSpan = Math.PI / 2;
    const curbParts = [];
    const lipParts = [];
    const m4 = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scaleV = new THREE.Vector3();
    const posV = new THREE.Vector3();
    for (let i = 0; i < segs; i++) {
      const a = a0 + (a1 - a0) * ((i + 0.5) / segs);
      const c = Math.cos(a);
      const s = Math.sin(a);
      quat.setFromEuler(euler.set(0, a + Math.PI, 0));

      let rr = R + 0.3;
      let part = this.geos.box.clone();
      m4.compose(
        posV.set(cx + c * rr, 0.15, zOf(cf + s * rr)),
        quat,
        scaleV.set(0.5, 0.34, (arcSpan * rr * 1.08) / segs),
      );
      part.applyMatrix4(m4);
      curbParts.push(part);

      rr = R + 0.72;
      part = this.geos.box.clone();
      m4.compose(
        posV.set(cx + c * rr, 0.07, zOf(cf + s * rr)),
        quat,
        scaleV.set(0.58, 0.22, (arcSpan * rr * 1.08) / segs),
      );
      part.applyMatrix4(m4);
      lipParts.push(part);
    }
    for (const [parts, material] of [
      [curbParts, this.mats.curb],
      [lipParts, this.mats.stoneDark],
    ]) {
      const merged = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      g.add(mesh);
      sec.disposable.push(merged);
    }

    // pedestal hiding the inner corner where the two straight curbs meet
    // gold threshold bands make both pad-to-floor seams look deliberate
    this._box(g, this.mats.inlay, w - 0.9, 0.035, 0.28, 0, 0.03, -len + H);
    this._box(g, this.mats.inlay, 0.28, 0.035, w - 0.9, d * H, 0.03, -len);

    const px = d * (H + 0.52);
    const pz = -len + H + 0.52;
    this._box(g, this.mats.stoneDark, 1.08, 0.42, 1.08, px, 0.21, pz);
    this._box(g, this.mats.stone, 0.8, 0.12, 0.8, px, 0.46, pz, 0.3);
  }

  _decorate(sec) {
    const len = sec.length;
    const w = ROAD_WIDTH;
    const count = Math.round(len / 6);
    for (let i = 0; i < count; i++) {
      const side = this._rng() < 0.5 ? -1 : 1;
      const x = side * (w / 2 + this.rand(1.7, 12.5));
      const z = -this.rand(8, len - 8);
      const tpl = this.pick(this.templates);
      const obj = tpl.clone(true);
      const s = tpl === this.templates[2] ? this.rand(0.8, 1.5) : this.rand(0.85, 1.4);
      obj.position.set(x, 0, z);
      obj.rotation.y = this.rand(0, Math.PI * 2);
      obj.scale.setScalar(s);
      sec.group.add(obj);
    }

    // low bushes hugging the road edges now and then
    for (let z = -this.rand(6, 14); z > -(len - 7); z -= this.rand(8, 14)) {
      const side = this._rng() < 0.5 ? -1 : 1;
      const bush = this.templates[2].clone(true);
      bush.scale.setScalar(this.rand(0.5, 0.85));
      bush.rotation.y = this.rand(0, 6.28);
      bush.position.set(side * (w / 2 + this.rand(1.1, 1.8)), 0, z);
      sec.group.add(bush);
    }

    // grass tufts (one instanced draw call per section) make the forest floor
    // feel less like an empty plane
    const grassCount = Math.round(len * 1.15);
    const grass = new THREE.InstancedMesh(this.geos.tuft, this.mats.grass, grassCount);
    const dummy = new THREE.Object3D();
    const palette = ['#38592e', '#466c35', '#557a3e', '#648347', '#7a7c45'].map(
      (h) => new THREE.Color(h),
    );
    for (let i = 0; i < grassCount; i++) {
      const side = this._rng() < 0.5 ? -1 : 1;
      dummy.position.set(side * (w / 2 + this.rand(0.9, 14)), 0, -this.rand(3, len - 3));
      dummy.rotation.set(0, this.rand(0, Math.PI * 2), 0);
      const s = this.rand(0.5, 1.25);
      dummy.scale.set(s, s * this.rand(0.85, 1.7), s);
      dummy.updateMatrix();
      grass.setMatrixAt(i, dummy.matrix);
      grass.setColorAt(i, palette[Math.floor(this._rng() * palette.length)]);
    }
    grass.instanceMatrix.needsUpdate = true;
    if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
    grass.computeBoundingSphere();
    sec.group.add(grass);
  }

  // ------------------------------------------------------------- entities

  _coin(sec, d, lane, y, list) {
    const group = new THREE.Group();
    const ring = new THREE.Mesh(this.geos.torus, this.mats.gold);
    ring.castShadow = false;
    const core = new THREE.Mesh(this.geos.coinCore, this.mats.gold);
    group.add(ring, core);
    group.position.set(lane * LANE_WIDTH, y, -d);
    group.rotation.y = this.rand(0, Math.PI);
    sec.group.add(group);
    const e = {
      kind: 'coin',
      s: sec.startS + d,
      lane,
      y,
      mesh: group,
      collected: false,
      spin: this.rand(0, 6),
    };
    list.push(e);
    return e;
  }

  _obstacle(sec, d, type, lanes, list) {
    const group = new THREE.Group();
    let swingPivot = null;
    let swingInfo = null;
    const span = lanes.length * LANE_WIDTH - 0.35;
    // Blocks are built per lane below, so their group is always centred.
    const centerX =
      type === 'block'
        ? 0
        : lanes.length === 3
          ? 0
          : (lanes.reduce((a, b) => a + b, 0) / lanes.length) * LANE_WIDTH;
    group.position.set(centerX, 0, -d);

    if (type === 'low') {
      const log = new THREE.Mesh(this.geos.cyl, this.mats.wood);
      log.scale.set(0.33, span, 0.33);
      log.rotation.z = Math.PI / 2;
      log.position.y = 0.42;
      log.castShadow = true;
      group.add(log);
      for (const side of [-1, 1]) {
        this._box(group, this.mats.woodDark, 0.16, 0.62, 0.2, side * (span / 2 - 0.08), 0.31, 0);
        const knob = new THREE.Mesh(this.geos.cyl, this.mats.woodDark);
        knob.scale.set(0.2, 0.1, 0.2);
        knob.rotation.z = Math.PI / 2;
        knob.position.set(side * (span / 2 - 0.02), 0.42, 0);
        group.add(knob);
      }
      // little moss tufts
      for (let i = 0; i < 3; i++) {
        const moss = new THREE.Mesh(this.geos.ico, this.mats.stoneMoss);
        moss.scale.set(0.16, 0.08, 0.16);
        moss.position.set(this.rand(-span / 2 + 0.4, span / 2 - 0.4), 0.72, this.rand(-0.12, 0.12));
        group.add(moss);
      }
    } else if (type === 'high') {
      const beam = this._box(group, this.mats.stoneDark, span, 0.34, 0.46, 0, 2.0, 0);
      beam.castShadow = true;
      // stone trim
      this._box(group, this.mats.stone, span * 0.94, 0.08, 0.54, 0, 2.2, 0);
      // hanging vines: the clear "slide under me" read
      const vines = Math.max(3, Math.round(span / 0.9));
      for (let i = 0; i < vines; i++) {
        const h = this.rand(0.45, 0.95);
        const vine = this._box(
          group,
          this.mats.vine,
          this.rand(0.06, 0.12),
          h,
          0.08,
          -span / 2 + 0.3 + (i / (vines - 1)) * (span - 0.6) + this.rand(-0.08, 0.08),
          1.8 - h / 2,
          this.rand(-0.15, 0.15),
        );
        vine.rotation.z = this.rand(-0.14, 0.14);
        // a leaf on the end
        const leaf = new THREE.Mesh(this.geos.ico, this.mats.leafA);
        leaf.scale.set(0.14, 0.08, 0.14);
        leaf.position.copy(vine.position);
        leaf.position.y -= h / 2;
        group.add(leaf);
      }
    } else if (type === 'spikes') {
      // iron spike strip: a dark pit plate with rows of blades — jump it.
      this._box(group, this.mats.pit, span - 0.2, 0.045, 2.25, 0, 0.03, 0);
      for (const zEdge of [-1.16, 1.16]) {
        this._box(group, this.mats.stoneDark, span, 0.2, 0.24, 0, 0.1, zEdge);
      }
      for (const xEdge of [-(span / 2 - 0.1), span / 2 - 0.1]) {
        this._box(group, this.mats.stoneDark, 0.22, 0.2, 2.25, xEdge, 0.1, 0);
      }
      const cols = Math.max(2, Math.round(span / 0.46));
      const rows = 3;
      const spikes = new THREE.InstancedMesh(this.geos.cone, this.mats.spike, cols * rows);
      const dummy = new THREE.Object3D();
      let k = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const h = 0.56 + ((r + c) % 2) * 0.22;
          dummy.position.set(
            -span / 2 + 0.42 + (c / (cols - 1)) * (span - 0.84),
            0.05 + h / 2,
            -0.78 + r * 0.78,
          );
          dummy.scale.set(0.165, h, 0.165);
          dummy.rotation.set(0, this.rand(0, Math.PI), 0);
          dummy.updateMatrix();
          spikes.setMatrixAt(k++, dummy.matrix);
        }
      }
      spikes.instanceMatrix.needsUpdate = true;
      spikes.castShadow = true;
      spikes.computeBoundingSphere();
      group.add(spikes);
    } else if (type === 'swing') {
      // swinging spiked mace: a timing hazard hung from a stone-and-timber frame
      const pivotY = 4.3;
      const L = 3.15;
      const amp = 0.9;
      const freq = 1.15 + this._rng() * 0.25;
      const phase = this._rng() * Math.PI * 2;

      for (const side of [-1, 1]) {
        const px = side * (ROAD_WIDTH / 2 + 0.88);
        this._box(group, this.mats.stoneDark, 1.0, 0.34, 1.0, px, 0.17, 0);
        const post = new THREE.Mesh(this.geos.cyl, this.mats.stone);
        post.scale.set(0.31, 4.15, 0.31);
        post.position.set(px, 2.2, 0);
        post.castShadow = true;
        group.add(post);
        this._box(group, this.mats.stoneDark, 1.02, 0.28, 1.02, px, 4.32, 0);
      }
      this._box(group, this.mats.woodDark, ROAD_WIDTH + 2.9, 0.38, 0.55, 0, 4.58, 0);
      this._box(group, this.mats.inlay, ROAD_WIDTH + 2.4, 0.05, 0.6, 0, 4.4, 0);

      const pivot = new THREE.Group();
      pivot.position.set(0, pivotY, 0);
      group.add(pivot);
      const chain = new THREE.Mesh(this.geos.cyl, this.mats.chain);
      chain.scale.set(0.06, L - 0.45, 0.06);
      chain.position.y = -(L - 0.45) / 2;
      pivot.add(chain);
      for (let i = 1; i < 6; i++) {
        const link = new THREE.Mesh(this.geos.sphere, this.mats.chain);
        link.scale.setScalar(0.105);
        link.position.y = (-(L - 0.45) * i) / 6;
        pivot.add(link);
      }
      const ball = new THREE.Mesh(this.geos.sphere, this.mats.swingMetal);
      ball.scale.setScalar(0.58);
      ball.position.y = -L;
      ball.castShadow = true;
      pivot.add(ball);

      const up = new THREE.Vector3(0, 1, 0);
      const dir = new THREE.Vector3();
      const ballCenter = new THREE.Vector3(0, -L, 0);
      const spikeDirs = [
        [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1],
        [1, 1, 1], [-1, 1, 1], [1, 1, -1], [-1, 1, -1],
        [1, -1, 1], [-1, -1, 1], [1, -1, -1], [-1, -1, -1],
      ];
      for (const [dx, dy, dz] of spikeDirs) {
        dir.set(dx, dy, dz).normalize();
        const spike = new THREE.Mesh(this.geos.cone, this.mats.spike);
        spike.scale.set(0.15, 0.56, 0.15);
        spike.position.copy(ballCenter).addScaledVector(dir, 0.62);
        spike.quaternion.setFromUnitVectors(up, dir);
        spike.castShadow = true;
        pivot.add(spike);
      }
      swingPivot = pivot;
      swingInfo = { L, amp, freq, phase };
    } else if (type === 'crumble') {
      // Fragile stone slabs: step on one and it collapses after a short delay.
      // Jump across or switch to a solid lane before it gives way.
      const slabs = [];
      for (const lane of lanes) {
        const slab = this._box(
          group,
          this.mats.crumbleSlab,
          LANE_WIDTH - 0.24,
          0.18,
          CRUMBLE_LENGTH,
          lane * LANE_WIDTH,
          0.09,
          -CRUMBLE_LENGTH / 2,
        );
        slab.receiveShadow = true;
        const crack = this._box(
          group,
          this.mats.crumbleCrack,
          0.08,
          0.02,
          CRUMBLE_LENGTH - 0.7,
          lane * LANE_WIDTH,
          0.19,
          -CRUMBLE_LENGTH / 2,
        );
        crack.rotation.y = 0.05;
        slabs.push({ lane, mesh: slab, crack });
      }
      group.userData.crumbleSlabs = slabs;
    } else {
      // 'block' — one broken guardian stump for EVERY blocked lane.
      // (Previously multi-lane blocks were drawn as a single stump between
      // lanes while the collision data blocked both lanes — a pillar you
      // could appear to dodge and still hit. Silhouette now matches hitbox.)
      for (const lane of lanes) {
        const pillar = new THREE.Group();
        pillar.position.x = lane * LANE_WIDTH;
        group.add(pillar);

        this._box(pillar, this.mats.stoneDark, 1.08, 0.36, 1.08, 0, 0.18, 0);
        const shaft = new THREE.Mesh(this.geos.cyl, this.mats.stone);
        shaft.scale.set(0.4, 1.45, 0.4);
        shaft.position.y = 1.08;
        shaft.castShadow = true;
        pillar.add(shaft);
        this._box(pillar, this.mats.stoneDark, 0.95, 0.26, 0.95, 0, 1.92, 0, 0.22);
        this._box(pillar, this.mats.stoneMoss, 0.5, 0.12, 0.5, 0.15, 2.08, 0.1, 0.4);
        // glowing rune eye
        const eye = new THREE.Mesh(this.geos.box, this.mats.rune);
        eye.scale.set(0.26, 0.06, 0.04);
        eye.position.set(0, 1.22, 0.405);
        pillar.add(eye);
        const eye2 = new THREE.Mesh(this.geos.box, this.mats.rune);
        eye2.scale.set(0.05, 0.24, 0.04);
        eye2.position.set(0, 1.22, 0.405);
        pillar.add(eye2);
        // a small stone shard beside the base
        const shard = new THREE.Mesh(this.geos.ico, this.mats.stoneDark);
        shard.scale.set(0.28, 0.22, 0.3);
        shard.position.set(0.55, 0.16, 0.35);
        shard.rotation.y = 0.5;
        pillar.add(shard);
      }
    }

    sec.group.add(group);
    const e = {
      kind: 'obstacle',
      type,
      s: sec.startS + d,
      lanes,
      mesh: group,
      collected: false,
    };
    if (swingPivot) {
      e.pivot = swingPivot;
      e.swing = swingInfo;
      swingPivot.rotation.z = swingInfo.amp * Math.sin(swingInfo.phase);
    }
    if (type === 'crumble') {
      e.endS = sec.startS + d + CRUMBLE_LENGTH;
      e.crumbleSlabs = group.userData.crumbleSlabs;
      e.triggered = false;
      e.triggerAt = 0;
    }
    list.push(e);
    return e;
  }

  _powerup(sec, d, lane, type, list) {
    const group = new THREE.Group();
    group.position.set(lane * LANE_WIDTH, 1.25, -d);
    if (type === 'magnet') {
      const u = new THREE.TorusGeometry(0.28, 0.11, 8, 16, Math.PI);
      const mag = new THREE.Mesh(u, this.mats.magnet);
      mag.rotation.z = Math.PI;
      mag.rotation.x = -0.3;
      group.add(mag);
      for (const side of [-1, 1]) {
        const tip = new THREE.Mesh(this.geos.box, this.mats.gold);
        tip.scale.set(0.22, 0.16, 0.22);
        tip.position.set(side * 0.28, -0.02, 0);
        group.add(tip);
      }
    } else if (type === 'boost') {
      // Gold comet with two speed trails: invincible speed burst.
      const core = new THREE.Mesh(this.geos.ico, this.mats.boostGem);
      core.scale.set(0.34, 0.34, 0.34);
      group.add(core);
      const ring = new THREE.Mesh(this.geos.torus, this.mats.boostGem);
      ring.scale.setScalar(1.25);
      ring.rotation.x = Math.PI / 2.6;
      group.add(ring);
      for (const side of [-1, 1]) {
        const trail = new THREE.Mesh(this.geos.cone, this.mats.boostGem);
        trail.scale.set(0.12, 0.55, 0.12);
        trail.position.set(side * 0.22, -0.12, 0.18);
        trail.rotation.x = Math.PI / 2;
        group.add(trail);
      }
    } else if (type === 'double') {
      // Twin diamond coins for ×2 gold.
      const a = new THREE.Mesh(this.geos.ico, this.mats.doubleGem);
      a.scale.set(0.28, 0.36, 0.28);
      a.position.x = -0.18;
      const b = new THREE.Mesh(this.geos.ico, this.mats.doubleGem);
      b.scale.set(0.28, 0.36, 0.28);
      b.position.x = 0.18;
      group.add(a, b);
      const ring = new THREE.Mesh(this.geos.torus, this.mats.doubleGem);
      ring.scale.setScalar(1.2);
      ring.rotation.x = Math.PI / 2;
      group.add(ring);
    } else if (type === 'jump2') {
      // Upward spring chevrons for double jump.
      const core = new THREE.Mesh(this.geos.ico, this.mats.jumpGem);
      core.scale.set(0.3, 0.3, 0.3);
      group.add(core);
      for (const k of [0, 1]) {
        const arrow = new THREE.Mesh(this.geos.cone, this.mats.jumpGem);
        arrow.scale.set(0.2, 0.34, 0.2);
        arrow.position.set(0, -0.1 + k * 0.36, 0);
        group.add(arrow);
      }
    } else if (type === 'slowmo') {
      // Hourglass-like crystal for bullet time.
      const top = new THREE.Mesh(this.geos.cone, this.mats.slowGem);
      top.scale.set(0.32, 0.42, 0.32);
      top.position.y = 0.2;
      top.rotation.x = Math.PI;
      const bottom = new THREE.Mesh(this.geos.cone, this.mats.slowGem);
      bottom.scale.set(0.32, 0.42, 0.32);
      bottom.position.y = -0.2;
      group.add(top, bottom);
      const ring = new THREE.Mesh(this.geos.torus, this.mats.slowGem);
      ring.scale.setScalar(1.2);
      ring.rotation.x = Math.PI / 2;
      group.add(ring);
    } else {
      const gem = new THREE.Mesh(this.geos.ico, this.mats.shieldGem);
      gem.scale.set(0.33, 0.4, 0.33);
      group.add(gem);
      const ring = new THREE.Mesh(this.geos.torus, this.mats.gold);
      ring.scale.setScalar(1.15);
      ring.rotation.x = Math.PI / 2;
      group.add(ring);
    }
    sec.group.add(group);
    const e = {
      kind: 'powerup',
      power: type,
      s: sec.startS + d,
      lane,
      y: 1.25,
      mesh: group,
      collected: false,
      spin: this.rand(0, 6),
    };
    list.push(e);
    return e;
  }

  _populate(sec) {
    const list = [];
    // Obstacles stop well before the corner zone; the stretch right after a
    // corner is a long, calm run-up of >1.2 seconds at every speed.
    const limit = sec.length - 18;
    let cursor = sec.index === 0 ? 26 : Math.max(24, speedAtDistance(sec.startS) * 1.25);
    let lastHazard = -1e9;
    let lastPower = -1e9;

    while (cursor < limit) {
      const gap = Math.max(15, speedAtDistance(sec.startS + cursor) * 0.95);
      if (cursor < lastHazard + gap) {
        cursor = lastHazard + gap;
        continue;
      }
      const r = this._rng();

      if (r < 0.20) {
        // single-lane coin streak
        const lane = this.pick(ALL_LANES);
        const n = this.randInt(5, 8);
        for (let i = 0; i < n; i++) this._coin(sec, cursor + i * 2.25, lane, 1.05, list);
        cursor += n * 2.25 + this.rand(1.5, 4);
      } else if (r < 0.30) {
        // full-width coin wave
        const n = this.randInt(3, 5);
        for (let i = 0; i < n; i++) {
          for (const lane of ALL_LANES) {
            this._coin(sec, cursor + i * 2.3, lane, 1.05, list);
          }
        }
        cursor += n * 2.3 + this.rand(2, 5);
      } else if (r < 0.36) {
        // low log — jump it (arc of coins shows the line)
        const lane = this.pick(ALL_LANES);
        this._obstacle(sec, cursor, 'low', [lane], list);
        if (this._rng() < 0.7) {
          for (let k = -2; k <= 2; k++) {
            this._coin(sec, cursor + k * 1.7, lane, 1.2 + 1.35 * (1 - (k / 2.7) ** 2), list);
          }
        }
        lastHazard = cursor;
        cursor += 3;
      } else if (r < 0.41) {
        // spike trap — jump over it
        const lane = this.pick(ALL_LANES);
        this._obstacle(sec, cursor, 'spikes', [lane], list);
        if (this._rng() < 0.55) {
          for (let k = -2; k <= 2; k++) {
            this._coin(sec, cursor + k * 1.7, lane, 1.2 + 1.35 * (1 - (k / 2.7) ** 2), list);
          }
        }
        lastHazard = cursor;
        cursor += 3;
      } else if (r < 0.47) {
        // hanging beam — slide under
        const lane = this.pick(ALL_LANES);
        this._obstacle(sec, cursor, 'high', [lane], list);
        for (let k = -1; k <= 1; k++) this._coin(sec, cursor + k * 1.9, lane, 0.75, list);
        lastHazard = cursor;
        cursor += 3;
      } else if (r < 0.53) {
        // broken guardian — change lane
        const lane = this.pick(ALL_LANES);
        this._obstacle(sec, cursor, 'block', [lane], list);
        lastHazard = cursor;
        cursor += 3;
      } else if (r < 0.57) {
        // two guardians, one lane left
        const free = this.pick(ALL_LANES);
        const lanes = ALL_LANES.filter((l) => l !== free);
        this._obstacle(sec, cursor, 'block', lanes, list);
        for (let k = 0; k < 3; k++) this._coin(sec, cursor - 1 + k * 2.2, free, 1.05, list);
        lastHazard = cursor;
        cursor += 3;
      } else if (r < 0.62) {
        // full-width floor trap: a low log or a spike strip — jump
        const fullType = this._rng() < 0.45 ? 'spikes' : 'low';
        this._obstacle(sec, cursor, fullType, ALL_LANES, list);
        for (let k = -2; k <= 2; k++) {
          this._coin(sec, cursor + k * 1.7, 0, 1.2 + 1.35 * (1 - (k / 2.7) ** 2), list);
        }
        lastHazard = cursor;
        cursor += 3;
      } else if (r < 0.66) {
        // full-width beam — slide
        this._obstacle(sec, cursor, 'high', ALL_LANES, list);
        for (let k = -1; k <= 1; k++) {
          for (const lane of ALL_LANES) {
            this._coin(sec, cursor + k * 1.9, lane, 0.75, list);
          }
        }
        lastHazard = cursor;
        cursor += 3;
      } else if (r < 0.72) {
        // swinging spiked mace — time your lane
        this._obstacle(sec, cursor, 'swing', ALL_LANES, list);
        lastHazard = cursor;
        cursor += 3;
      } else if (r < 0.76) {
        // crumbling slab — keep moving or jump across
        const lane = this.pick(ALL_LANES);
        this._obstacle(sec, cursor, 'crumble', [lane], list);
        lastHazard = cursor;
        cursor += 3;
      } else if (r < 0.79) {
        // two crumbling slabs, one safe lane
        const free = this.pick(ALL_LANES);
        const lanes = ALL_LANES.filter((l) => l !== free);
        this._obstacle(sec, cursor, 'crumble', lanes, list);
        for (let k = 0; k < 3; k++) this._coin(sec, cursor - 1 + k * 2.6, free, 1.05, list);
        lastHazard = cursor;
        cursor += 3;
      } else if (r < 0.83 && cursor + 11 < limit) {
        // jump-then-slide combo gate: low bar followed by a high beam
        const lanes = this._rng() < 0.5 ? ALL_LANES : [this.pick(ALL_LANES)];
        this._obstacle(sec, cursor, 'low', lanes, list);
        this._obstacle(sec, cursor + 11, 'high', lanes, list);
        for (let k = 0; k < 4; k++) {
          const lane = lanes[0] ?? 0;
          this._coin(sec, cursor + 2 + k * 2.2, lane, 0.85 + (k % 2) * 0.3, list);
        }
        lastHazard = cursor + 11;
        cursor += 14;
      } else if (r < 0.90 && sec.startS + cursor - lastPower > 180) {
        const lane = this.pick(ALL_LANES);
        const roll = this._rng();
        const type =
          roll < 0.22
            ? 'magnet'
            : roll < 0.42
              ? 'boost'
              : roll < 0.58
                ? 'shield'
                : roll < 0.74
                  ? 'double'
                  : roll < 0.88
                    ? 'jump2'
                    : 'slowmo';
        this._powerup(sec, cursor, lane, type, list);
        lastPower = sec.startS + cursor;
        cursor += 3;
      } else {
        cursor += this.rand(4, 8);
      }
    }

    list.sort((a, b) => a.s - b.s);
    this.entities.push(...list);
  }

  /** Insert a burst of coins ahead of `s` without disturbing already-consumed entities. */
  spawnCoinRain(s, count = 24) {
    const start = s + 8;
    const sec = this.sectionAt(start);
    const base = clamp(start - sec.startS, 0, Math.max(0, sec.length - 28));
    const list = [];
    for (let i = 0; i < count; i++) {
      const d = base + i * 1.05;
      if (d > sec.length - 2.5) break;
      this._coin(sec, d, this.pick(ALL_LANES), 1.05, list);
    }
    if (list.length === 0) return 0;
    const at = this.entities.findIndex((e) => e.s > list[0].s);
    if (at < 0) this.entities.push(...list);
    else this.entities.splice(at, 0, ...list);
    return list.length;
  }

  /** Flicker flames in all live sections. */
  update(time) {
    for (const sec of this.sections) {
      for (const f of sec.flames) {
        const n = Math.sin(time * 12 + f.phase) * 0.08 + Math.sin(time * 23 + f.phase * 2) * 0.05;
        f.sprite.material.opacity = 0.78 + n;
        f.sprite.scale.setScalar(f.base * (1 + n * 0.06));
      }
    }
    // swing the spiked maces (deterministic from the same clock the collision uses)
    for (const e of this.entities) {
      if (e.swing && !e.collected) {
        e.pivot.rotation.z = e.swing.amp * Math.sin(e.swing.freq * time + e.swing.phase);
      }
    }
  }
}
