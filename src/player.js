import * as THREE from 'three';
import { damp } from './config.js';

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.82,
    metalness: 0,
    flatShading: true,
    ...opts,
  });
}

/**
 * A small low-poly explorer, assembled from primitives.
 * root sits at ground level; all animation lives on `model`.
 */
export class Runner {
  /** @param {{shirt?:string, shirtDark?:string, scarf?:string}|null} palette */
  constructor(scene, palette = null) {
    this.root = new THREE.Group();
    scene.add(this.root);

    this.model = new THREE.Group();
    this.root.add(this.model);

    const skin = mat('#d69a63');
    const shirt = mat(palette?.shirt || '#2e7c70');
    const shirtDark = mat(palette?.shirtDark || '#25635a');
    const scarfMat = mat(palette?.scarf || '#c0472b');
    const pants = mat('#c9995a');
    const leather = mat('#6f4a2c');
    const leatherDark = mat('#4b321e');
    const gold = mat('#e8b34a', { roughness: 0.45, metalness: 0.5 });
    const shoe = mat('#3d2b1f');

    const add = (parent, geo, material, x, y, z, shadows = true) => {
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = shadows;
      parent.add(mesh);
      return mesh;
    };

    // torso
    const torso = add(this.model, new THREE.BoxGeometry(0.5, 0.58, 0.28), shirt, 0, 1.22, 0);
    torso.rotation.x = 0;
    add(this.model, new THREE.BoxGeometry(0.54, 0.09, 0.31), leatherDark, 0, 0.93, 0);
    add(this.model, new THREE.BoxGeometry(0.11, 0.11, 0.03), gold, 0, 0.93, -0.165);
    // collar
    add(this.model, new THREE.BoxGeometry(0.3, 0.09, 0.24), shirtDark, 0, 1.5, 0);
    // scarf
    const scarf = add(this.model, new THREE.TorusGeometry(0.185, 0.055, 6, 14), scarfMat, 0, 1.53, 0);
    scarf.rotation.x = Math.PI / 2;
    this.scarfTail = new THREE.Group();
    this.scarfTail.position.set(0.2, 1.5, 0.18);
    this.model.add(this.scarfTail);
    const tail1 = add(this.scarfTail, new THREE.BoxGeometry(0.14, 0.4, 0.05), scarfMat, 0, -0.16, 0);
    tail1.rotation.z = 0.35;

    // head
    const head = add(this.model, new THREE.SphereGeometry(0.215, 14, 10), skin, 0, 1.68, 0);
    head.scale.set(1, 1.05, 0.95);
    // eyes
    add(this.model, new THREE.SphereGeometry(0.026, 8, 6), mat('#1a130e'), -0.075, 1.71, -0.2, false);
    add(this.model, new THREE.SphereGeometry(0.026, 8, 6), mat('#1a130e'), 0.075, 1.71, -0.2, false);
    // hair peeking out under the hat, ears and a nose
    const hair = add(
      this.model,
      new THREE.SphereGeometry(0.215, 12, 8),
      mat('#3b2417'),
      0,
      1.648,
      0.06,
    );
    hair.scale.set(1.04, 0.8, 0.93);
    add(this.model, new THREE.SphereGeometry(0.05, 8, 6), skin, -0.212, 1.66, 0.01, false);
    add(this.model, new THREE.SphereGeometry(0.05, 8, 6), skin, 0.212, 1.66, 0.01, false);
    add(this.model, new THREE.SphereGeometry(0.042, 8, 6), mat('#c58b57'), 0, 1.645, -0.208, false);
    // hat
    const brim = add(this.model, new THREE.CylinderGeometry(0.36, 0.37, 0.05, 16), leather, 0, 1.875, 0);
    brim.rotation.z = 0.04;
    const crown = add(this.model, new THREE.CylinderGeometry(0.2, 0.245, 0.22, 14), leather, 0, 1.99, 0);
    add(this.model, new THREE.CylinderGeometry(0.246, 0.25, 0.06, 14), gold, 0, 1.91, 0);
    crown.rotation.z = 0.03;

    // backpack + bedroll
    add(this.model, new THREE.BoxGeometry(0.36, 0.44, 0.2), mat('#8a5a33'), 0, 1.2, 0.24);
    const roll = add(
      this.model,
      new THREE.CylinderGeometry(0.09, 0.09, 0.44, 8),
      mat('#c9a568'),
      0,
      1.5,
      0.25,
    );
    roll.rotation.z = Math.PI / 2;
    // shoulder straps and a belt pouch
    add(this.model, new THREE.BoxGeometry(0.055, 0.48, 0.028), leatherDark, -0.18, 1.25, -0.152);
    add(this.model, new THREE.BoxGeometry(0.055, 0.48, 0.028), leatherDark, 0.18, 1.25, -0.152);
    add(this.model, new THREE.BoxGeometry(0.14, 0.18, 0.11), mat('#9c6a3c'), 0.27, 0.86, -0.04);

    // arms
    this.armL = new THREE.Group();
    this.armL.position.set(-0.33, 1.45, 0);
    this.armR = new THREE.Group();
    this.armR.position.set(0.33, 1.45, 0);
    this.model.add(this.armL, this.armR);
    for (const arm of [this.armL, this.armR]) {
      add(arm, new THREE.BoxGeometry(0.145, 0.46, 0.15), shirt, 0, -0.22, 0);
      add(arm, new THREE.BoxGeometry(0.13, 0.12, 0.14), skin, 0, -0.5, 0);
    }

    // legs
    this.legL = new THREE.Group();
    this.legL.position.set(-0.145, 0.9, 0);
    this.legR = new THREE.Group();
    this.legR.position.set(0.145, 0.9, 0);
    this.model.add(this.legL, this.legR);
    for (const leg of [this.legL, this.legR]) {
      add(leg, new THREE.BoxGeometry(0.19, 0.62, 0.22), pants, 0, -0.31, 0);
      add(leg, new THREE.BoxGeometry(0.22, 0.14, 0.35), shoe, 0, -0.83, -0.07);
    }

    // shield bubble (hidden by default)
    this.shieldMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.25, 28, 18),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { glowColor: { value: new THREE.Color(0x6fe6ff) } },
        vertexShader: [
          'varying vec3 vNormal;',
          'varying vec3 vView;',
          'void main() {',
          '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
          '  vNormal = normalize(normalMatrix * normal);',
          '  vView = normalize(-mv.xyz);',
          '  gl_Position = projectionMatrix * mv;',
          '}',
        ].join('\n'),
        fragmentShader: [
          'uniform vec3 glowColor;',
          'varying vec3 vNormal;',
          'varying vec3 vView;',
          'void main() {',
          '  float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.2);',
          '  gl_FragColor = vec4(glowColor, rim * 0.6 + 0.025);',
          '}',
        ].join('\n'),
      }),
    );
    this.shieldMesh.position.y = 1.15;
    this.shieldMesh.visible = false;
    this.root.add(this.shieldMesh);

    // Speed-burst aura: warm rim glow plus a spinning ground ring.
    this.boostMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.08, 22, 14),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { glowColor: { value: new THREE.Color(0xffa63a) } },
        vertexShader: [
          'varying vec3 vNormal;',
          'varying vec3 vView;',
          'void main() {',
          '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
          '  vNormal = normalize(normalMatrix * normal);',
          '  vView = normalize(-mv.xyz);',
          '  gl_Position = projectionMatrix * mv;',
          '}',
        ].join('\n'),
        fragmentShader: [
          'uniform vec3 glowColor;',
          'varying vec3 vNormal;',
          'varying vec3 vView;',
          'void main() {',
          '  float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.6);',
          '  gl_FragColor = vec4(glowColor, rim * 0.72 + 0.03);',
          '}',
        ].join('\n'),
      }),
    );
    this.boostMesh.position.y = 1.15;
    this.boostMesh.visible = false;
    this.root.add(this.boostMesh);

    this.boostRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.62, 0.055, 8, 22),
      new THREE.MeshBasicMaterial({
        color: 0xffd06a,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.boostRing.rotation.x = Math.PI / 2;
    this.boostRing.position.y = 0.12;
    this.boostRing.visible = false;
    this.root.add(this.boostRing);

    this.phase = 0;
    this.time = 0;
    this._slide = 0;
    this._lean = 0;
    this._air = 0;
    this._shield = false;
    this._boost = false;
    this._ghost = false;
    this._colorSlots = { shirt, shirtDark, scarf: scarfMat };
    this._colorDefaults = {
      shirt: '#2e7c70',
      shirtDark: '#25635a',
      scarf: '#c0472b',
    };
    // Solid body materials only: the shield bubble already has its own shader.
    this._solidMats = [
      ...new Set(
        [...this.root.children, ...this.model.children].flatMap((child) => {
          const list = [];
          child.traverse((o) => {
            if (o.isMesh && o.material?.isMeshStandardMaterial) list.push(o.material);
          });
          return list;
        }),
      ),
    ];

    // start pose
    this.armL.rotation.x = -0.3;
    this.armR.rotation.x = 0.3;
  }

  /** Recolour the shirt/scarf for an arena player; null restores the solo look. */
  setColors(palette = null) {
    for (const slot of ['shirt', 'shirtDark', 'scarf']) {
      this._colorSlots[slot].color.set(palette?.[slot] || this._colorDefaults[slot]);
    }
  }

  /** Translucent "knocked down" look for the two seconds before rejoining. */
  setGhost(on) {
    if (this._ghost === on) return;
    this._ghost = on;
    for (const material of this._solidMats) {
      material.transparent = on;
      material.opacity = on ? 0.3 : 1;
      material.depthWrite = !on;
      material.needsUpdate = true;
    }
  }

  dispose() {
    const geometries = new Set();
    const materials = new Set();
    this.root.traverse((o) => {
      if (o.geometry) geometries.add(o.geometry);
      if (o.material) materials.add(o.material);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    this.root.removeFromParent();
  }

  setShield(on) {
    this._shield = on;
    this.shieldMesh.visible = on;
  }

  setBoost(on) {
    this._boost = on;
    this.boostMesh.visible = on;
    this.boostRing.visible = on;
  }

  /**
   * @param {number} dt
   * @param {{speed:number, grounded:boolean, sliding:boolean, lean:number, moving:boolean, dead:boolean}} st
   */
  update(dt, st) {
    this.time += dt;
    const speedRatio = Math.max(0.3, st.speed / 22);
    if (st.moving) this.phase += dt * (5.5 + st.speed * 0.42);

    const k = 1 - Math.exp(-dt * 16);
    this._air = st.grounded ? 0 : 1;

    const swing = Math.sin(this.phase);
    let legL = swing * 0.95 * speedRatio;
    let legR = -swing * 0.95 * speedRatio;
    let armL = -swing * 0.85 * speedRatio;
    let armR = swing * 0.85 * speedRatio;
    let leanX = -0.07;
    let bob = Math.abs(Math.sin(this.phase)) * 0.055 * (st.grounded ? 1 : 0);

    if (!st.grounded) {
      legL = 0.75;
      legR = -0.4;
      armL = 2.1;
      armR = 1.8;
      leanX = -0.16;
      bob = 0;
    }
    if (st.sliding) {
      leanX = 1.18;
      legL = 0.25;
      legR = -0.1;
      armL = -0.6;
      armR = -0.5;
      bob = 0;
    }
    if (st.dead) {
      leanX = 0.35;
      armL = 1.4;
      armR = -0.4;
      legL = 0.5;
      legR = -0.3;
      bob = 0;
    }

    this.legL.rotation.x += (legL - this.legL.rotation.x) * k;
    this.legR.rotation.x += (legR - this.legR.rotation.x) * k;
    this.armL.rotation.x += (armL - this.armL.rotation.x) * k;
    this.armR.rotation.x += (armR - this.armR.rotation.x) * k;
    this.model.rotation.x += (leanX - this.model.rotation.x) * (1 - Math.exp(-dt * 14));
    this.model.position.y += (bob - this.model.position.y) * k;
    this.model.rotation.z += ((-st.lean * 0.24) - this.model.rotation.z) * (1 - Math.exp(-dt * 12));

    // scarf flutter
    this.scarfTail.rotation.x = Math.sin(this.time * 9) * 0.25 - 0.5;
    this.scarfTail.rotation.z = Math.sin(this.time * 7) * 0.15;

    if (this._shield) {
      const p = 1 + Math.sin(this.time * 6) * 0.035;
      this.shieldMesh.scale.setScalar(p);
    }
    if (this._boost) {
      const p = 1 + Math.sin(this.time * 14) * 0.07;
      this.boostMesh.scale.setScalar(p);
      this.boostRing.rotation.z += dt * 5.5;
      this.boostRing.scale.setScalar(1 + Math.sin(this.time * 11) * 0.12);
    }

    // idle breathing in the title screen
    if (!st.moving && st.grounded && !st.dead) {
      this.model.position.y = Math.sin(this.time * 2) * 0.02;
    }
  }
}
