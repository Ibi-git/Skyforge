// 2D instrument panel drawn on a canvas. C172 gets a classic six-pack; the others get a glass PFD + MFD + engine display.
import { DEG, RAD, FT, KT, NM, clamp, wrap180, wrap360, smooth } from '../sim/math.js';
import { ilsDeviation } from '../sim/nav.js';

const W = 1100, H = 240, TAU = Math.PI * 2, r = d => d * DEG;
const C = { bg: '#14171b', face: '#0a0c0e', ring: '#4a525b', white: '#e8ebee', amber: '#ffb000', green: '#38e07b', red: '#ff4a3d', cyan: '#4fd8ff', mag: '#ff5fd2', sky: '#2e7fc2', gnd: '#7a5330', dim: '#6c7680' };
const RANGES = [2000, 5000, 10000, 20000, 40000, 80000, 160000];

export class Panel {
  constructor(canvas, hooks) {
    this.cv = canvas; this.g = canvas.getContext('2d'); this.hooks = hooks;
    this.rangeIdx = 3; this.headingUp = true; this.lastHdg = 0; this.turn = 0; this.terr = { t: -9, data: null };
    const dpr = Math.min(window.devicePixelRatio || 1, 2); canvas.width = W * dpr; canvas.height = H * dpr; this.dpr = dpr;
    canvas.addEventListener('click', e => this.click(e));
    canvas.addEventListener('wheel', e => { if (this.inMap(e)) { e.preventDefault(); this.zoom(e.deltaY > 0 ? 1 : -1); } }, { passive: false });
    this.mapRect = { x: 0, y: 0, w: 1, h: 1 };
  }
  zoom(d) { this.rangeIdx = clamp(this.rangeIdx + d, 0, RANGES.length - 1); }
  toLocal(e) { const b = this.cv.getBoundingClientRect(); return { x: (e.clientX - b.left) / b.width * W, y: (e.clientY - b.top) / b.height * H }; }
  inMap(e) { const p = this.toLocal(e), m = this.mapRect; return p.x > m.x && p.x < m.x + m.w && p.y > m.y && p.y < m.y + m.h; }
  click(e) {
    if (!this.inMap(e) || !this.st) return;
    const p = this.toLocal(e), m = this.mapRect, ac = this.st.ac, sc = Math.min(m.w, m.h) / 2 / RANGES[this.rangeIdx];
    let dx = (p.x - (m.x + m.w / 2)) / sc, dz = (p.y - (m.y + m.h / 2)) / sc;
    if (this.headingUp) { const h = ac.s.hdg * DEG, c = Math.cos(h), s = Math.sin(h); [dx, dz] = [dx * c + dz * s, -dx * s + dz * c]; }
    this.hooks.addWaypoint(ac.pos.x + dx, ac.pos.z + dz);
  }

  // ------------------------------------------------------------------ main
  draw(st, t) {
    this.st = st; const g = this.g, ac = st.ac, s = ac.s;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#272c32'; g.lineWidth = 2; g.strokeRect(1, 1, W - 2, H - 2);
    const hd = s.hdg; let dh = wrap180(hd - this.lastHdg); this.lastHdg = hd; this.turn += (dh / Math.max(st.dt, 0.008) - this.turn) * 0.08;
    const powered = ac.sys.battery, avi = powered && ac.sys.avionics;
    if (!powered) { g.fillStyle = '#555'; g.font = '16px sans-serif'; g.fillText('ELECTRICAL POWER OFF — switch BATTERY on (Y panel)', 330, 120); return; }
    if (ac.def.panel === 'steam') this.steam(st, t); else this.glass(st, t, avi);
  }

