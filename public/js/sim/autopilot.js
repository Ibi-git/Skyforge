// Autopilot + autothrottle. Control laws are normalised by the aircraft's own aerodynamic data,
// so the same code flies a Cessna and a 737.
import { DEG, RAD, KT, FT, G, clamp, wrap180, lerp, smooth } from './math.js';
import { bearing, dist2, ilsDeviation } from './nav.js';

export class Autopilot {
  constructor(ac, nav) {
    this.ac = ac; this.nav = nav;            // nav: { route: Route, ils: runwayEnd|null }
    this.on = false; this.athr = false;
    this.lat = 'HDG'; this.vert = 'ALT';     // HDG|NAV|LOC|ROL   ALT|VS|FLC|GS|FLARE
    this.armLoc = false; this.armGs = false;
    this.tgt = { hdg: 0, alt: 0, vs: 0, ias: 0 }; // hdg deg, alt m (indicated), vs m/s, ias kt
    this.holdAlt = 0; this.iE = 0; this.iVs = 0; this.iFlc = 0; this.iT = 0; this.thr = 0; this.alphaF = 0;
    this.flare = null; this.msg = ''; this.msgT = 0; this.touchT = 0;
  }
  say(m) { this.msg = m; this.msgT = this.ac.time; }
  get cfg() { return this.ac.def.ap; }

  engage() {
    const s = this.ac.s; this.on = true;
    this.tgt.hdg = Math.round(s.hdg); this.lat = 'HDG';
    if (this.tgt.ias === 0) this.tgt.ias = Math.round(s.ias / 5) * 5;
    if (Math.abs(s.vs) < 1.2) this.setVert('ALT'); else this.setVert('VS', s.vs);
    this.iE = 0; this.iVs = 0; this.say('AP ENGAGED');
  }
  disengage(why = 'AP OFF') { if (this.on) this.say(why); this.on = false; this.armLoc = this.armGs = false; if (this.vert === 'FLARE') this.vert = 'ALT'; }
  toggle() { this.on ? this.disengage() : this.engage(); }
  toggleAthr() {
    this.athr = !this.athr;
    if (this.athr) { this.tgt.ias = Math.round(this.ac.s.ias / 5) * 5; this.iT = this.ac.c.throttle[0]; this.thr = this.iT; }
  }
  setVert(m, vs) {
    const s = this.ac.s; this.vert = m; this.iVs = 0; this.iFlc = 0;
    if (m === 'ALT') { this.holdAlt = s.indAlt; this.tgt.alt = Math.round(s.indAlt / (100 * FT)) * 100 * FT; }
    if (m === 'VS') this.tgt.vs = vs !== undefined ? vs : 0;
    if (m === 'FLC') this.tgt.ias = this.tgt.ias || Math.round(s.ias / 5) * 5;
  }
  setAlt(altM) { // new selected altitude: start climbing/descending towards it
    this.tgt.alt = altM;
    if (!this.on) return;
    const e = altM - this.ac.s.indAlt;
    if (Math.abs(e) < 25) { this.setVert('ALT'); this.holdAlt = altM; return; }
    this.setVert('VS', Math.sign(e) * Math.min(this.cfg.vsMax * 0.6, 7));
  }
  setLat(m) {
    if (m === 'LOC' || m === 'APPR') {
      if (!this.nav.ils || !this.nav.ils.ils) { this.say('NO ILS SELECTED'); return; }
      this.armLoc = true; this.armGs = true; if (this.lat === 'NAV') this.lat = 'HDG'; this.say('APPR ARMED'); return;
    }
    if (m === 'NAV' && !this.nav.route.active) { this.say('NO ROUTE'); return; }
    this.lat = m; this.armLoc = this.armGs = false;
    if (m === 'HDG') this.tgt.hdg = Math.round(this.ac.s.hdg);
  }

