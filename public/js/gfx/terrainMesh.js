// Terrain renderer: 8 nested square grids (16 m ... 2 km spacing) re-centred on the camera.
// Heights come from the exact same function the physics uses, so what you see is what you hit.
import * as THREE from 'three';
import { noise2, smooth, clamp } from '../sim/math.js';

const N = 64, LEVELS = 8, S0 = 16, V = N + 1;

function detailTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'); g.fillStyle = '#c8c8c8'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) {
    const v = 150 + Math.random() * 105 | 0, s = 1 + Math.random() * 6;
    g.fillStyle = `rgba(${v},${v},${v},0.35)`; g.fillRect(Math.random() * 256, Math.random() * 256, s, s * (0.5 + Math.random()));
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export class TerrainMesh {
  constructor(scene, terrain, ap) {
    this.scene = scene; this.terrain = terrain; this.ap = ap;
    const T = ap.terrain || {};
    this.cols = Object.assign({ grass: [0.3, 0.4, 0.2], rock: [0.45, 0.43, 0.4], sand: [0.72, 0.66, 0.5], snow: [0.95, 0.96, 0.98] }, T.colors || {});
    this.snowLine = T.snowLine || 99999;
    this.group = new THREE.Group(); scene.add(this.group);
    const idx = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * V + i, b = a + 1, c = a + V, d = c + 1; idx.push(a, c, b, b, c, d); }
    this.tex = detailTexture();
    this.levels = [];
    for (let l = 0; l < LEVELS; l++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(V * V * 3), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(V * V * 3), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(V * V * 3), 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(V * V * 2), 2));
      geo.setIndex(idx);
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: this.tex, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: l, polygonOffsetUnits: l });
      const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; this.group.add(mesh);
      this.levels.push({ s: S0 * 2 ** l, cx: NaN, cz: NaN, h: new Float32Array(V * V), mesh, uvT: 48 * 2 ** (l * 0.6) });
    }
  }
  dispose() {
    this.scene.remove(this.group);
    for (const l of this.levels) { l.mesh.geometry.dispose(); l.mesh.material.dispose(); }
    this.tex.dispose();
  }
  // Rebuild any level whose snapped centre changed (finest first). `budget` limits work per frame.
  update(camX, camZ, budget = 2, all = false) {
    let done = 0;
    for (let l = 0; l < LEVELS; l++) {
      const lv = this.levels[l], cx = Math.round(camX / lv.s) * lv.s, cz = Math.round(camZ / lv.s) * lv.s;
      if (cx === lv.cx && cz === lv.cz) continue;
      this.rebuild(l, cx, cz);
      if (!all && ++done >= budget) break;
    }
  }
  rebuild(l, cx, cz) {
    const lv = this.levels[l], s = lv.s, T = this.terrain, h = lv.h;
    const dxc = (cx - lv.cx) / s, dzc = (cz - lv.cz) / s, full = !Number.isFinite(dxc) || Math.abs(dxc) > N || Math.abs(dzc) > N;
    const nh = new Float32Array(V * V);
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
      const si = i + dxc, sj = j + dzc;
      nh[j * V + i] = (!full && si >= 0 && si <= N && sj >= 0 && sj <= N) ? h[sj * V + si] : T.heightAt(cx + (i - N / 2) * s, cz + (j - N / 2) * s);
    }
    lv.h = nh; lv.cx = cx; lv.cz = cz;
    const g = lv.mesh.geometry, pos = g.attributes.position.array, nor = g.attributes.normal.array, col = g.attributes.color.array, uv = g.attributes.uv.array;
    const lower = l === 0 ? 0 : 0.012 * s, c = this.cols;
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
      const k = j * V + i, wx = cx + (i - N / 2) * s, wz = cz + (j - N / 2) * s, hh = nh[k];
      pos[k * 3] = (i - N / 2) * s; pos[k * 3 + 1] = hh - lower; pos[k * 3 + 2] = (j - N / 2) * s;
      const hx = nh[j * V + Math.min(i + 1, N)] - nh[j * V + Math.max(i - 1, 0)], hz = nh[Math.min(j + 1, N) * V + i] - nh[Math.max(j - 1, 0) * V + i];
      const dx = (Math.min(i + 1, N) - Math.max(i - 1, 0)) * s, dz = (Math.min(j + 1, N) - Math.max(j - 1, 0)) * s;
      let nx = -hx / dx, nz = -hz / dz; const il = 1 / Math.hypot(nx, 1, nz); nx *= il; nz *= il; const ny = il;
      nor[k * 3] = nx; nor[k * 3 + 1] = ny; nor[k * 3 + 2] = nz;
      // colour: grass -> rock (slope) -> snow (height); sand beaches and sea bed near the coast
      const slope = 1 - ny, v = noise2(wx / 900 + 3.3, wz / 900 - 1.7) * 0.13 + noise2(wx / 140, wz / 140) * 0.05;
      let r = c.grass[0] * (1 + v), gg = c.grass[1] * (1 + v), b = c.grass[2] * (1 + v);
      const rk = smooth(0.22, 0.5, slope + (hh > this.snowLine * 0.6 ? 0.08 : 0));
      r += (c.rock[0] - r) * rk; gg += (c.rock[1] - gg) * rk; b += (c.rock[2] - b) * rk;
      if (hh > this.snowLine - 150) {
        const sn = smooth(this.snowLine - 150, this.snowLine + 150, hh + noise2(wx / 200, wz / 200) * 90) * (1 - 0.55 * smooth(0.5, 0.85, slope));
        r += (c.snow[0] - r) * sn; gg += (c.snow[1] - gg) * sn; b += (c.snow[2] - b) * sn;
      }
      if (hh < 5) {
        const sd = smooth(5, 0.8, hh); r += (c.sand[0] - r) * sd; gg += (c.sand[1] - gg) * sd; b += (c.sand[2] - b) * sd;
        if (hh < 0) { const d = smooth(-0.5, -22, hh); r += (0.03 - r) * d; gg += (0.13 - gg) * d; b += (0.24 - b) * d; }
      }
      col[k * 3] = r * r; col[k * 3 + 1] = gg * gg; col[k * 3 + 2] = b * b; // approx sRGB -> linear
      uv[k * 2] = wx / lv.uvT; uv[k * 2 + 1] = wz / lv.uvT;
    }
    lv.mesh.position.set(cx, 0, cz);
    g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = g.attributes.color.needsUpdate = g.attributes.uv.needsUpdate = true;
  }
}
