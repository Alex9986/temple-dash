import * as THREE from 'three';

function canvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function rand(a, b) {
  return a + Math.random() * (b - a);
}

/** Weathered stone slabs with grout, cracks and moss. Tiles seamlessly. */
export function makeStoneTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#4b4234';
    ctx.fillRect(0, 0, w, h);

    const rows = 4;
    const cols = 4;
    const rh = h / rows;
    const cw = w / cols;
    const palette = ['#8a795f', '#82725a', '#91806a', '#7c6c55', '#96846a'];

    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * cw * 0.5;
      for (let c = -1; c < cols; c++) {
        const x = c * cw + offset;
        const y = r * rh;
        ctx.fillStyle = palette[Math.floor(Math.random() * palette.length)];
        ctx.beginPath();
        const inset = 3;
        ctx.roundRect(x + inset, y + inset, cw - inset * 2, rh - inset * 2, 7);
        ctx.fill();

        // top highlight
        ctx.strokeStyle = 'rgba(255,235,200,0.13)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x + 9, y + 6);
        ctx.lineTo(x + cw - 11, y + 6);
        ctx.stroke();

        // speckle
        for (let i = 0; i < 24; i++) {
          const px = x + rand(6, cw - 6);
          const py = y + rand(6, rh - 6);
          const dark = Math.random() < 0.55;
          ctx.fillStyle = dark
            ? `rgba(40,30,20,${rand(0.05, 0.16)})`
            : `rgba(240,220,180,${rand(0.04, 0.12)})`;
          const s = rand(1, 2.6);
          ctx.fillRect(px, py, s, s);
        }

        // crack
        if (Math.random() < 0.42) {
          ctx.strokeStyle = 'rgba(32,24,16,0.42)';
          ctx.lineWidth = rand(1, 1.8);
          let px = x + rand(15, cw - 15);
          let py = y + rand(4, rh - 20);
          ctx.beginPath();
          ctx.moveTo(px, py);
          for (let k = 0; k < 3; k++) {
            px += rand(-12, 12);
            py += rand(9, 18);
            ctx.lineTo(px, py);
          }
          ctx.stroke();
        }

        // moss
        if (Math.random() < 0.4) {
          ctx.fillStyle = `rgba(84,112,60,${rand(0.12, 0.26)})`;
          ctx.beginPath();
          ctx.ellipse(
            x + (Math.random() < 0.5 ? 9 : cw - 9),
            y + (Math.random() < 0.5 ? 9 : rh - 9),
            rand(4, 13),
            rand(3, 8),
            rand(0, 3),
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
    }
  });
}

/** Grain for wooden logs. */
export function makeWoodTexture() {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#5b3b24');
    grad.addColorStop(0.45, '#7a5232');
    grad.addColorStop(0.7, '#6a452a');
    grad.addColorStop(1, '#4d301d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    for (let i = 0; i < 22; i++) {
      const x = rand(0, w);
      ctx.strokeStyle = `rgba(30,18,8,${rand(0.12, 0.32)})`;
      ctx.lineWidth = rand(0.7, 2.4);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      for (let y = 0; y <= h; y += 16) {
        ctx.lineTo(x + Math.sin(y * 0.07 + i) * 4, y);
      }
      ctx.stroke();
    }
    // knots
    for (let i = 0; i < 3; i++) {
      const kx = rand(20, w - 20);
      const ky = rand(20, h - 20);
      ctx.strokeStyle = 'rgba(30,18,8,0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(kx, ky, 7, 4, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  });
}

/** Soft radial glow used for flames, sun and fireflies. */
export function makeGlowTexture() {
  const tex = canvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,235,180,0.85)');
    g.addColorStop(0.55, 'rgba(255,170,70,0.32)');
    g.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// ---------------------------------------------------------------------------
//  Sky: an equirectangular sunset with hair-thin procedural clouds.
//  Baked once to a canvas so the per-frame sky cost is just one textured sphere.
// ---------------------------------------------------------------------------

function _mixRgb(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function _smooth(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function _hash3(x, y, z) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + 19.19) * 43758.5453;
  return n - Math.floor(n);
}

function _vnoise3(x, y, z) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fy = y - iy;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const c000 = _hash3(ix, iy, iz);
  const c100 = _hash3(ix + 1, iy, iz);
  const c010 = _hash3(ix, iy + 1, iz);
  const c110 = _hash3(ix + 1, iy + 1, iz);
  const c001 = _hash3(ix, iy, iz + 1);
  const c101 = _hash3(ix + 1, iy, iz + 1);
  const c011 = _hash3(ix, iy + 1, iz + 1);
  const c111 = _hash3(ix + 1, iy + 1, iz + 1);
  const x00 = c000 + (c100 - c000) * fx;
  const x10 = c010 + (c110 - c010) * fx;
  const x01 = c001 + (c101 - c001) * fx;
  const x11 = c011 + (c111 - c011) * fx;
  const y0 = x00 + (x10 - x00) * fy;
  const y1 = x01 + (x11 - x01) * fy;
  return y0 + (y1 - y0) * fz;
}

function _fbm3(x, y, z) {
  let v = 0;
  let a = 0.5;
  for (let i = 0; i < 3; i++) {
    v += a * _vnoise3(x, y, z);
    x = x * 2.03 + 7.1;
    y = y * 2.03 + 3.7;
    z = z * 2.03 + 5.3;
    a *= 0.55;
  }
  return v;
}