  // ------------------------------------------------------------------ helpers
  trackToHeading(desTrack) {
    const s = this.ac.s;
    return s.gs > 20 ? s.hdg + wrap180(desTrack - s.track) : desTrack;
  }
  navCommand(V) {
    const a = this.ac, s = a.s, R = this.nav.route, wp = R.active;
    if (!wp) { this.lat = 'HDG'; this.tgt.hdg = Math.round(s.hdg); this.say('ROUTE END - HDG'); return s.hdg; }
    const brg = bearing(a.pos.x, a.pos.z, wp.x, wp.z), prev = R.prev;
    let crs = brg, xtk = 0, remaining = dist2(a.pos.x, a.pos.z, wp.x, wp.z);
    if (prev) {
      crs = bearing(prev.x, prev.z, wp.x, wp.z);
      const lx = Math.sin(crs * DEG), lz = -Math.cos(crs * DEG), dx = a.pos.x - prev.x, dz = a.pos.z - prev.z;
      xtk = -dx * lz + dz * lx;
      remaining = (wp.x - a.pos.x) * lx + (wp.z - a.pos.z) * lz;
    }
    const turnR = V * V / (G * Math.tan(this.cfg.maxBank * DEG)), arrive = clamp(turnR * 0.9, 250, 5000);
    if (remaining < arrive) { R.advance(); this.say(R.active ? `DIRECT ${R.active.id}` : 'ROUTE COMPLETE'); }
    return this.trackToHeading(crs - clamp(Math.atan(xtk / (V * 12)) * RAD, -40, 40));
  }
  locCommand(V, dev) {
    const end = this.nav.ils;
    return this.trackToHeading(end.hdg - clamp(Math.atan(dev.cross / (V * 10)) * RAD, -35, 35));
  }

  // ------------------------------------------------------------------ autothrottle
  updateAthr(dt) {
    const a = this.ac, s = a.s, cfg = this.cfg, c = a.c;
    if (this.vert === 'FLC' && this.on) { // thrust mode: climb power or idle
      const tgtThr = this.tgt.alt > s.indAlt ? cfg.climbThr : cfg.descThr;
      this.thr += clamp(tgtThr - this.thr, -0.25 * dt, 0.25 * dt);
      c.throttle.fill(this.thr); this.iT = this.thr; return;
    }
    if (this.vert === 'FLARE') { this.thr += clamp(0 - this.thr, -0.3 * dt, 0.3 * dt); c.throttle.fill(this.thr); this.iT = this.thr; return; }
    const err = this.tgt.ias - s.ias, [kp, ki] = cfg.athr;
    let out = this.iT + kp * err;
    if (!((out >= 1 && err > 0) || (out <= 0 && err < 0))) this.iT = clamp(this.iT + ki * err * dt, 0, 1);
    out = clamp(this.iT + kp * err, 0, 1);
    const rate = a.def.category === 'piston' ? 0.6 : 0.25;
    this.thr += clamp(out - this.thr, -rate * dt, rate * dt);
    c.throttle.fill(this.thr);
  }

