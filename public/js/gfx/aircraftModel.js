// Builds a 3D aircraft from the "model" block of its JSON definition. Everything is procedural (no asset files).
// Group frame = body frame: +x right, +y up, +z aft (nose at -z), origin at the reference CG.
import * as THREE from 'three';
import { DEG, clamp } from '../sim/math.js';

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.42, metalness: 0.12, ...o });

// Right-hand half of a tapered, swept wing (x from 0 to half). Flat-shaded hexahedron.
function wingGeo({ half, root, tip, sweep, dih, tRoot, tTip }) {
  const so = half * Math.tan(sweep * DEG), dy = half * Math.tan(dih * DEG);
  const A = [0, tRoot / 2, -root / 2], B = [0, tRoot / 2, root / 2], C = [half, dy + tTip / 2, tip / 2 + so], D = [half, dy + tTip / 2, -tip / 2 + so];
  const E = [0, -tRoot / 2, -root / 2], F = [0, -tRoot / 2, root / 2], G = [half, dy - tTip / 2, tip / 2 + so], H = [half, dy - tTip / 2, -tip / 2 + so];
  const tris = [[A, B, C], [A, C, D], [E, G, F], [E, H, G], [A, D, H], [A, H, E], [B, F, G], [B, G, C], [D, C, G], [D, G, H]];
  const p = []; for (const t of tris) for (const v of t) p.push(...v);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3)); g.computeVertexNormals();
  return g;
}
const chordAt = (w, f) => w.root + (w.tip - w.root) * f;
const leZ = (w, f) => -chordAt(w, f) / 2 + (w.half * Math.tan(w.sweep * DEG)) * f;
const yAt = (w, f) => w.half * Math.tan(w.dih * DEG) * f;

function radiusAt(profile, z) {
  for (let i = 1; i < profile.length; i++) if (z <= profile[i][0]) { const t = (z - profile[i - 1][0]) / (profile[i][0] - profile[i - 1][0]); return profile[i - 1][1] + (profile[i][1] - profile[i - 1][1]) * t; }
  return profile[profile.length - 1][1];
}

// A hinged control surface: pivot at its leading edge, geometry extends aft.
function surface(w, f0, f1, chordFrac, mat, vertical = false) {
  const fm = (f0 + f1) / 2, c = chordFrac * chordAt(w, fm), len = (f1 - f0) * w.half;
  const pivot = new THREE.Group();
  const geo = vertical ? new THREE.BoxGeometry(0.03, len, c) : new THREE.BoxGeometry(len, 0.03, c);
  geo.translate(0, 0, c / 2);
  pivot.add(new THREE.Mesh(geo, mat));
  const z = leZ(w, fm) + chordAt(w, fm) - c, v = yAt(w, fm);
  if (vertical) pivot.position.set(0, w.half * fm, z + (w.half * fm) * 0); else pivot.position.set(w.half * fm, v, z);
  return pivot;
}

function makeProp(r, blades, dark) {
  const g = new THREE.Group(), spin = new THREE.Group();
  for (let i = 0; i < blades; i++) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(r * 0.11, r * 0.96, 0.025), dark); b.position.y = r * 0.5;
    const holder = new THREE.Group(); holder.rotation.z = i * 2 * Math.PI / blades; holder.add(b); spin.add(holder);
  }
  g.add(spin);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 28), new THREE.MeshBasicMaterial({ color: 0x1b1b1b, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
  g.add(disc);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(r * 0.13, r * 0.35, 14), std('#cfd2d6')); cone.rotation.x = -Math.PI / 2; cone.position.z = -r * 0.17; g.add(cone);
  return { group: g, spin, disc };
}