  // ------------------------------------------------------------------ gauge helpers
  dial(cx, cy, rad) { const g = this.g; g.fillStyle = C.face; g.beginPath(); g.arc(cx, cy, rad, 0, TAU); g.fill(); g.strokeStyle = C.ring; g.lineWidth = 3; g.stroke(); }
  ang(v, v0, v1, a0, a1) { return r(a0 + (clamp(v, v0, v1) - v0) / (v1 - v0) * (a1 - a0)); } // 0 deg = up, clockwise
  pt(cx, cy, rad, a) { return [cx + Math.sin(a) * rad, cy - Math.cos(a) * rad]; }
  ticks(cx, cy, rad, v0, v1, a0, a1, major, minor, fmt, fs = 11) {
    const g = this.g; g.strokeStyle = C.white; g.fillStyle = C.white; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `${fs}px sans-serif`;
    for (let v = v0; v <= v1 + 1e-6; v += minor) {
      const a = this.ang(v, v0, v1, a0, a1), isMaj = Math.abs(v / major - Math.round(v / major)) < 1e-6, [x1, y1] = this.pt(cx, cy, rad - 3, a), [x2, y2] = this.pt(cx, cy, rad - (isMaj ? 12 : 7), a);
      g.lineWidth = isMaj ? 2 : 1; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      if (isMaj && fmt) { const [tx, ty] = this.pt(cx, cy, rad - 23, a); g.fillText(fmt(v), tx, ty); }
    }
  }
  arc(cx, cy, rad, a, b, color, w = 4) { const g = this.g; g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.arc(cx, cy, rad, a - Math.PI / 2, b - Math.PI / 2); g.stroke(); }
  needle(cx, cy, rad, a, w = 3, color = C.white, tail = 10) {
    const g = this.g, [x, y] = this.pt(cx, cy, rad, a), [x2, y2] = this.pt(cx, cy, -tail, a);
    g.strokeStyle = color; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x2, y2); g.lineTo(x, y); g.stroke(); g.lineCap = 'butt';
    g.fillStyle = '#222'; g.beginPath(); g.arc(cx, cy, 4, 0, TAU); g.fill();
  }
  label(txt, x, y, color = C.dim, size = 10, align = 'center') { const g = this.g; g.fillStyle = color; g.font = `${size}px sans-serif`; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(txt, x, y); }

  // ------------------------------------------------------------------ individual instruments
  asi(cx, cy, rad, ac) {
    const g = this.g, L = ac.def.limits, F = ac.def.flaps, v = ac.s.ias, a0 = 20, a1 = 340, vmax = 180, A = x => this.ang(x, 0, vmax, a0, a1);
    this.dial(cx, cy, rad); const sp = ac.refSpeeds();
    this.arc(cx, cy, rad - 6, A(Math.round(sp.vs0)), A(F.vfe[F.vfe.length - 1] < 900 ? F.vfe[F.vfe.length - 1] : 85), C.white, 5);
    this.arc(cx, cy, rad - 10, A(Math.round(sp.vs1)), A(L.vno), C.green, 5); this.arc(cx, cy, rad - 10, A(L.vno), A(L.vne), C.amber, 5);
    const [rx, ry] = this.pt(cx, cy, rad - 6, A(L.vne)), [rx2, ry2] = this.pt(cx, cy, rad - 16, A(L.vne)); g.strokeStyle = C.red; g.lineWidth = 3; g.beginPath(); g.moveTo(rx, ry); g.lineTo(rx2, ry2); g.stroke();
    this.ticks(cx, cy, rad, 0, vmax, a0, a1, 20, 10, v => v, 11); this.label('AIRSPEED', cx, cy - rad * 0.38); this.label('KNOTS', cx, cy + rad * 0.38);
    this.needle(cx, cy, rad - 14, A(v), 3, C.white);
  }
  attitude(cx, cy, rad, s, glass = false) {
    const g = this.g, ppd = rad / 28; g.save(); g.beginPath(); g.arc(cx, cy, rad, 0, TAU); g.clip();
    g.translate(cx, cy); g.rotate(-s.roll * DEG); g.translate(0, s.pitch * ppd);
    g.fillStyle = C.sky; g.fillRect(-rad * 2, -rad * 3, rad * 4, rad * 3); g.fillStyle = C.gnd; g.fillRect(-rad * 2, 0, rad * 4, rad * 3);
    g.strokeStyle = C.white; g.fillStyle = C.white; g.lineWidth = 2; g.beginPath(); g.moveTo(-rad * 2, 0); g.lineTo(rad * 2, 0); g.stroke();
    g.font = '10px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let p = -30; p <= 30; p += 5) { if (!p) continue; const w = p % 10 === 0 ? rad * 0.42 : rad * 0.2; g.lineWidth = 1.5; g.beginPath(); g.moveTo(-w, -p * ppd); g.lineTo(w, -p * ppd); g.stroke(); if (p % 10 === 0) { g.fillText(Math.abs(p), -w - 10, -p * ppd); g.fillText(Math.abs(p), w + 10, -p * ppd); } }
    g.restore();
    g.strokeStyle = C.white; g.lineWidth = 1.5; for (const b of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) { const a = r(b), [x1, y1] = this.pt(cx, cy, rad - 3, a), [x2, y2] = this.pt(cx, cy, rad - (b % 30 === 0 ? 14 : 8), a); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
    const [px, py] = this.pt(cx, cy, rad - 4, -s.roll * DEG); g.fillStyle = C.amber; g.beginPath(); g.moveTo(px, py); g.lineTo(px - 6, py + 12); g.lineTo(px + 6, py + 12); g.fill();
    g.strokeStyle = C.amber; g.lineWidth = 4; g.beginPath(); g.moveTo(cx - rad * 0.55, cy); g.lineTo(cx - rad * 0.2, cy); g.lineTo(cx - rad * 0.2, cy + 7); g.moveTo(cx + rad * 0.55, cy); g.lineTo(cx + rad * 0.2, cy); g.lineTo(cx + rad * 0.2, cy + 7); g.stroke();
    g.fillStyle = C.amber; g.fillRect(cx - 3, cy - 3, 6, 6);
    g.strokeStyle = C.ring; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, rad, 0, TAU); g.stroke();
  }
  altimeter(cx, cy, rad, ac) {
    const ft = ac.s.indAlt / FT; this.dial(cx, cy, rad); this.ticks(cx, cy, rad, 0, 10, 0, 360 - 36, 1, 1, v => v % 10, 13);
    for (let v = 0; v <= 10; v += 0.5) { /* minor ticks handled by major set */ }
    this.label('ALT', cx, cy - rad * 0.4); this.label(ac.baro.toFixed(0) + ' hPa', cx + rad * 0.38, cy + rad * 0.02, C.amber, 10);
    const a = v => r(((v % 10) + 10) % 10 * 36);
    this.needle(cx, cy, rad * 0.55, a(ft / 1000), 6, C.white, 6); this.needle(cx, cy, rad - 12, a(ft / 100), 3, C.white, 10);
    this.label(Math.round(ft) + ' ft', cx, cy + rad * 0.55, C.green, 11);
  }
  turnCoord(cx, cy, rad, s, ay) {
    const g = this.g; this.dial(cx, cy, rad); const t = clamp(this.turn / 3, -1, 1) * 20 * DEG;
    g.save(); g.translate(cx, cy); g.rotate(t); g.strokeStyle = C.white; g.fillStyle = C.white; g.lineWidth = 4;
    g.beginPath(); g.moveTo(-rad * 0.7, 0); g.lineTo(rad * 0.7, 0); g.stroke(); g.beginPath(); g.moveTo(0, -rad * 0.28); g.lineTo(0, 0); g.stroke(); g.beginPath(); g.arc(0, 0, 6, 0, TAU); g.fill();
    g.restore(); g.strokeStyle = C.white; g.lineWidth = 2; for (const x of [-20, 20]) { g.beginPath(); g.moveTo(cx + x * 2.2, cy - rad * 0.55); g.lineTo(cx + x * 2.2, cy - rad * 0.45); g.stroke(); }
    g.fillStyle = '#05080a'; g.fillRect(cx - rad * 0.5, cy + rad * 0.45, rad, 14); g.fillStyle = C.white; g.beginPath(); g.arc(cx + clamp(ay * 90, -rad * 0.4, rad * 0.4), cy + rad * 0.45 + 7, 6, 0, TAU); g.fill();
    g.strokeStyle = C.white; g.beginPath(); g.moveTo(cx - 8, cy + rad * 0.45); g.lineTo(cx - 8, cy + rad * 0.45 + 14); g.moveTo(cx + 8, cy + rad * 0.45); g.lineTo(cx + 8, cy + rad * 0.45 + 14); g.stroke();
    this.label('TURN COORD', cx, cy - rad * 0.7); this.label('2 MIN', cx, cy + rad * 0.82);
  }
  dg(cx, cy, rad, hdg, bug) {
    const g = this.g; this.dial(cx, cy, rad); g.save(); g.translate(cx, cy); g.rotate(-hdg * DEG);
    g.strokeStyle = C.white; g.fillStyle = C.white; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let d = 0; d < 360; d += 5) { const maj = d % 10 === 0; g.lineWidth = maj ? 2 : 1; g.save(); g.rotate(d * DEG); g.beginPath(); g.moveTo(0, -rad + 3); g.lineTo(0, -rad + (maj ? 13 : 8)); g.stroke();
      if (d % 30 === 0) { g.font = 'bold 13px sans-serif'; g.fillText(d % 90 === 0 ? 'NESW'[d / 90] : d / 10, 0, -rad + 26); } g.restore(); }
    g.save(); g.rotate(bug * DEG); g.fillStyle = C.mag; g.fillRect(-6, -rad + 1, 12, 8); g.restore(); g.restore();
    g.fillStyle = C.amber; g.beginPath(); g.moveTo(cx, cy - rad + 4); g.lineTo(cx - 5, cy - rad + 15); g.lineTo(cx + 5, cy - rad + 15); g.fill();
    g.strokeStyle = C.white; g.lineWidth = 3; g.beginPath(); g.moveTo(cx - 20, cy + 4); g.lineTo(cx + 20, cy + 4); g.moveTo(cx, cy - 14); g.lineTo(cx, cy + 22); g.moveTo(cx - 8, cy + 18); g.lineTo(cx + 8, cy + 18); g.stroke();
    this.label(String(Math.round(hdg) % 360).padStart(3, '0') + '°', cx, cy - rad * 0.4, C.green, 12);
  }
  vsi(cx, cy, rad, vs) {
    this.dial(cx, cy, rad); const A = v => r(270 + clamp(v, -2000, 2000) / 2000 * 150), g = this.g; g.strokeStyle = C.white; g.fillStyle = C.white; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '11px sans-serif';
    for (let v = -2000; v <= 2000; v += 250) { const maj = v % 500 === 0, a = A(v), [x1, y1] = this.pt(cx, cy, rad - 3, a), [x2, y2] = this.pt(cx, cy, rad - (maj ? 12 : 7), a); g.lineWidth = maj ? 2 : 1; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); if (v % 1000 === 0 || Math.abs(v) === 500) { const [tx, ty] = this.pt(cx, cy, rad - 23, a); g.fillText(Math.abs(v) / 100, tx, ty); } }
    this.label('VERT SPEED', cx, cy - rad * 0.4); this.label('x100 FPM', cx, cy + rad * 0.5); this.needle(cx, cy, rad - 12, A(vs / FPM_), 3, C.white, 6);
  }
  arcGauge(cx, cy, rad, v, v0, v1, name, text, zones = []) {
    const g = this.g, a0 = -120, a1 = 120; this.dial(cx, cy, rad);
    for (const [z0, z1, col] of zones) this.arc(cx, cy, rad - 5, this.ang(z0, v0, v1, a0, a1), this.ang(z1, v0, v1, a0, a1), col, 5);
    const big = (v1 - v0) / 4; this.ticks(cx, cy, rad, v0, v1, a0, a1, big, big / 2, null);
    this.needle(cx, cy, rad - 8, this.ang(v, v0, v1, a0, a1), 3, C.white, 4);
    this.label(name, cx, cy - rad * 0.35, C.dim, 10); this.label(text, cx, cy + rad * 0.55, C.green, 12);
  }
  bar(x, y, w, h, frac, name, text, col = C.green) {
    const g = this.g; g.fillStyle = '#05080a'; g.fillRect(x, y, w, h); g.fillStyle = col; g.fillRect(x + 1, y + h - (h - 2) * clamp(frac, 0, 1) - 1, w - 2, (h - 2) * clamp(frac, 0, 1));
    g.strokeStyle = C.ring; g.lineWidth = 1; g.strokeRect(x, y, w, h); this.label(name, x + w / 2, y - 7, C.dim, 10); this.label(text, x + w / 2, y + h + 9, C.white, 10);
  }

  // ------------------------------------------------------------------ C172 steam panel
  steam(st, t) {
    const ac = st.ac, s = ac.s, g = this.g, R = 58, e = ac.engines[0];
    this.asi(78, 70, R, ac); this.attitude(214, 70, R, s); this.altimeter(350, 70, R, ac);
    this.turnCoord(78, 178, R, s, s.ay); this.dg(214, 178, R, s.hdg, st.ap.tgt.hdg); this.vsi(350, 178, R, s.vs);
    // engine & fuel cluster
    this.arcGauge(780, 70, 52, e.rpm, 0, 3000, 'RPM', Math.round(e.rpm / 10) * 10, [[2100, 2700, C.green], [2700, 3000, C.red]]);
    this.arcGauge(890, 70, 52, 1000 + e.temp * 700, 1000, 1700, 'EGT °F', Math.round(1000 + e.temp * 700), [[1000, 1500, C.green], [1500, 1700, C.red]]);
    this.arcGauge(1000, 70, 52, 120 + e.temp * 100, 100, 250, 'OIL °F', Math.round(120 + e.temp * 100), [[100, 118, C.amber], [118, 245, C.green], [245, 250, C.red]]);
    const fq = ac.fuel / ac.def.mass.fuelMax; this.bar(740, 150, 22, 60, fq, 'FUEL L', Math.round(ac.fuel / 0.72 / 2) + ' L', fq < 0.1 ? C.red : C.green); this.bar(790, 150, 22, 60, fq, 'FUEL R', Math.round(ac.fuel / 0.72 / 2) + ' L', fq < 0.1 ? C.red : C.green);
    this.label('FF ' + Math.round(ac.flow / 0.72 * 3600) + ' L/h', 880, 150, C.green, 12); this.label('THR ' + Math.round(ac.c.throttle[0] * 100) + '%', 880, 170, C.white, 12);
    this.label('FLAPS ' + Math.round(ac.surf.flap) + '°', 970, 150, C.white, 12); this.label('TRIM ' + (ac.c.trim * 100).toFixed(0), 970, 170, C.white, 12);
    this.label((ac.c.parking ? 'PARK BRAKE ' : '') + (s.warn && s.warn.stall ? 'STALL ' : ''), 880, 195, C.red, 13);
    this.label(`GS ${Math.round(s.gs / KT)} kt   TRK ${String(Math.round(s.track)).padStart(3, '0')}°   G ${s.gload.toFixed(1)}`, 880, 215, C.dim, 11);
    this.map(430, 12, 290, 216, st, t);
  }

  // ------------------------------------------------------------------ glass cockpit
  glass(st, t, avi) {
    const ac = st.ac, s = ac.s, g = this.g;
    if (!avi) { this.label('AVIONICS OFF', 330, 120, C.amber, 18); return; }
    this.pfd(12, 8, 400, 224, st, t); this.map(424, 12, 280, 216, st, t); this.eicas(716, 8, 376, 224, st);
  }
  pfd(x, y, w, h, st, t) {
    const g = this.g, ac = st.ac, s = ac.s, ap = st.ap, cx = x + w / 2, cy = y + h * 0.5;
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
    // attitude fills the PFD
    g.save(); g.translate(cx, cy); g.rotate(-s.roll * DEG); const ppd = 4.6; g.translate(0, s.pitch * ppd);
    g.fillStyle = '#2f86cf'; g.fillRect(-400, -600, 800, 600); g.fillStyle = '#7b5535'; g.fillRect(-400, 0, 800, 600);
    g.strokeStyle = C.white; g.fillStyle = C.white; g.lineWidth = 2; g.beginPath(); g.moveTo(-400, 0); g.lineTo(400, 0); g.stroke(); g.font = '11px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let p = -30; p <= 30; p += 2.5) { if (!p) continue; const m = p % 10 === 0, hf = p % 5 === 0, ww = m ? 46 : hf ? 24 : 12; g.lineWidth = 1.5; g.beginPath(); g.moveTo(-ww, -p * ppd); g.lineTo(ww, -p * ppd); g.stroke(); if (m) { g.fillText(Math.abs(p), -ww - 12, -p * ppd); g.fillText(Math.abs(p), ww + 12, -p * ppd); } }
    g.restore();
    g.strokeStyle = C.white; g.lineWidth = 2; for (const b of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) { const a = r(b), [x1, y1] = this.pt(cx, cy, 78, a), [x2, y2] = this.pt(cx, cy, 78 - (b % 30 === 0 ? 14 : 8), a); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
    const [px, py] = this.pt(cx, cy, 77, -s.roll * DEG); g.fillStyle = C.amber; g.beginPath(); g.moveTo(px, py + 1); g.lineTo(px - 6, py + 13); g.lineTo(px + 6, py + 13); g.fill();
    g.strokeStyle = C.amber; g.lineWidth = 4; g.beginPath(); g.moveTo(cx - 50, cy); g.lineTo(cx - 20, cy); g.lineTo(cx - 20, cy + 8); g.moveTo(cx + 50, cy); g.lineTo(cx + 20, cy); g.lineTo(cx + 20, cy + 8); g.stroke(); g.fillStyle = C.amber; g.fillRect(cx - 3, cy - 3, 6, 6);
    // speed tape
    g.fillStyle = 'rgba(8,10,12,0.62)'; g.fillRect(x, y + 20, 54, h - 52); const ias = s.ias, ppk = 3.1, sp = ac.refSpeeds();
    g.save(); g.beginPath(); g.rect(x, y + 20, 54, h - 52); g.clip(); g.fillStyle = C.white; g.strokeStyle = C.white; g.font = '12px sans-serif'; g.textAlign = 'right'; g.textBaseline = 'middle';
    const ym = v => cy + (ias - v) * ppk;
    for (let v = Math.max(0, Math.floor((ias - 45) / 10) * 10); v < ias + 45; v += 10) { g.beginPath(); g.moveTo(x + 54, ym(v)); g.lineTo(x + 44, ym(v)); g.stroke(); if (v % 20 === 0) g.fillText(v, x + 40, ym(v)); }
    g.fillStyle = C.red; g.fillRect(x + 50, ym(Math.round(sp.vs1 * 1.0)), 4, 600); g.fillRect(x + 50, ym(ac.def.limits.vne) - 600, 4, 600);
    const bug = (v, col, tx) => { g.fillStyle = col; g.fillRect(x + 36, ym(v) - 1.5, 18, 3); g.font = '10px sans-serif'; g.textAlign = 'left'; g.fillText(tx, x + 2, ym(v)); };
    if (ac.s.onGround || ias < sp.vr + 30) bug(sp.vr, C.cyan, 'R'); bug(sp.vref, C.cyan, 'REF'); if (ap.athr || ap.on) bug(ap.tgt.ias, C.mag, '');
    g.restore();
    g.fillStyle = '#000'; g.fillRect(x, cy - 12, 52, 24); g.strokeStyle = C.white; g.strokeRect(x, cy - 12, 52, 24); g.fillStyle = C.green; g.font = 'bold 16px sans-serif'; g.textAlign = 'center'; g.fillText(Math.round(ias), x + 26, cy + 1);
    this.label('GS ' + Math.round(s.gs / KT), x + 27, y + h - 38, C.white, 11); this.label('M ' + s.mach.toFixed(2), x + 27, y + h - 24, C.white, 11);
    // altitude tape
    const ax = x + w - 62; g.fillStyle = 'rgba(8,10,12,0.62)'; g.fillRect(ax, y + 20, 62, h - 52); const alt = s.indAlt / FT, ppf = 0.36;
    g.save(); g.beginPath(); g.rect(ax, y + 20, 62, h - 52); g.clip(); g.fillStyle = C.white; g.strokeStyle = C.white; g.font = '12px sans-serif'; g.textAlign = 'left';
    const ya = v => cy - (v - alt) * ppf;
    for (let v = Math.floor((alt - 300) / 100) * 100; v < alt + 300; v += 100) { g.beginPath(); g.moveTo(ax, ya(v)); g.lineTo(ax + 10, ya(v)); g.stroke(); if (v % 200 === 0) g.fillText(v, ax + 14, ya(v)); }
    g.fillStyle = C.mag; if (ap.on || ap.tgt.alt) g.fillRect(ax, ya(ap.tgt.alt / FT) - 2, 12, 4); g.restore();
    g.fillStyle = '#000'; g.fillRect(ax, cy - 12, 62, 24); g.strokeStyle = C.white; g.strokeRect(ax, cy - 12, 62, 24); g.fillStyle = C.green; g.font = 'bold 16px sans-serif'; g.textAlign = 'center'; g.fillText(Math.round(alt), ax + 31, cy + 1);
    this.label(ac.baro.toFixed(0) + ' hPa', ax + 31, y + h - 38, C.cyan, 11); if (s.agl < 800) this.label('RA ' + Math.round(s.agl / FT), ax + 31, y + h - 24, C.amber, 11);
    const vs = s.vs / FPM_; g.fillStyle = 'rgba(8,10,12,0.6)'; g.fillRect(ax - 22, y + 20, 20, h - 52); g.fillStyle = C.green; g.fillRect(ax - 22, cy - clamp(vs, -2000, 2000) * 0.0485 - 1.5, 20, 3); this.label(Math.round(vs / 50) * 50, ax - 12, y + h - 38, C.green, 10);
    // heading tape
    g.fillStyle = 'rgba(8,10,12,0.7)'; g.fillRect(x + 56, y + h - 30, w - 140, 30); const hd = s.hdg; g.save(); g.beginPath(); g.rect(x + 56, y + h - 30, w - 140, 30); g.clip(); g.fillStyle = C.white; g.strokeStyle = C.white; g.font = '12px sans-serif'; g.textAlign = 'center';
    const hx = cx - 4;
    for (let d = Math.floor((hd - 32) / 5) * 5; d < hd + 32; d += 5) { const px2 = hx + (d - hd) * 4.4, dd = ((d % 360) + 360) % 360; g.beginPath(); g.moveTo(px2, y + h - 30); g.lineTo(px2, y + h - (dd % 10 === 0 ? 20 : 25)); g.stroke(); if (dd % 10 === 0) g.fillText(String(dd / 10).padStart(2, '0'), px2, y + h - 9); }
    g.fillStyle = C.mag; g.fillRect(hx + wrap180(ap.tgt.hdg - hd) * 4.4 - 3, y + h - 30, 6, 7); g.restore();
    g.fillStyle = C.amber; g.beginPath(); g.moveTo(hx, y + h - 31); g.lineTo(hx - 5, y + h - 38); g.lineTo(hx + 5, y + h - 38); g.fill();
    // ILS needles
    const ils = st.nav.ils, dv = ils && ils.ils ? ilsDeviation(ils, ac.pos) : null;
    if (dv && dv.valid && (ap.armLoc || ap.lat === 'LOC' || st.showIls)) {
      const lx = hx + clamp(dv.loc / 2.5, -1, 1) * 60 * -1, gy = cy - clamp(dv.gs / 0.7, -1, 1) * 50 * -1; g.fillStyle = C.mag;
      g.beginPath(); g.moveTo(lx, y + h - 54); g.lineTo(lx - 7, y + h - 46); g.lineTo(lx, y + h - 38); g.lineTo(lx + 7, y + h - 46); g.fill();
      g.beginPath(); g.moveTo(ax - 28, gy); g.lineTo(ax - 36, gy - 7); g.lineTo(ax - 44, gy); g.lineTo(ax - 36, gy + 7); g.fill(); this.label('ILS ' + ils.id, hx, y + h - 62, C.mag, 10);
    }
    // autopilot annunciators
    g.fillStyle = 'rgba(8,10,12,0.8)'; g.fillRect(x + 56, y, w - 112, 18); const mode = (txt, xx, col) => this.label(txt, xx, y + 9, col, 12);
    mode(ap.athr ? 'A/THR' : '', x + 100, C.green); mode(ap.on ? ap.lat + (ap.armLoc ? ' (LOC)' : '') : '', x + 175, C.green); mode(ap.on ? ap.vert + (ap.armGs ? ' (GS)' : '') : '', x + 250, C.green); mode(ap.on ? 'AP' : '', x + 320, ap.on ? C.green : C.dim);
    g.restore(); g.strokeStyle = C.ring; g.lineWidth = 2; g.strokeRect(x, y, w, h);
  }
  eicas(x, y, w, h, st) {
    const g = this.g, ac = st.ac, n = ac.engines.length, e0 = ac.engines[0], jet = e0.d.type === 'jet', colW = w / n;
    this.label(ac.def.name, x + w / 2, y + 8, C.dim, 11);
    ac.engines.forEach((e, i) => {
      const cx = x + colW * (i + 0.5);
      if (jet) { this.arcGauge(cx, y + 66, 48, e.rpm, 0, 110, 'N1 %', e.rpm.toFixed(1), [[0, 100, C.green], [100, 110, C.red]]); this.arcGauge(cx, y + 150, 48, 300 + e.temp * 650, 300, 1000, 'ITT °C', Math.round(300 + e.temp * 650), [[300, 850, C.green], [850, 1000, C.red]]); }
      else { this.arcGauge(cx, y + 66, 48, e.n * e.n * 100, 0, 110, 'TRQ %', Math.round(e.n * e.n * 100), [[0, 100, C.green], [100, 110, C.red]]); this.arcGauge(cx, y + 150, 48, e.rpm, 0, 2000, 'PROP RPM', Math.round(e.rpm), [[1500, 1800, C.green], [1800, 2000, C.red]]); }
      this.label('FF ' + Math.round(e.flow * 3600) + ' kg/h', cx, y + 196, e.failed ? C.red : C.green, 11); if (e.failed || !e.running) this.label(e.failed ? 'FAIL' : 'OFF', cx, y + 24, C.red, 13);
    });
    const fq = ac.fuel / ac.def.mass.fuelMax; this.bar(x + w - 38, y + 22, 18, 150, fq, 'FUEL', Math.round(ac.fuel) + ' kg', fq < 0.1 ? C.red : C.green);
    const gearCol = ac.surf.gear > 0.97 ? C.green : ac.surf.gear < 0.03 ? C.dim : C.red; this.label('GEAR ' + (ac.surf.gear > 0.97 ? 'DOWN' : ac.surf.gear < 0.03 ? 'UP' : 'TRANSIT'), x + 52, y + 214, gearCol, 11);
    this.label('FLAP ' + ac.def.flaps.deg[ac.c.flaps], x + 140, y + 214, C.white, 11); this.label('TRIM ' + (ac.c.trim * 100).toFixed(0), x + 215, y + 214, C.white, 11);
    this.label(ac.c.speedbrake > 0.1 ? 'SPDBRK' : '', x + 275, y + 214, C.amber, 11); this.label(ac.c.parking ? 'PARK BRK' : '', x + 332, y + 214, C.red, 11);
  }

  // ------------------------------------------------------------------ moving map / terrain radar
  map(x, y, w, h, st, t) {
    const g = this.g, ac = st.ac, s = ac.s, ap = st.ap, T = st.terrain, range = RANGES[this.rangeIdx], cx = x + w / 2, cy = y + h / 2, sc = Math.min(w, h) / 2 / range, hup = this.headingUp, hd = s.hdg * DEG;
    this.mapRect = { x, y, w, h };
    // terrain awareness grid (refreshed ~2 Hz)
    const tr = this.terr, G = 30;
    if (t - tr.t > 0.5 || tr.range !== range) {
      tr.t = t; tr.range = range; tr.cx = ac.pos.x; tr.cz = ac.pos.z; tr.data = new Float32Array(G * G);
      for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) tr.data[j * G + i] = T.heightAt(tr.cx + ((i + 0.5) / G * 2 - 1) * range, tr.cz + ((j + 0.5) / G * 2 - 1) * range);
    }
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.fillStyle = '#081019'; g.fillRect(x, y, w, h);
    g.translate(cx, cy); if (hup) g.rotate(-hd); g.scale(sc, sc);
    const cell = range * 2 / G, alt = s.alt;
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const hh = tr.data[j * G + i], rel = hh - alt; let col = null;
      if (hh < 0) col = 'rgba(20,70,130,0.55)'; else if (rel > -100) col = 'rgba(255,60,50,0.62)'; else if (rel > -300) col = 'rgba(255,190,40,0.5)'; else if (rel > -700) col = 'rgba(60,150,70,0.35)'; else col = 'rgba(40,70,50,0.28)';
      g.fillStyle = col; g.fillRect(tr.cx - ac.pos.x - range + i * cell - 1 / sc, tr.cz - ac.pos.z - range + j * cell - 1 / sc, cell + 2 / sc, cell + 2 / sc);
    }
    const lw = 1.4 / sc; g.lineWidth = lw;
    // runways
    g.strokeStyle = '#e8ebee'; for (const r of T.layout.runways) { g.lineWidth = Math.max(r.wid, 2 / sc); g.beginPath(); g.moveTo(r.cx - ac.pos.x - r.dx * r.len / 2, r.cz - ac.pos.z - r.dz * r.len / 2); g.lineTo(r.cx - ac.pos.x + r.dx * r.len / 2, r.cz - ac.pos.z + r.dz * r.len / 2); g.stroke(); }
    // selected ILS course
    const ils = st.nav.ils; if (ils) { g.strokeStyle = 'rgba(255,95,210,0.7)'; g.lineWidth = lw; g.setLineDash([60 / sc * 0.02, 120 / sc * 0.02]); g.beginPath(); g.moveTo(ils.thr.x - ac.pos.x, ils.thr.z - ac.pos.z); g.lineTo(ils.thr.x - ils.dx * 25 * NM - ac.pos.x, ils.thr.z - ils.dz * 25 * NM - ac.pos.z); g.stroke(); g.setLineDash([]); }
    // route
    const R = st.nav.route; if (R.wps.length) {
      g.strokeStyle = C.mag; g.lineWidth = 2 / sc; g.beginPath(); g.moveTo(0, 0);
      R.wps.forEach((wp, i) => { if (i >= R.idx) g.lineTo(wp.x - ac.pos.x, wp.z - ac.pos.z); }); g.stroke();
      R.wps.forEach((wp, i) => { const px = wp.x - ac.pos.x, pz = wp.z - ac.pos.z; g.fillStyle = i === R.idx ? C.mag : '#c7b0c0'; g.beginPath(); g.arc(px, pz, 5 / sc, 0, TAU); g.fill();
        g.save(); g.translate(px, pz); if (hup) g.rotate(hd); g.scale(1 / sc, 1 / sc); g.fillStyle = C.mag; g.font = '11px sans-serif'; g.textAlign = 'left'; g.fillText(wp.id, 8, -6); g.restore(); });
    }
    // range rings
    g.strokeStyle = 'rgba(140,160,175,0.35)'; g.lineWidth = lw; for (const f of [0.5, 1]) { g.beginPath(); g.arc(0, 0, range * f * 0.98, 0, TAU); g.stroke(); }
    g.save(); if (hup) g.rotate(hd); g.scale(1 / sc, 1 / sc); g.fillStyle = C.dim; g.font = '10px sans-serif'; g.textAlign = 'left'; g.fillText((range * 0.49 / 1000).toFixed(range < 10000 ? 1 : 0) + ' km', 4, -range * 0.49 * sc - 3); g.restore();
    g.restore();
    // own ship + heading bug
    g.save(); g.translate(cx, cy); if (!hup) g.rotate(hd); g.fillStyle = C.white; g.beginPath(); g.moveTo(0, -9); g.lineTo(-6, 7); g.lineTo(0, 3); g.lineTo(6, 7); g.fill();
    g.strokeStyle = C.cyan; g.lineWidth = 1.5; g.rotate(wrap180(ap.tgt.hdg - s.hdg) * DEG); g.beginPath(); g.moveTo(0, -Math.min(w, h) / 2 + 18); g.lineTo(0, -Math.min(w, h) / 2 + 4); g.stroke(); g.restore();
    g.fillStyle = 'rgba(8,10,12,0.75)'; g.fillRect(x, y, w, 16); this.label((hup ? 'HDG UP' : 'NORTH UP') + '  ·  ' + (range / 1000) + ' km  ·  click = waypoint  ·  wheel = zoom', x + w / 2, y + 8, C.dim, 10);
    if (s.agl < 600 && s.vs < -2 && !s.onGround) this.label('TERRAIN', x + w / 2, y + h - 12, C.red, 14);
    g.strokeStyle = C.ring; g.lineWidth = 2; g.strokeRect(x, y, w, h);
  }
}
const FPM_ = 0.00508;