  // ------------------------------------------------------------------ main loop
  update(dt) {
    const a = this.ac, s = a.s, d = a.def, cfg = this.cfg, ar = d.aero, c = a.c;
    if (!a.sys.battery || a.status.crashed) { this.on = false; this.athr = false; }
    if (this.athr) this.updateAthr(dt); else { this.thr = c.throttle[0]; this.iT = this.thr; }
    if (!this.on) return;
    const V = Math.max(s.tas, 20), qb = 0.5 * s.air.rho * V * V;
    this.alphaF += (s.alpha - this.alphaF) * (1 - Math.exp(-dt / 3));

    // ---- mode management (captures)
    const ils = this.nav.ils, dev = ils ? ilsDeviation(ils, a.pos) : null;
    if (this.armLoc && dev && dev.valid && Math.abs(dev.loc) < 3 && Math.abs(wrap180(ils.hdg - s.hdg)) < 75) { this.lat = 'LOC'; this.armLoc = false; this.say('LOC CAPTURED'); }
    if (this.lat === 'LOC' && this.armGs && dev && dev.gsValid && Math.abs(dev.gs) < 0.6) { this.vert = 'GS'; this.armGs = false; this.say('G/S CAPTURED'); }
    if (this.vert === 'VS' || this.vert === 'FLC') {
      const dist = this.tgt.alt - s.indAlt, vsNow = this.vert === 'VS' ? this.tgt.vs : s.vs;
      if (Math.sign(dist) === Math.sign(vsNow) && Math.abs(dist) < Math.max(30, Math.abs(vsNow) * 7)) { this.vert = 'ALT'; this.holdAlt = this.tgt.alt; this.iVs = 0; this.say('ALT CAPTURED'); }
    }

    // ---- lateral: bank command
    let bankCmd = 0;
    if (this.lat !== 'ROL') {
      let hdgCmd = this.tgt.hdg;
      if (this.lat === 'NAV') hdgCmd = this.navCommand(V);
      else if (this.lat === 'LOC' && dev) hdgCmd = this.locCommand(V, dev);
      const err = wrap180(hdgCmd - s.hdg) * DEG, rate = clamp(err / 6, -0.2, 0.2);
      bankCmd = clamp(Math.atan(V * rate / G), -cfg.maxBank * DEG, cfg.maxBank * DEG);
    }
    const phi = s.roll * DEG, pCmd = clamp(1.2 * (bankCmd - phi), -cfg.rollRate * DEG, cfg.rollRate * DEG);
    const rollPerUnit = Math.max(Math.abs(ar.ClA / ar.Clp) * (2 * V / d.geo.b), 0.02);
    c.roll = clamp((pCmd + 0.6 * (pCmd - s.p)) / rollPerUnit, -1, 1);
    c.yaw = clamp(-3 * s.ay - (d.yawDamper ? 0 : cfg.yawK[1]) * s.rr, -0.6, 0.6);

    // ---- vertical: pitch command
    let thetaCmd = 0;
    const vsMax = cfg.vsMax;
    let vsCmd = null;
    if (this.vert === 'ALT') vsCmd = clamp(0.3 * (this.holdAlt - s.indAlt), -vsMax * 0.8, vsMax * 0.8);
    else if (this.vert === 'VS') vsCmd = clamp(this.tgt.vs, -vsMax, vsMax);
    else if (this.vert === 'GS' && dev) {
      if (s.agl < (d.category === 'jet' ? 16 : 8) && s.agl > 0.5) { this.vert = 'FLARE'; this.flare = { t0: a.time, th0: s.pitch * DEG }; this.say('FLARE'); }
      else {
        const hErr = Math.tan(dev.gs * DEG) * Math.max(300 - dev.along, 200);
        vsCmd = clamp(-Math.max(s.gs, 20) * Math.tan((dev.gsNom) * DEG) - 0.14 * hErr, -vsMax, vsMax * 0.5);
      }
    }
    if (this.vert === 'FLARE') {
      const f = this.flare, tp = smooth(0, 2.2, a.time - f.t0), flareTh = (d.category === 'jet' ? 3.0 : 5.0) * DEG;
      thetaCmd = lerp(f.th0, flareTh, tp) + clamp(0.03 * (-s.vs - 0.7), -0.06, 0.06);
      if (s.onGround) { this.touchT += dt; c.pitch = Math.min(c.pitch, 0); if (this.touchT > 1.5) { this.disengage('TOUCHDOWN - AP OFF'); this.athr = false; c.throttle.fill(0); } return; }
    } else if (this.vert === 'FLC') {
      const err = s.ias - this.tgt.ias;
      this.iFlc = clamp(this.iFlc + 0.0006 * err * dt, -0.2, 0.2);
      thetaCmd = clamp(0.012 * err + this.iFlc + 0.0, -0.15, cfg.maxPitch * DEG);
    } else {
      // speed protection: never let the AP trade away the last margin above the stall
      const vMin = 1.2 * a.vsNow();
      if (s.ias < vMin && vsCmd > 0) { vsCmd = Math.min(vsCmd, 0) - 0.4 * (vMin - s.ias) * KT; if (this.msg !== 'LOW SPEED') this.say('LOW SPEED'); }
      const gam = Math.asin(clamp(vsCmd / V, -0.3, 0.3)), verr = vsCmd - s.vs;
      if (Math.abs(verr) < 2.5) this.iVs = clamp(this.iVs + 0.0008 * verr * dt, -0.05, 0.05); else this.iVs *= 1 - 0.5 * dt;
      thetaCmd = gam + this.alphaF + this.iVs;
    }
    thetaCmd = clamp(thetaCmd, -cfg.maxPitch * 0.8 * DEG - 0.02, cfg.maxPitch * DEG + (this.vert === 'FLARE' ? 0.05 : 0));
    const th = s.pitch * DEG, A = qb * d.geo.S * d.geo.c * ar.CmE / (d.mass.I[1] * a.mass / d.mass.ref);
    const Kth = 1.5 * Math.abs(ar.Cma) / ar.CmE;
    this.iE = clamp(this.iE + 0.6 * (thetaCmd - th) * dt, -0.5, 0.5);
    const e = Kth * (thetaCmd - th) - (4.0 / Math.max(A, 0.5)) * s.q + this.iE;
    c.pitch = clamp(e, -0.7, 0.7);
    // slowly migrate elevator demand into trim so manual flight continues smoothly
    const mig = this.iE * 0.15 * dt; this.iE -= mig; c.trim = clamp(c.trim + mig * 2.0, -1, 1);
  }
}