export function buildAircraft(def) {
  const M = def.model, col = M.colors, k = def.geo.b / 11, root = new THREE.Group();
  const body = std(col.body), accent = std(col.accent), trim = std(col.trim), dark = std('#1c1d20', { roughness: 0.6 });
  const glass = std('#0c1a26', { roughness: 0.08, metalness: 0.8 });
  const parts = { props: [], gear: [], lights: {}, ail: [], flap: [], hidden: [] };

  // fuselage
  const pts = M.fuse.profile.map(([z, r]) => new THREE.Vector2(r, -z)).sort((a, b) => a.y - b.y);
  const fgeo = new THREE.LatheGeometry(pts, 22); fgeo.rotateX(-Math.PI / 2);
  const fuse = new THREE.Mesh(fgeo, body); fuse.position.y = M.fuse.y; fuse.scale.y = M.fuse.sy; root.add(fuse); parts.fuse = fuse;
  const maxR = Math.max(...M.fuse.profile.map(p => p[1]));
  // windows
  const cab = M.cabin, nWin = cab.windows ? cab.windows : 4, wg = new THREE.BoxGeometry(0.2 * Math.max(k, 0.7), 0.24 * Math.max(k, 0.7), 0.05);
  const wins = new THREE.InstancedMesh(wg, glass, nWin * 2), m4 = new THREE.Matrix4();
  for (let i = 0; i < nWin; i++) {
    const z = cab.z0 + (cab.z1 - cab.z0) * (nWin === 1 ? 0.5 : i / (nWin - 1)), r = radiusAt(M.fuse.profile, z), h = cab.y - M.fuse.y;
    const sq = Math.sqrt(Math.max(0.2, 1 - (h / (r * M.fuse.sy)) ** 2)), x = r * sq * 0.995;
    for (const s of [-1, 1]) { m4.makeTranslation(s * x, cab.y, z); wins.setMatrixAt(i * 2 + (s > 0 ? 1 : 0), m4); }
  }
  root.add(wins); parts.hidden.push(wins);
  const wsh = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), glass); // windscreen
  wsh.scale.set(maxR * 0.8, maxR * 0.38, maxR * 1.0); wsh.position.set(0, M.fuse.y + maxR * 0.5, def.geo.eye[2] - maxR * 0.25); root.add(wsh); parts.hidden.push(wsh);

  // wing
  const w = { half: M.wing.span / 2, root: M.wing.root, tip: M.wing.tip, sweep: M.wing.sweep, dih: M.wing.dih };
  const wgeo = wingGeo({ ...w, tRoot: M.wing.thick * M.wing.root, tTip: M.wing.thick * M.wing.tip * 0.8 });
  for (const s of [1, -1]) {
    const g = new THREE.Group(); g.scale.x = s; g.position.set(0, M.wing.y, M.wing.z); root.add(g);
    g.add(new THREE.Mesh(wgeo, body));
    const ail = surface(w, 0.58, 0.95, 0.26, accent), flp = surface(w, 0.12, 0.5, 0.26, trim);
    g.add(ail, flp); parts.ail.push({ node: ail, s }); parts.flap.push(flp);
    if (M.wing.winglet) { const wl = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.2, 1.2), accent); wl.position.set(w.half, yAt(w, 1) + 1.0, leZ(w, 1) + 1.1); wl.rotation.z = s * 0; g.add(wl); }
    // nav light at the tip
    const tipPos = new THREE.Vector3(s * w.half, M.wing.y + yAt(w, 1), M.wing.z + leZ(w, 1) + 0.4);
    parts.lights[s > 0 ? 'navR' : 'navL'] = tipPos;
  }
  if (M.wing.strut) for (const s of [1, -1]) { // high-wing lift struts
    const st = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 6), std('#cfd2d6')); const a = new THREE.Vector3(s * 0.55, M.fuse.y - 0.35, M.wing.z), b = new THREE.Vector3(s * w.half * 0.45, M.wing.y - 0.05, M.wing.z);
    st.position.copy(a).add(b).multiplyScalar(0.5); st.scale.y = a.distanceTo(b); st.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); root.add(st);
  }

  // tail surfaces
  const ht = { half: M.htail.span / 2, root: M.htail.root, tip: M.htail.tip, sweep: M.htail.sweep, dih: 0 };
  const hgeo = wingGeo({ ...ht, tRoot: M.htail.thick * M.htail.root, tTip: M.htail.thick * M.htail.tip });
  parts.elev = [];
  for (const s of [1, -1]) {
    const g = new THREE.Group(); g.scale.x = s; g.position.set(0, M.htail.y, M.htail.z); root.add(g); g.add(new THREE.Mesh(hgeo, body));
    const el = surface(ht, 0.08, 0.95, 0.32, body); g.add(el); parts.elev.push(el);
  }
  const vt = { half: M.vtail.h, root: M.vtail.root, tip: M.vtail.tip, sweep: M.vtail.sweep, dih: 0 };
  const vgeo = wingGeo({ ...vt, tRoot: 0.1 * M.vtail.root, tTip: 0.07 * M.vtail.tip }); vgeo.rotateZ(Math.PI / 2);
  const vg = new THREE.Group(); vg.position.set(0, M.vtail.y, M.vtail.z); root.add(vg); vg.add(new THREE.Mesh(vgeo, accent));
  parts.rud = new THREE.Group(); { // rudder: vertical hinge line at the trailing edge, 30% chord
    const f0 = 0.05, f1 = 0.95, fm = 0.5, c = 0.3 * chordAt(vt, fm), len = (f1 - f0) * vt.half;
    const geo = new THREE.BoxGeometry(0.035, len, c); geo.translate(0, 0, c / 2);
    parts.rud.add(new THREE.Mesh(geo, accent)); parts.rud.position.set(0, vt.half * fm, leZ(vt, fm) + chordAt(vt, fm) - c); vg.add(parts.rud);
  }
  parts.lights.tail = new THREE.Vector3(0, M.vtail.y + M.vtail.h * 0.3, M.vtail.z + M.vtail.root * 0.5 + M.vtail.h * Math.tan(M.vtail.sweep * DEG) * 0.3);
  parts.lights.beacon = new THREE.Vector3(0, M.fuse.y + maxR * M.fuse.sy + 0.05, 0.5);

  // engines
  M.engines.forEach((e, i) => {
    if (e.kind === 'prop') {
      const cowl = new THREE.Mesh(new THREE.SphereGeometry(e.cowlR, 16, 12), body); cowl.scale.z = e.cowlLen / e.cowlR * 0.9; cowl.position.set(e.x, e.y, e.z + e.cowlLen * 0.5); root.add(cowl);
      const p = makeProp(e.r, e.blades, dark); p.group.position.set(e.x, e.y, e.z); root.add(p.group); parts.props[i] = p;
    } else if (e.kind === 'turboprop') {
      const nac = new THREE.Mesh(new THREE.CylinderGeometry(e.r * 0.85, e.r, e.len, 16), body); nac.rotation.x = Math.PI / 2; nac.position.set(e.x, e.y, e.z + e.len * 0.5 - 0.2); root.add(nac);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(e.r * 0.85, 14, 10), trim); nose.scale.z = 1.6; nose.position.set(e.x, e.y, e.z - 0.1); root.add(nose);
      const p = makeProp(e.propR, e.blades, dark); p.group.position.set(e.x, e.y, e.propZ); root.add(p.group); parts.props[i] = p;
    } else { // turbofan nacelle
      const nac = new THREE.Mesh(new THREE.CylinderGeometry(e.r * 0.92, e.r, e.len, 22, 1, true), std(col.trim === '#2b2b30' ? '#d9dadc' : col.body, { side: THREE.DoubleSide })); nac.rotation.x = Math.PI / 2; nac.position.set(e.x, e.y, e.z); root.add(nac);
      const fan = new THREE.Mesh(new THREE.CircleGeometry(e.r * 0.88, 20), dark); fan.position.set(e.x, e.y, e.z - e.len * 0.5 + 0.12); fan.rotation.y = Math.PI; root.add(fan);
      const ex = new THREE.Mesh(new THREE.ConeGeometry(e.r * 0.45, e.len * 0.35, 14), std('#55585c')); ex.rotation.x = -Math.PI / 2; ex.position.set(e.x, e.y, e.z + e.len * 0.5 + 0.1); root.add(ex);
      if (Math.abs(e.y - M.fuse.y) > 0.3 && e.z > 2) { // rear pylon to the fuselage
        const py = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(e.x) - 0.5, 0.16, e.len * 0.6), body); py.position.set(e.x * 0.55, e.y - 0.05, e.z); root.add(py);
      } else if (e.y < M.wing.y + 0.2 && Math.abs(e.x) > 2) { // underwing pylon
        const py = new THREE.Mesh(new THREE.BoxGeometry(0.25, e.y > M.wing.y ? 0.1 : (M.wing.y - e.y), 1.6), body); py.position.set(e.x, (e.y + M.wing.y) / 2, e.z + 0.9); root.add(py);
      }
    }
  });

  // landing gear
  const fuseBottom = M.fuse.y - maxR * M.fuse.sy + 0.15, wheelMat = std('#18181a', { roughness: 0.9 });
  def.gear.pts.forEach(L => {
    const top = Math.max(fuseBottom, L.pos[1] + 0.35), g = new THREE.Group(), len = top - (L.pos[1] + L.r);
    g.position.set(L.pos[0], top, L.pos[2]);
    const sr = Math.max(0.035, L.r * 0.16);
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(sr, sr * 1.3, len, 8), std('#b9bcc0')); strut.position.y = -len / 2; g.add(strut);
    const wheels = def.mass.mtow > 20000 && L.n !== 'nose' ? [-0.3, 0.3] : (def.mass.mtow > 20000 ? [-0.2, 0.2] : [0]);
    for (const wx of wheels) {
      const wh = new THREE.Mesh(new THREE.CylinderGeometry(L.r, L.r, L.r * 0.7, 18), wheelMat); wh.rotation.z = Math.PI / 2; wh.position.set(wx, -len, 0); g.add(wh);
    }
    if (M.fixedGear && L.n !== 'nose') { const pant = new THREE.Mesh(new THREE.SphereGeometry(L.r * 1.3, 10, 8), body); pant.scale.set(0.5, 1, 1.9); pant.position.set(0, -len, 0); g.add(pant); }
    root.add(g); parts.gear.push({ group: g, top, leg: L, retract: def.gear.retract, side: Math.sign(L.pos[0]) });
  });

  // navigation / strobe / beacon lights, landing light
  const mkLight = (c, r) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), new THREE.MeshBasicMaterial({ color: c })); root.add(m); return m; };
  const lr = 0.07 + 0.06 * k;
  parts.lamp = { navL: mkLight(0xff2a1a, lr), navR: mkLight(0x20ff50, lr), tail: mkLight(0xffffff, lr), beacon: mkLight(0xff2a1a, lr * 1.2), strobeL: mkLight(0xffffff, lr * 1.4), strobeR: mkLight(0xffffff, lr * 1.4) };
  parts.lamp.navL.position.copy(parts.lights.navL); parts.lamp.navR.position.copy(parts.lights.navR); parts.lamp.tail.position.copy(parts.lights.tail);
  parts.lamp.beacon.position.copy(parts.lights.beacon); parts.lamp.strobeL.position.copy(parts.lights.navL); parts.lamp.strobeR.position.copy(parts.lights.navR);
  const noseGear = def.gear.pts[0];
  const spot = new THREE.SpotLight(0xfff4e0, 0, 900, 0.34, 0.55, 2); spot.position.set(0, noseGear.pos[2] ? noseGear.pos[1] + 0.9 : 0, noseGear.pos[2]);
  const tgt = new THREE.Object3D(); tgt.position.set(0, -6, -120); root.add(spot, tgt); spot.target = tgt; parts.spot = spot;

  // cockpit frame (only shown in the cockpit camera)
  const cock = new THREE.Group(), eye = def.geo.eye, cm = std('#101114', { roughness: 0.9 });
  const gl = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.3, 0.7), cm); gl.position.set(0, eye[1] - 0.3, eye[2] - 0.65); cock.add(gl);
  for (const s of [-1, 1]) {
    const pil = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.8, 0.07), cm); pil.position.set(s * 0.62, eye[1] + 0.12, eye[2] - 0.8); pil.rotation.z = -s * 0.2; cock.add(pil);
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 1.6), cm); side.position.set(s * 0.9, eye[1] - 0.05, eye[2] - 0.1); cock.add(side);
  }
  const hdr = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 1.5), cm); hdr.position.set(0, eye[1] + 0.58, eye[2] - 0.1); cock.add(hdr);
  cock.visible = false; root.add(cock); parts.cockpit = cock;

  parts.groundOffset = -Math.min(...def.gear.pts.map(p => p.pos[1])) - (def.gear.sd || 0.12) * 0.9;
  parts.setCockpit = on => { fuse.visible = !on; for (const o of parts.hidden) o.visible = !on; cock.visible = on; };

  // per-frame animation from the simulation state
  parts.update = (ac, dt, nightK) => {
    const s = ac.surf, t = ac.time;
    for (const a of parts.ail) a.node.rotation.x = -a.s * s.ail * 0.38; // right aileron up for roll right
    for (const f of parts.flap) f.rotation.x = s.flap * DEG * 0.9;
    for (const e of parts.elev) e.rotation.x = -(s.ele + 0.5 * ac.c.trim) * 0.4;
    parts.rud.rotation.y = -s.rud * 0.5;
    parts.props.forEach((p, i) => {
      if (!p) return; const eng = ac.engines[i], w = (eng.running ? eng.rpm : eng.rpm * 0.1) * 2 * Math.PI / 60;
      p.spin.rotation.z -= w * dt * 0.2 * (eng.d.dir || 1);
      const f = clamp((w - 30) / 120, 0, 1); p.disc.material.opacity = f * 0.32; p.spin.visible = f < 0.8;
    });
    for (const g of parts.gear) {
      const ext = g.retract ? ac.surf.gear : 1; g.group.visible = ext > 0.02;
      const turn = (1 - ext) * Math.PI / 2;
      g.group.rotation.set(g.leg.n === 'nose' ? turn : 0, 0, g.leg.n === 'nose' ? 0 : -g.side * turn);
      g.group.position.y = g.top + (ac.legs.find(l => l.n === g.leg.n)?.comp || 0);
    }
    const L = ac.sys.lights, on = ac.sys.battery;
    const blink = (t * 1.0) % 1;
    parts.lamp.navL.visible = parts.lamp.navR.visible = parts.lamp.tail.visible = on && L.nav;
    parts.lamp.beacon.visible = on && L.beacon && blink < 0.18;
    parts.lamp.strobeL.visible = parts.lamp.strobeR.visible = on && L.strobe && ((t * 1.7) % 1 < 0.06 || ((t * 1.7) % 1 > 0.15 && (t * 1.7) % 1 < 0.21));
    parts.spot.intensity = on && (L.landing || L.taxi) ? (L.landing ? 40000 : 8000) : 0;
  };
  root.userData = parts;
  return root;
}