const SKY_PALETTES = {
  dusk: {
    top: [9, 23, 54],
    mid: [64, 45, 86],
    horizon: [232, 158, 102],
    below: [20, 16, 24],
    cloudLit: [255, 201, 150],
    cloudShade: [137, 92, 115],
    halo: [255, 206, 148],
    lowCloud: [244, 174, 122],
  },
  night: {
    top: [4, 10, 28],
    mid: [22, 34, 66],
    horizon: [68, 98, 146],
    below: [8, 12, 22],
    cloudLit: [136, 174, 218],
    cloudShade: [34, 52, 86],
    halo: [176, 214, 255],
    lowCloud: [104, 146, 196],
  },
  volcano: {
    top: [28, 10, 14],
    mid: [92, 28, 24],
    horizon: [240, 104, 54],
    below: [22, 8, 8],
    cloudLit: [255, 158, 96],
    cloudShade: [112, 42, 38],
    halo: [255, 176, 100],
    lowCloud: [255, 128, 72],
  },
};

export function makeSkyTexture(variant = 'dusk') {
  const p = SKY_PALETTES[variant] || SKY_PALETTES.dusk;
  const W = 1024;
  const H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const data = img.data;

  const top = p.top;
  const mid = p.mid;
  const horizon = p.horizon;
  const below = p.below;
  const cloudLit = p.cloudLit;
  const cloudShade = p.cloudShade;
  // the baked sun halo shares this direction with the sprite used for bloom
  const sun = [0.3608, 0.1403, -0.922].map((n) => n * 1.002);

  for (let y = 0; y < H; y++) {
    const lat = (0.5 - (y + 0.5) / H) * Math.PI;
    const sinLat = Math.sin(lat);
    const cosLat = Math.cos(lat);
    for (let x = 0; x < W; x++) {
      const az = ((x + 0.5) / W) * Math.PI * 2;
      const dx = cosLat * Math.sin(az);
      const dz = cosLat * Math.cos(az);

      let col;
      if (sinLat >= 0) {
        col = _mixRgb(horizon, mid, _smooth(0, 0.22, sinLat));
        col = _mixRgb(col, top, _smooth(0.16, 0.62, sinLat));
      } else {
        col = _mixRgb(horizon, below, _smooth(0, -0.22, sinLat));
      }

      const sd = Math.max(0, dx * sun[0] + sinLat * sun[1] + dz * sun[2]);
      if (sd > 0.001) {
        const halo = Math.pow(sd, 12) * 0.62 + Math.pow(sd, 2.4) * 0.16;
        col = _mixRgb(col, p.halo, Math.min(0.82, halo));
      }

      // high, wispy cloud strata
      const n1 = _fbm3(dx * 2.2 + 11.3, sinLat * 6.4 + 2.1, dz * 2.2 + 6.9);
      let cloud = _smooth(0.5, 0.69, n1);
      cloud *= _smooth(0.012, 0.1, sinLat) * (1 - _smooth(0.3, 0.57, sinLat));
      if (cloud > 0.002) {
        let lit = _mixRgb(cloudLit, cloudShade, _smooth(0.03, 0.34, sinLat));
        lit = _mixRgb(lit, p.halo, Math.pow(sd, 5) * 0.7);
        col = _mixRgb(col, lit, cloud * 0.6);
      }

      // a second, lower and thinner band near the horizon
      const n2 = _fbm3(dx * 3.6 + 4.1, sinLat * 14 + 9.3, dz * 3.6 + 1.2);
      let lowCloud = _smooth(0.52, 0.72, n2);
      lowCloud *= _smooth(0.005, 0.05, sinLat) * (1 - _smooth(0.07, 0.19, sinLat));
      if (lowCloud > 0.002) {
        col = _mixRgb(col, p.lowCloud, lowCloud * 0.38);
      }

      const i = (y * W + x) * 4;
      data[i] = col[0];
      data[i + 1] = col[1];
      data[i + 2] = col[2];
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** Dark mossy forest floor with leaf litter — replaces a flat colour plane. */
export function makeGroundTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#273321';
    ctx.fillRect(0, 0, w, h);

    for (let i = 0; i < 46; i++) {
      const x = rand(0, w);
      const y = rand(0, h);
      const r = rand(14, 54);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const green = Math.random() < 0.6;
      g.addColorStop(0, green ? 'rgba(58,78,42,0.28)' : 'rgba(64,47,30,0.22)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // speckle / small leaves
    for (let i = 0; i < 3600; i++) {
      const x = rand(0, w);
      const y = rand(0, h);
      const light = Math.random() < 0.45;
      ctx.fillStyle = light
        ? `rgba(104,118,64,${rand(0.05, 0.2)})`
        : `rgba(10,16,10,${rand(0.08, 0.28)})`;
      const s = rand(1, 2.6);
      ctx.fillRect(x, y, s, s);
    }
    for (let i = 0; i < 110; i++) {
      ctx.save();
      ctx.translate(rand(0, w), rand(0, h));
      ctx.rotate(rand(0, Math.PI * 2));
      ctx.fillStyle = `rgba(90,72,38,${rand(0.14, 0.38)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, rand(2, 5), rand(0.8, 1.8), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  });
}
