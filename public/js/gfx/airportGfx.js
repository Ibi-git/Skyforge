// Everything that sits on the ground around an airport. All generated procedurally from the airport JSON.
import * as THREE from 'three';
import { DEG, RAD, clamp, mulberry32, strSeed } from '../sim/math.js';
import { runwayEnds } from '../sim/nav.js';
import { buildAircraft } from './aircraftModel.js';

// Shared uniforms for every light point (updated each frame by the World).
export const LIGHT_U = { uBright: { value: 0 }, uScale: { value: 700 }, uFogN: { value: 2000 }, uFogF: { value: 30000 } };
const PAPI_U = { uBright: { value: 1 }, uScale: LIGHT_U.uScale, uFogN: LIGHT_U.uFogN, uFogF: LIGHT_U.uFogF };

function lightMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec3 aColor; attribute float aSize; uniform float uScale; varying vec3 vC; varying float vD;
      void main(){ vC=aColor; vec4 mv=modelViewMatrix*vec4(position,1.0); vD=-mv.z; gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp(aSize*uScale/max(vD,1.0),2.5,44.0); }`,
    fragmentShader: `uniform float uBright; uniform float uFogN; uniform float uFogF; varying vec3 vC; varying float vD;
      void main(){ float d=length(gl_PointCoord-vec2(0.5)); float a=smoothstep(0.5,0.02,d); float f=1.0-smoothstep(uFogN,uFogF,vD);
        gl_FragColor=vec4(vC*uBright, a*f*min(uBright,1.0)); }`,
  });
}
function pointsFrom(list, material) { // list: [x,y,z,r,g,b,size]
  const n = list.length / 7, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n);
  for (let i = 0; i < n; i++) { pos.set(list.slice(i * 7, i * 7 + 3), i * 3); col.set(list.slice(i * 7 + 3, i * 7 + 6), i * 3); size[i] = list[i * 7 + 6]; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aColor', new THREE.BufferAttribute(col, 3)); g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  const p = new THREE.Points(g, material); p.frustumCulled = false; return p;
}

function runwayTexture(rw) {
  const L = rw.len, W = rw.wid, sx = Math.min(1, 4000 / L), sy = 3;
  const c = document.createElement('canvas'); c.width = Math.ceil(L * sx); c.height = Math.ceil(W * sy);
  const g = c.getContext('2d'); g.scale(sx, sy);
  g.fillStyle = rw.surf === 'concrete' ? '#74777a' : '#383b3e'; g.fillRect(0, 0, L, W);
  const rnd = mulberry32(strSeed(rw.a + rw.b));
  for (let i = 0; i < 260; i++) { const a = 0.03 + rnd() * 0.05; g.fillStyle = rnd() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`; g.fillRect(rnd() * L, 0, 20 + rnd() * 80, W); }
  if (L > 1200) { g.fillStyle = 'rgba(8,8,8,0.26)'; for (const x0 of [320, L - 580]) { g.fillRect(x0, W / 2 - 4.2, 260, 3.2); g.fillRect(x0, W / 2 + 1, 260, 3.2); } }
  g.fillStyle = '#e9e9e6';
  g.fillRect(0, 1.2, L, 0.5); g.fillRect(0, W - 1.7, L, 0.5);
  for (let x = 60; x < L - 90; x += 50) g.fillRect(x, W / 2 - 0.45, 30, 0.9);
  const n = Math.max(4, Math.round(W / 4.2 / 2) * 2);
  for (let i = 0; i < n; i++) { const y = 3 + (W - 6) * i / (n - 1) - 0.7; g.fillRect(8, y, 30, 1.4); g.fillRect(L - 38, y, 30, 1.4); }
  if (L > 1200) {
    g.fillRect(300, W / 2 - 12, 60, 6); g.fillRect(300, W / 2 + 6, 60, 6); g.fillRect(L - 360, W / 2 - 12, 60, 6); g.fillRect(L - 360, W / 2 + 6, 60, 6);
    for (const d of [150, 450, 600]) for (const x of [d, L - d - 22]) { g.fillRect(x, W / 2 - 7.5, 22, 1.8); g.fillRect(x, W / 2 + 5.7, 22, 1.8); }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function numberTexture(id) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const g = c.getContext('2d'); g.fillStyle = '#ecece8'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 104px Arial, Helvetica, sans-serif';
  const num = id.replace(/[LRC]/, ''), let_ = id.match(/[LRC]/);
  if (let_) { g.fillText(num, 64, 78); g.fillText(let_[0], 64, 196); } else g.fillText(num, 64, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

export class AirportGfx {
  constructor(scene, ap, terrain, defs = {}) {
    this.scene = scene; this.ap = ap; this.terrain = terrain; this.group = new THREE.Group(); scene.add(this.group);
    this.lm = lightMaterial(LIGHT_U); this.papiMat = lightMaterial(PAPI_U);
    this.ends = runwayEnds(terrain.layout.runways); this.runMats = []; this.emissives = []; this.papi = []; this.radars = [];
    this.buildPavement(); this.buildLights(); this.buildBuildings(defs); this.buildCities(); this.buildTrees(); this.buildWindsock();
  }
  dispose() {
    this.scene.remove(this.group);
    this.group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { for (const k of ['map']) o.material[k]?.dispose?.(); o.material.dispose?.(); } });
  }
  elevAt(rw, u) { return rw.elev + rw.slope * u; }
  rwPoint(rw, u, lat, h = 0.3) { // world position along runway (u from centre) and lateral offset (+ = right)
    const x = rw.cx + rw.dx * u - rw.dz * lat, z = rw.cz + rw.dz * u + rw.dx * lat;
    return [x, this.elevAt(rw, u) + h, z];
  }

  buildPavement() {
    const T = this.terrain, plane = (w, d) => { const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2); return g; };
    for (const rw of T.layout.runways) {
      const m = new THREE.MeshStandardMaterial({ map: runwayTexture(rw), roughness: 0.88, metalness: 0, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
      this.runMats.push(m);
      const mesh = new THREE.Mesh(plane(rw.len, rw.wid), m);
      mesh.rotation.order = 'YXZ'; mesh.rotation.set(0, Math.atan2(-rw.dz, rw.dx), Math.atan(rw.slope)); mesh.position.set(rw.cx, rw.elev + 0.06, rw.cz);
      this.group.add(mesh);
      for (const [id, sgn] of [[rw.a, 1], [rw.b, -1]]) {
        const dm = new THREE.MeshBasicMaterial({ map: numberTexture(id), transparent: true, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
        dm.color.setRGB(0.85, 0.85, 0.85); this.runMats.push(dm);
        const d = new THREE.Mesh(plane(Math.min(8, rw.wid * 0.4), Math.min(16, rw.wid * 0.8)), dm);
        d.rotation.y = -sgn * Math.PI / 2; d.position.set(sgn * (-rw.len / 2 + 58), 0.03, 0); mesh.add(d);
      }
    }
    const asph = new THREE.MeshStandardMaterial({ color: '#3d4044', roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const conc = new THREE.MeshStandardMaterial({ color: '#85888b', roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const line = new THREE.MeshBasicMaterial({ color: '#c9a800', polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const place = (r, mat, withLine) => {
      const mesh = new THREE.Mesh(plane(r.hl * 2, r.hw * 2), mat);
      mesh.rotation.order = 'YXZ'; mesh.rotation.set(0, Math.atan2(-r.dz, r.dx), Math.atan(r.slope || 0)); mesh.position.set(r.cx, r.elev + 0.04, r.cz);
      if (withLine) { const l = new THREE.Mesh(plane(r.hl * 2 * 0.98, 0.35), line); l.position.y = 0.01; mesh.add(l); }
      this.group.add(mesh);
    };
    for (const r of T.layout.taxi) place(r, asph, true);
    for (const r of T.layout.aprons) place(r, conc, false);
  }

  buildLights() {
    const L = [], W = [1, 0.97, 0.88], AMB = [1, 0.62, 0.15], GRN = [0.1, 1, 0.25], RED = [1, 0.1, 0.05];
    for (const rw of this.terrain.layout.runways) {
      const half = rw.len / 2, off = rw.wid / 2 + 1.6;
      for (let u = -half; u <= half + 0.1; u += 60) for (const s of [-1, 1]) {
        const amber = u < -half + 600 || u > half - 600 ? (rw.len > 1500) : false;
        L.push(...this.rwPoint(rw, u, s * off), ...(amber ? AMB : W), 1.1);
      }
      for (let u = -half + 30; u < half; u += 30) L.push(...this.rwPoint(rw, u, 0, 0.12), ...W, 0.7);
      for (const sgn of [-1, 1]) { // thresholds and runway ends
        for (let y = -rw.wid / 2 + 1; y <= rw.wid / 2; y += rw.wid / 10) { L.push(...this.rwPoint(rw, sgn * (half - 0.5), y, 0.2), ...GRN, 1.3); L.push(...this.rwPoint(rw, sgn * (half + 2.5), y, 0.2), ...RED, 1.1); }
      }
    }
    for (const e of this.ends) { // approach lights for ILS runways
      if (!e.ils) continue;
      for (let d = 30; d <= 900; d += 30) { const x = e.thr.x - e.dx * d, z = e.thr.z - e.dz * d; L.push(x, this.terrain.groundH(x, z) + 1.0, z, ...W, 1.3); }
      for (const d of [150, 300]) for (let y = -14; y <= 14; y += 2.8) { const x = e.thr.x - e.dx * d - e.dz * y, z = e.thr.z - e.dz * d + e.dx * y; L.push(x, this.terrain.groundH(x, z) + 1.0, z, ...W, 1.1); }
    }
    this.group.add(pointsFrom(L, this.lm));
    // PAPI: four lights left of the runway, 300 m past each threshold. Colours change with the aircraft's glide angle.
    for (const e of this.ends) {
      const px = e.thr.x + e.dx * 300, pz = e.thr.z + e.dz * 300, lx = e.dz, lz = -e.dx, list = [];
      for (let i = 0; i < 4; i++) { const o = e.wid / 2 + 14 + i * 9, x = px + lx * o, z = pz + lz * o; list.push(x, this.terrain.groundH(x, z) + 0.9, z, 1, 1, 1, 2.2); }
      const pts = pointsFrom(list, this.papiMat); this.group.add(pts); this.papi.push({ end: e, pts, bounds: [3.5, 3.17, 2.83, 2.5] });
    }
  }

  buildBuildings(defs) {
    const T = this.terrain;
    const wall = new THREE.MeshStandardMaterial({ color: '#b7bcc2', roughness: 0.7, metalness: 0.1 });
    const glass = new THREE.MeshStandardMaterial({ color: '#4d6b80', roughness: 0.15, metalness: 0.7, emissive: new THREE.Color('#ffcf86'), emissiveIntensity: 0 });
    const hang = new THREE.MeshStandardMaterial({ color: '#9aa1a8', roughness: 0.8, metalness: 0.3 });
    this.emissives.push(glass);
    const parked = [];
    for (const b of this.ap.buildings || []) {
      const y0 = T.groundH(b.x, b.z);
      if (b.type === 'tower') {
        const g = new THREE.Group(); g.position.set(b.x, y0, b.z);
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(b.h * 0.035, b.h * 0.05, b.h, 10), wall); shaft.position.y = b.h / 2; g.add(shaft);
        const cab = new THREE.Mesh(new THREE.CylinderGeometry(b.h * 0.1, b.h * 0.06, b.h * 0.1, 12), glass); cab.position.y = b.h * 1.03; g.add(cab);
        const roof = new THREE.Mesh(new THREE.CylinderGeometry(b.h * 0.105, b.h * 0.105, 0.6, 12), wall); roof.position.y = b.h * 1.09; g.add(roof);
        const radar = new THREE.Mesh(new THREE.BoxGeometry(b.h * 0.12, 0.5, 0.9), new THREE.MeshStandardMaterial({ color: '#cfd3d6' })); radar.position.y = b.h * 1.14; g.add(radar); this.radars.push(radar);
        this.group.add(g); continue;
      }
      const g = new THREE.Group(); g.position.set(b.x, y0, b.z); g.rotation.y = -(b.rot || 0) * DEG;
      if (b.type === 'hangar') { const m = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), hang); m.position.y = b.h / 2; g.add(m); }
      else {
        const m = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), wall); m.position.y = b.h / 2; g.add(m);
        const gl = new THREE.Mesh(new THREE.BoxGeometry(b.w * 1.002, b.h * 0.42, b.d * 1.04), glass); gl.position.y = b.h * 0.58; g.add(gl);
        const roof = new THREE.Mesh(new THREE.BoxGeometry(b.w * 1.02, 0.6, b.d * 1.06), hang); roof.position.y = b.h + 0.2; g.add(roof);
        if (this.ap.tier && /hub/i.test(this.ap.tier) && defs.b738) parked.push(b);
      }
      this.group.add(g);
    }
    const palette = ['#1b4d9b', '#b11f2c', '#2a7a4b', '#e7a321', '#5a3a8c', '#0f6b7a', '#2b2b30'];
    let pi = 0;
    for (const b of parked) {
      const n = Math.min(7, Math.floor(b.w / 95)), rot = (b.rot || 0) * DEG, ax = Math.cos(rot), az = Math.sin(rot), px = -az, pz = ax;
      for (let i = 0; i < n; i++) for (const side of [-1, 1]) {
        if (Math.random() < 0.25) continue;
        const u = -b.w / 2 + 55 + (n === 1 ? 0 : i * (b.w - 110) / (n - 1)), off = b.d / 2 + 38;
        const x = b.x + ax * u + px * side * off, z = b.z + az * u + pz * side * off;
        const def = JSON.parse(JSON.stringify(defs.b738)); def.model.colors.accent = palette[pi++ % palette.length];
        const m = buildAircraft(def);
        m.rotation.y = Math.atan2(-az * side, ax * side); // nose toward the terminal
        m.position.set(x, T.groundH(x, z) + m.userData.groundOffset, z); this.group.add(m);
      }
    }
  }

  buildCities() {
    const T = this.terrain, rnd = mulberry32(strSeed(this.ap.icao + 'c')), items = [], lights = [];
    this.cityZones = this.ap.cities || [];
    for (const c of this.cityZones) {
      for (let i = 0; i < c.n; i++) {
        const a = rnd() * Math.PI * 2, d = c.r * Math.pow(rnd(), 0.7), x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
        const gh = T.heightAt(x, z);
        if (gh < 1.5 || T.padDist(x, z) < 260) continue;
        const k = Math.pow(1 - d / c.r, 2), h = c.hMin + (c.hMax - c.hMin) * (k * rnd() * 1.2 + 0.08 * rnd()), w = 16 + rnd() * 30, dd = 16 + rnd() * 30;
        items.push([x, gh, z, w, Math.min(h, c.hMax), dd]);
        for (let j = 0; j < 4; j++) lights.push(x + (rnd() - 0.5) * w, gh + h * (0.15 + 0.8 * rnd()), z + dd / 2 + 0.3, 1, 0.82 + rnd() * 0.1, 0.5, 2.4);
      }
    }
    if (!items.length) return;
    const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.75, metalness: 0.1 }), items.length), m4 = new THREE.Matrix4(), col = new THREE.Color();
    items.forEach((it, i) => { m4.compose(new THREE.Vector3(it[0], it[1] - 1, it[2]), new THREE.Quaternion(), new THREE.Vector3(it[3], it[4] + 1, it[5])); mesh.setMatrixAt(i, m4); const g = 0.45 + rnd() * 0.4; col.setRGB(g * g, g * g * 1.02, g * g * 1.06); mesh.setColorAt(i, col); });
    mesh.frustumCulled = false; this.group.add(mesh);
    this.group.add(pointsFrom(lights, this.lm));
  }

  buildTrees() {
    const cfg = this.ap.trees; if (!cfg || cfg.density <= 0) return;
    const T = this.terrain, rnd = mulberry32(strSeed(this.ap.icao + 't')), n = Math.floor(cfg.density * 5000), snow = (this.ap.terrain && this.ap.terrain.snowLine) || 99999;
    const pine = cfg.kind === 'pine', geo = pine ? new THREE.ConeGeometry(1, 1, 6) : new THREE.IcosahedronGeometry(1, 0);
    geo.translate(0, pine ? 0.5 : 1, 0);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true }), n), m4 = new THREE.Matrix4(), col = new THREE.Color(), q = new THREE.Quaternion();
    let cnt = 0;
    for (let i = 0; i < n * 2 && cnt < n; i++) {
      const a = rnd() * Math.PI * 2, d = 250 + cfg.radius * Math.sqrt(rnd()), x = Math.cos(a) * d, z = Math.sin(a) * d, gh = T.heightAt(x, z);
      if (gh < 2 || gh > snow - 400 || T.padDist(x, z) < 160) continue;
      if (this.cityZones.some(c => Math.hypot(x - c.x, z - c.z) < c.r * 0.9)) continue;
      const s = 3 + rnd() * 3.5, h = pine ? 10 + rnd() * 9 : 5 + rnd() * 5;
      m4.compose(new THREE.Vector3(x, gh - 0.5, z), q, pine ? new THREE.Vector3(s * 0.7, h, s * 0.7) : new THREE.Vector3(s, h * 0.55, s));
      mesh.setMatrixAt(cnt, m4);
      const g = 0.20 + rnd() * 0.18; col.setRGB(g * g * (cfg.kind === 'eucalyptus' ? 0.9 : 0.55), g * g * 1.45 * (cfg.kind === 'eucalyptus' ? 1.1 : 1), g * g * 0.5); mesh.setColorAt(cnt++, col);
    }
    mesh.count = cnt; mesh.frustumCulled = false; this.group.add(mesh);
  }

  buildWindsock() {
    const rw = this.terrain.layout.runways[0]; if (!rw) return;
    const [x, y, z] = this.rwPoint(rw, -rw.len * 0.25, rw.wid / 2 + 55, 0);
    const g = new THREE.Group(); g.position.set(x, y, z);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 7, 6), new THREE.MeshStandardMaterial({ color: '#d9d9d9' })); pole.position.y = 3.5; g.add(pole);
    const pivot = new THREE.Group(); pivot.position.y = 7; g.add(pivot);
    const geo = new THREE.CylinderGeometry(0.28, 0.75, 3.6, 12, 4, true); geo.rotateZ(-Math.PI / 2); geo.translate(1.8, 0, 0);
    const sock = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#ff6a1a', side: THREE.DoubleSide, roughness: 0.8 })); pivot.add(sock);
    this.sock = { pivot, sock }; this.group.add(g);
  }

  setCondition(cond) { // runway surface look: dry / wet / snow / ice
    for (const m of this.runMats) {
      if (!m.emissive) continue;
      m.roughness = cond === 'dry' ? 0.88 : cond === 'wet' ? 0.28 : cond === 'ice' ? 0.12 : 0.95;
      m.color.setScalar(cond === 'wet' ? 0.72 : 1);
      m.emissive.setRGB(...(cond === 'snow' ? [0.34, 0.36, 0.4] : cond === 'ice' ? [0.1, 0.13, 0.18] : [0, 0, 0]));
    }
  }

  update(ac, wx, night, dt) {
    LIGHT_U.uBright.value = clamp(night * 1.4, 0, 1.4);
    for (const m of this.emissives) m.emissiveIntensity = night * 0.9;
    for (const r of this.radars) r.rotation.y += dt * 2.2;
    if (this.sock) {
      const th = wx.windDir * DEG, sp = wx.windSpeed;
      this.sock.pivot.rotation.y = Math.atan2(-Math.cos(th), -Math.sin(th));
      this.sock.sock.rotation.z = -(1 - clamp(sp / 7, 0, 1)) * 1.25;
    }
    const W = [1, 1, 1], R = [1, 0.12, 0.06];
    for (const p of this.papi) {
      const e = p.end, rx = ac.pos.x - e.thr.x, rz = ac.pos.z - e.thr.z, along = rx * e.dx + rz * e.dz, cross = -rx * e.dz + rz * e.dx, dist = 300 - along;
      const ang = dist > 50 && dist < 12000 && Math.abs(cross) < 2500 ? Math.atan2(ac.pos.y - e.elev, dist) * RAD : 9;
      const a = p.pts.geometry.attributes.aColor;
      for (let i = 0; i < 4; i++) a.setXYZ(i, ...(ang > p.bounds[i] ? W : R));
      a.needsUpdate = true;
    }
  }
}
