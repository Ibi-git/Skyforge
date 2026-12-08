// 6-DOF flight dynamics. Body frame: x right, y up, z aft. World: x east, y up, z south.
// Aerodynamics are computed in standard FRD aero axes and converted to the body frame.
import { V3, Q, DEG, RAD, G, KT, clamp, lerp, smooth, interp } from './math.js';
import { airAt, altimeter } from './atmosphere.js';

const tanh = Math.tanh;
export const REALISM = { ARCADE: 0, LITE: 1, HARD: 2 };

// ---------------------------------------------------------------- engine
class Engine {
  constructor(d, ac, i) {
    this.d = d; this.ac = ac; this.i = i;
    this.isProp = d.type === 'piston' || d.type === 'turboprop';
    this.running = true; this.failed = false; this.fire = false;
    this.n = 0.2; this.thrust = 0; this.power = 0; this.flow = 0; this.temp = 0.3; this.rpm = d.idleRpm || 0; this.overheat = 0;
    this.V0 = this.isProp ? d.propEff * d.power / d.staticThrust : 0;
    this.idleP = d.type === 'piston' ? 0.06 : (d.idleFrac || 0.07);
  }
  target(lever) { return this.isProp ? this.idleP + (1 - this.idleP) * lever : this.d.idleN + (1 - this.d.idleN) * lever; }
  // Pure function: thrust (N) and shaft power (W) at lever setting.
  thrustAt(lever, V, air, rev = false, n = null) {
    const d = this.d, nn = n !== null ? n : this.target(lever);
    if (this.isProp) {
      const alt = d.type === 'piston' ? clamp((air.sigma - 0.12) / 0.88, 0.05, 1) : Math.pow(air.sigma, 0.75);
      const P = d.power * nn * alt;
      // thrust = min(static-thrust envelope, efficiency * power / airspeed)
      const cap = d.staticThrust * Math.pow(Math.max(P / d.power, 0), 2 / 3) * (1 - 0.06 * Math.min(V, 100) / 40);
      let T = Math.min(cap, d.propEff * P / Math.max(V, 5)) * smooth(this.idleP, this.idleP + 0.25, nn); // prop is near-flat at idle: almost no thrust
      if (rev) T *= -0.4;
      return { T, P };
    }
    const M = V / air.a;
    let T = d.T0 * Math.pow(air.sigma, 0.7) * (1 - 0.28 * M) * Math.pow(nn, 2.4);
    if (rev) T *= -0.4 * smooth(0.35, 0.65, nn);
    return { T, P: 0 };
  }
  update(dt, lever, rev, air, V) {
    const d = this.d;
    const tgt = (this.running && !this.failed) ? this.target(lever) : 0;
    const tau = this.isProp ? (d.tau || 0.4) : (tgt > this.n ? d.tauUp : d.tauDown);
    this.n += (tgt - this.n) * (1 - Math.exp(-dt / Math.max(tau, 0.05)));
    if (!this.running && this.n < 0.01) this.n = 0;
    const r = this.thrustAt(lever, V, air, rev && this.ac.s.onGround && this.running, this.n);
    this.thrust = r.T; this.power = r.P;
    if (this.running && !this.failed) {
      const fl = this.isProp ? d.bsfc * r.P / 3.6e6 : d.tsfc * Math.abs(r.T);
      this.flow = Math.max(d.idleFlow || 0, fl);
    } else this.flow = 0;
    if (d.type === 'piston') this.rpm = this.running ? d.idleRpm + (d.maxRpm - d.idleRpm) * clamp((this.n - 0.06) / 0.94, 0, 1) * (0.9 + 0.1 * clamp(V / 60, 0, 1)) : 0;
    else if (d.type === 'turboprop') this.rpm = this.n * (d.maxRpm || 1700) / 0.9 * 0.9 + (this.running ? 0.3 * (d.maxRpm || 1700) * (1 - this.n) : 0);
    else this.rpm = this.n * 100; // N1 %
    const tt = this.running ? 0.25 + 0.7 * this.n * this.n + (this.ac.s.onGround && V < 10 ? 0.12 * this.n : 0) : 0.15;
    this.temp += (tt - this.temp) * (1 - Math.exp(-dt / 35));
  }
}

export function defaultLoad(def, fuelFrac = 0.7) {
  const payload = {};
  for (const s of def.stations) payload[s.id] = s.def || 0;
  return { fuel: def.mass.fuelMax * fuelFrac, payload };
}

// ---------------------------------------------------------------- aircraft
export class Aircraft {
  constructor(def, env, opts = {}) {
    this.def = def; this.env = env; this.realism = opts.realism ?? REALISM.LITE;
    this.pos = new V3(); this.vel = new V3(); this.q = new Q(); this.w = new V3();
    this.c = { pitch: 0, roll: 0, yaw: 0, throttle: def.engines.map(() => 0), flaps: 0, gearTarget: 1, brake: 0, brakeL: 0, brakeR: 0, parking: true, speedbrake: 0, trim: 0, reverse: false };
    this.surf = { ail: 0, ele: 0, rud: 0, flap: 0, gear: 1, sb: 0 };
    this.sys = { battery: true, avionics: true, fuelPump: true, pitotHeat: false, lights: { nav: true, beacon: true, strobe: false, landing: false, taxi: false } };
    this.status = { crashed: false, reason: '', damage: {} };
    this.events = []; this.time = 0; this.nw = 0; this.lastTouch = null;
    this.AR = def.geo.b ** 2 / def.geo.S; this.k = 1 / (Math.PI * this.AR * def.aero.e);
    this.engines = def.engines.map((e, i) => new Engine(e, this, i));
    this.legs = def.gear.pts.map(p => {
      const share = p.share, m = def.mass.ref, k = share * m * G / (def.gear.sd || 0.12);
      return { ...p, pos: new V3(...p.pos), k, c: 2 * 0.55 * Math.sqrt(k * share * m), comp: 0, N: 0, air: true, airTime: 1, failed: false, temp: 0, tire: 1 };
    });
    this.hp = def.hardpoints.map(h => ({ ...h, pos: new V3(...h.pos) }));
    this.load = opts.load || defaultLoad(def);
    this.fuel = this.load.fuel;
    this.baro = env.weather.qnh;
    this.s = { onGround: true, rr: 0, vs: 0, ias: 0, hdg: 0, pitch: 0, roll: 0, alt: 0, gload: 1, ay: 0 };
    this.stepCount = 0;
    this.updateMass();
    // numerically find the stall angle of attack (clean)
    let best = 0, bestA = 0.2;
    for (let a = 0.05; a < 0.6; a += 0.005) { const cl = this.coef(a, 1, 0, 0, 0).CL; if (cl > best) { best = cl; bestA = a; } }
    this.aStall = bestA; this.CLmaxClean = best;
  }

  // ----- mass & balance
  updateMass() {
    const d = this.def; let m = d.mass.empty, mom = d.mass.empty * d.cg.empty;
    for (const s of d.stations) { const kg = this.load.payload[s.id] || 0; m += kg; mom += kg * s.arm; }
    this.baseMass = m; this.baseMom = mom;
    this.refreshCG();
  }
  refreshCG() {
    const d = this.def, m = this.baseMass + this.fuel;
    this.mass = m; this.cg = (this.baseMom + this.fuel * d.cg.fuel) / m;
  }
  cgOK() { return this.cg >= this.def.cg.fwd && this.cg <= this.def.cg.aft; }

  log(msg, level = 'info') { this.events.push({ t: this.time, msg, level }); }
  crash(reason) {
    if (this.status.crashed) return;
    this.status.crashed = true; this.status.reason = reason;
    this.vel.set(0, 0, 0); this.w.set(0, 0, 0);
    this.engines.forEach(e => { e.running = false; });
    this.log(reason, 'crash');
  }

  // ----- aerodynamic coefficients
  stallBlend(a) {
    const M = this.def.aero.M || 36, a0 = this.def.aero.a0;
    const e1 = Math.exp(-M * (a - a0)), e2 = Math.exp(M * (a + a0));
    return (1 + e1 + e2) / ((1 + e1) * (1 + e2));
  }
  flapAt(deg) { const f = this.def.flaps; return { dCL: interp(f.deg, f.dCL, deg), dCD: interp(f.deg, f.dCD, deg), dCm: interp(f.deg, f.dCm, deg) }; }
  coef(alpha, phi, flapDeg, gearPos, sb) {
    const a = this.def.aero, fl = this.flapAt(flapDeg), sg = this.stallBlend(alpha);
    const sa = Math.sin(alpha), ca = Math.cos(alpha);
    const CLlin = a.CL0 + fl.dCL + a.CLa * alpha + (a.CLsb || 0) * sb;
    const CL = (1 - sg) * CLlin + sg * 1.28 * sa * ca;
    const CDlin = a.CD0 + fl.dCD + (a.CDgear || 0) * gearPos + (a.CDsb || 0) * sb + this.k * phi * CLlin * CLlin;
    const CDflat = a.CD0 + 1.28 * sa * sa;
    return { CL, CD: (1 - sg) * CDlin + sg * CDflat, sg, fl };
  }

  // ----- placement
  restOnGround(x, z, hdg) {
    const T = this.env.terrain, h = T.groundH(x, z);
    let minY = 0; for (const L of this.legs) minY = Math.min(minY, L.pos.y);
    this.pos.set(x, h - minY - (this.def.gear.sd || 0.12) * 0.9, z);
    this.vel.set(0, 0, 0); this.w.set(0, 0, 0);
    this.q = Q.fromEuler(hdg, 0, 0);
    this.c.parking = true; this.c.gearTarget = 1; this.surf.gear = 1; this.c.flaps = 0; this.surf.flap = 0;
    this.status = { crashed: false, reason: '', damage: {} };
    this.legs.forEach(L => { L.failed = false; L.air = false; L.airTime = 0; L.temp = 0; });
    this.s.onGround = true;
    this.derive(0.01, airAt(this.pos.y, this.env.weather), 0, 0, 0);
  }
  placeOnRunway(end, along = 30) {
    const x = end.thr.x + end.dx * along, z = end.thr.z + end.dz * along;
    this.restOnGround(x, z, end.hdg);
    for (const e of this.engines) { e.running = true; e.n = e.target(0); }
    this.c.throttle.fill(0);
  }
  // Steady, trimmed flight: used for approach and cruise starts.
  placeAirborne({ x, z, alt, hdg, ias, gamma = 0, flaps = 0, gear = false }) {
    const wx = this.env.weather, air = airAt(alt, wx), V = ias * KT / Math.sqrt(air.sigma), d = this.def, a = d.aero;
    this.status = { crashed: false, reason: '', damage: {} };
    this.c.flaps = flaps; this.surf.flap = d.flaps.deg[flaps]; this.c.gearTarget = gear ? 1 : 0; this.surf.gear = gear ? 1 : 0;
    this.c.parking = false; this.c.speedbrake = 0; this.surf.sb = 0;
    this.legs.forEach(L => { L.failed = false; L.air = true; L.airTime = 5; });
    const W = this.mass * G, g = gamma * DEG, qd = 0.5 * air.rho * V * V, S = d.geo.S;
    const CLreq = W * Math.cos(g) / (qd * S), fl = this.flapAt(this.surf.flap);
    let alpha = (CLreq - a.CL0 - fl.dCL) / a.CLa;
    const cf = this.coef(alpha, 1, this.surf.flap, this.surf.gear, 0);
    const Treq = cf.CD * qd * S + W * Math.sin(g);
    const total = lev => this.engines.reduce((s, e) => s + e.thrustAt(lev, V, air).T, 0);
    let lo = 0, hi = 1;
    if (total(0) >= Treq) hi = 0; else { for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (total(mid) < Treq) lo = mid; else hi = mid; } }
    const lever = clamp(hi, 0, 1);
    this.c.throttle.fill(lever);
    this.engines.forEach(e => { e.running = true; e.n = e.target(lever); });
    this.c.trim = this.trimFor(ias, lever, gamma, alt);
    this.c.pitch = 0; this.c.roll = 0; this.c.yaw = 0; this.surf.ele = 0; this.surf.ail = 0; this.surf.rud = 0;
    const th = hdg * DEG;
    this.pos.set(x, alt, z);
    this.vel.set(Math.sin(th) * Math.cos(g) * V, Math.sin(g) * V, -Math.cos(th) * Math.cos(g) * V);
    this.q = Q.fromEuler(hdg, (g + alpha) * RAD, 0); this.w.set(0, 0, 0);
    this.s.onGround = false; this.s.vs = this.vel.y;
    this.derive(0.01, air, 0, 0, 0);
  }

  // Pitch-trim setting (-1..1) that gives zero pitching moment at this speed/thrust in the current configuration.
  trimFor(ias, lever, gamma = 0, alt = null) {
    const d = this.def, a = d.aero, air = airAt(alt ?? this.pos.y, this.env.weather), V = ias * KT / Math.sqrt(air.sigma), qd = 0.5 * air.rho * V * V, S = d.geo.S;
    const CLreq = this.mass * G * Math.cos(gamma * DEG) / (qd * S), fl = this.flapAt(this.surf.flap), alpha = (CLreq - a.CL0 - fl.dCL) / a.CLa;
    let Mth = 0; for (const e of this.engines) Mth += -e.d.pos[1] * e.thrustAt(lever, V, air).T;
    const Cm = a.Cm0 + fl.dCm + a.Cma * alpha + CLreq * (this.cg - d.cg.ref) + Mth / (qd * S * d.geo.c);
    return clamp(-Cm / (0.5 * a.CmE), -1, 1);
  }

  // ----- control helpers
  setFlaps(delta) { this.c.flaps = clamp(this.c.flaps + delta, 0, this.def.flaps.deg.length - 1); }
  toggleGear() {
    if (!this.def.gear.retract) return;
    if (this.s.onGround && this.c.gearTarget === 1 && this.s.ias > 20) { this.log('Gear cannot retract on the ground', 'warn'); return; }
    this.c.gearTarget = this.c.gearTarget ? 0 : 1;
  }
  failEngine(i) { const e = this.engines[i]; if (e) { e.failed = true; e.running = false; this.log(`ENGINE ${i + 1} FAILURE`, 'warn'); } }
  startEngine(i) {
    const e = this.engines[i];
    if (!e || e.running) return;
    if (!this.sys.battery) { this.log('Battery is off', 'warn'); return; }
    if (this.fuel <= 0 || !this.sys.fuelPump) { this.log('No fuel to the engine', 'warn'); return; }
    if (e.failed) { this.log('Engine will not start', 'warn'); return; }
    e.running = true;
  }

  // ----- speeds that depend on weight/config (kt, EAS)
  refSpeeds() {
    const d = this.def, W = this.mass * G, rho0 = 1.225;
    const vs = idx => { const cl = this.CLmaxClean + d.flaps.dCL[idx]; return Math.sqrt(2 * W / (rho0 * d.geo.S * cl)) / KT; };
    return { vs1: vs(0), vs0: vs(d.flaps.landing), vr: 1.15 * vs(d.flaps.takeoff), vref: 1.3 * vs(d.flaps.landing), v2: 1.2 * vs(d.flaps.takeoff) };
  }

  vsNow() { // stall speed (kt EAS) for the current weight and flap position
    const d = this.def, cl = this.CLmaxClean + this.flapAt(this.surf.flap).dCL;
    return Math.sqrt(2 * this.mass * G / (1.225 * d.geo.S * cl)) / KT;
  }

  // ================================================================= physics step
  step(dt, t) {
    if (this.status.crashed) return;
    this.time = t;
    const d = this.def, c = this.c, sf = this.surf, wx = this.env.weather, T = this.env.terrain, ar = d.aero;
    const arcade = this.realism === REALISM.ARCADE, hard = this.realism === REALISM.HARD;
    const slew = (cur, tg, r) => cur + clamp(tg - cur, -r * dt, r * dt);

    // actuators
    let rud = c.yaw;
    if (d.yawDamper && this.sys.battery) rud -= clamp(1.5 * this.s.rr, -0.25, 0.25);
    sf.ail = slew(sf.ail, c.roll, 4); sf.ele = slew(sf.ele, c.pitch, 4); sf.rud = slew(sf.rud, clamp(rud, -1, 1), 4);
    sf.gear = slew(sf.gear, c.gearTarget, 1 / (d.gear.time || 6));
    sf.sb = slew(sf.sb, c.speedbrake, 0.6);
    sf.flap = slew(sf.flap, d.flaps.deg[c.flaps], d.flaps.rate || 3);

    // environment
    const pos = this.pos, vel = this.vel, m = this.mass;
    const air = airAt(pos.y, wx), gh = T.groundH(pos.x, pos.z), agl = pos.y - gh;
    const wind = wx.wind(pos, t, agl);
    const va = vel.clone().sub(wind), vb = this.q.rotInv(va), V = va.len();
    const u = -vb.z, v = vb.x, wz = -vb.y;
    const wb = this.w, pr = -wb.z, qr = wb.x, rr = -wb.y;
    let alpha = 0, beta = 0;
    if (V > 1.5) { alpha = Math.atan2(wz, u); beta = Math.asin(clamp(v / V, -1, 1)); }
    const qb = 0.5 * air.rho * V * V, Vf = Math.max(V, 8);

    // engines
    let propT = 0, propN = 0, ssF = 0, discA = 0;
    for (let i = 0; i < this.engines.length; i++) {
      const e = this.engines[i];
      e.update(dt, c.throttle[i], c.reverse, air, V);
      if (e.isProp) { propT += Math.max(e.thrust, 0); propN++; ssF = Math.max(ssF, e.d.ss || 0.5); discA += Math.PI * e.d.discR ** 2; }
    }
    let qt = qb;
    if (propN && discA > 0) {
      const vi = -V / 2 + Math.sqrt(V * V / 4 + propT / (2 * air.rho * discA)), vsl = V + 2 * vi;
      qt = 0.5 * air.rho * ((1 - ssF) * V * V + ssF * vsl * vsl);
    }

    // aerodynamics
    const hw = Math.max(agl + (d.geo.wingY || 0), 0.15), r16 = 16 * hw / d.geo.b, phi = r16 * r16 / (1 + r16 * r16);
    const cf = this.coef(alpha, phi, sf.flap, sf.gear, sf.sb), S = d.geo.S, b = d.geo.b, cb = d.geo.c;
    let CD = cf.CD + 0.12 * beta * beta;
    for (const e of this.engines) if (!e.running) CD += (ar.CDeng || 0.02) / this.engines.length;
    const ph = pr * b / (2 * Vf), qh = qr * cb / (2 * Vf), rh = rr * b / (2 * Vf);
    const ca = arcade ? 1.4 : 1, sg = cf.sg;
    const Clp = arcade ? ar.Clp * 1.8 : lerp(ar.Clp, 0.10, sg * 0.9);
    const stallLoss = 1 - 0.6 * sg;
    const bankRad = this.s.roll * DEG;
    const Cm = ar.Cm0 + cf.fl.dCm + ar.Cma * alpha + (arcade ? 1.5 : 1) * ar.Cmq * qh + cf.CL * (this.cg - d.cg.ref);
    const Cl = ar.Clb * beta + Clp * ph + ar.Clr * rh + (arcade ? -0.07 * Math.sin(bankRad) : 0);
    const Cn = ar.Cnb * beta + ar.Cnp * ph + (arcade ? 1.5 : 1) * ar.Cnr * rh;

    const Lf = qb * S * cf.CL, Df = qb * S * CD;
    const X = Lf * Math.sin(alpha) - Df * Math.cos(alpha), Z = -Lf * Math.cos(alpha) - Df * Math.sin(alpha);
    const Y = qb * S * (ar.CYb * beta + ar.CYp * ph + ar.CYr * rh) + qt * S * ar.CYR * sf.rud;
    const eleEq = clamp(sf.ele + 0.5 * c.trim, -1.3, 1.3);
    const Mp = qb * S * cb * Cm + qt * S * cb * ar.CmE * eleEq * ca;
    let Lr = qb * S * b * Cl + qb * S * b * ar.ClA * sf.ail * stallLoss * ca + qt * S * b * ar.ClR * sf.rud;
    let Nr = qb * S * b * Cn + qb * S * b * ar.CnA * sf.ail + qt * S * b * ar.CnR * sf.rud * ca;

    // prop torque reaction, swirl and P-factor (piston / turboprop)
    if (!arcade) for (const e of this.engines) {
      if (!e.isProp || !e.running || e.n < 0.05) continue;
      const om = Math.max(2 * Math.PI * e.rpm / 60, 60), Qt = e.power / om, dir = e.d.dir || 1;
      Lr += -dir * Qt;
      Nr += -dir * (0.35 * Qt * (1 - V / (V + 35)) + 0.27 * e.d.discR * Math.max(e.thrust, 0) * clamp(alpha, 0, 0.5));
    }

    // body-frame forces (aero FRD -> body)
    const Fb = new V3(Y, -Z, -X);
    const Mb = new V3(Mp, -Nr, -Lr);
    const Fw = new V3();
    // engine thrust at engine positions
    for (const e of this.engines) {
      const r = new V3(...e.d.pos), F = new V3(0, 0, -e.thrust);
      Fb.add(F); const mm = r.cross(F); Mb.add(mm);
    }
    Fw.add(this.q.rot(Fb));

    // nose-wheel steering
    this.nw = c.yaw * (hard ? 0.8 : 1) / (1 + V / 14);

    // landing gear
    let anyContact = false;
    const brakeL = clamp(Math.max(c.brake, c.brakeL, c.parking ? 1 : 0), 0, 1), brakeR = clamp(Math.max(c.brake, c.brakeR, c.parking ? 1 : 0), 0, 1);
    const torqueW = new V3();
    for (const L of this.legs) {
      L.N = 0;
      const ext = d.gear.retract ? sf.gear : 1;
      if (L.failed || ext < 0.95) { L.comp = 0; continue; }
      const r0 = this.q.rot(L.pos), P0 = new V3(pos.x + r0.x, pos.y + r0.y, pos.z + r0.z);
      const gh2 = T.groundH(P0.x, P0.z);
      const n = T.normalAt(P0.x, P0.z), pen = (gh2 - P0.y) * n.y;
      if (pen <= 0) { L.comp = 0; L.airTime += dt; if (L.airTime > 0.4) L.air = true; continue; }
      const comp = Math.min(pen, L.travel), excess = Math.max(pen - L.travel, 0);
      const vrot = this.q.rot(new V3(wb.y * L.pos.z - wb.z * L.pos.y, wb.z * L.pos.x - wb.x * L.pos.z, wb.x * L.pos.y - wb.y * L.pos.x));
      const vP = vel.clone().add(vrot), closing = -vP.dot(n);
      let N = L.k * comp * (1 + 2.5 * (comp / L.travel) ** 2) + L.c * (closing > 0 ? closing : closing * 0.3) + 60 * L.k * excess;
      if (N < 0) N = 0;
      const sfc = T.surfaceAt(P0.x, P0.z, wx);
      if (sfc.key === 'water') { this.crash('Ditched: the aircraft hit the water'); return; }
      if (L.air && closing > 0.3) { L.air = false; this.touchdown(L, closing); }
      L.airTime = 0; L.comp = comp; L.N = N; anyContact = true;
      // wheel axes
      const sa = L.steer ? Math.sin(this.nw * L.steer * DEG) : 0, cs = L.steer ? Math.cos(this.nw * L.steer * DEG) : 1;
      let fw = this.q.rot(new V3(sa, 0, -cs));
      fw.addScaled(n, -fw.dot(n)); fw.norm();
      const right = fw.cross(n).norm();
      const vt = vP.clone().addScaled(n, -vP.dot(n)), vl = vt.dot(fw), vlat = vt.dot(right);
      const brk = L.brake ? (L.pos.x < 0 ? brakeL : brakeR) : 0, fade = 1 - 0.6 * smooth(0.6, 1.0, L.temp);
      const tireMu = sfc.mu * (L.tire < 1 ? 0.6 : 1);
      let Fl = -N * (sfc.roll * tanh(vl / 0.5) + tireMu * brk * fade * tanh(vl / 0.4));
      let Fs = -N * tireMu * 0.95 * tanh(4 * vlat / (Math.abs(vl) + 1.5));
      const cap = tireMu * N, hmag = Math.hypot(Fl, Fs);
      if (hmag > cap && cap > 0 && !brk) { Fl *= cap / hmag; Fs *= cap / hmag; }
      const F = n.clone().scale(N).addScaled(fw, Fl).addScaled(right, Fs);
      Fw.add(F);
      torqueW.add(new V3(P0.x - pos.x, gh2 - pos.y, P0.z - pos.z).cross(F));
      if (brk > 0) L.temp += Math.abs(N * tireMu * brk * vl) * dt / (L.share * m * 4800);
    }
    for (const L of this.legs) L.temp = Math.max(0, L.temp - L.temp * (0.004 + 0.0002 * V) * dt);
    this.s.onGround = anyContact;

    // hard points (belly, tail, wing tips, props ...)
    for (const H of this.hp) {
      const r0 = this.q.rot(H.pos), P = new V3(pos.x + r0.x, pos.y + r0.y, pos.z + r0.z);
      const gh3 = T.groundH(P.x, P.z);
      if (P.y > gh3 + 0.02) continue;
      const vrot = this.q.rot(new V3(wb.y * H.pos.z - wb.z * H.pos.y, wb.z * H.pos.x - wb.x * H.pos.z, wb.x * H.pos.y - wb.y * H.pos.x));
      const vP = vel.clone().add(vrot), closing = -vP.y, vh = Math.hypot(vP.x, vP.z);
      if (T.isWater(P.x, P.z)) { this.crash('Ditched: the aircraft hit the water'); return; }
      const limit = (arcade ? 6 : 2.5) * (H.kind === 'tail' ? 1.6 : 1);
      const drags = H.kind === 'wing' || H.kind === 'engine' || H.kind === 'prop';
      if (H.kind !== 'belly' && (closing > limit || (drags && vh > 14))) {
        this.crash(`Crash: ${H.kind === 'engine' ? 'engine pod' : H.kind} struck the ground at ${Math.round(V / KT)} kt`); return;
      }
      if (H.kind === 'belly' && closing > 6) { this.crash('Crash: hard belly impact'); return; }
      const pen = gh3 - P.y, Nn = Math.max(0, (m * G / 0.05) * pen + (m * 40) * Math.max(closing, 0));
      const Fh = new V3(-0.45 * Nn * tanh(vP.x / 0.5), Nn, -0.45 * Nn * tanh(vP.z / 0.5));
      Fw.add(Fh);
      torqueW.add(new V3(P.x - pos.x, P.y - pos.y, P.z - pos.z).cross(Fh));
      this.status.damage[H.kind] = (this.status.damage[H.kind] || 0) + dt;
      if (!this._scrape || t - this._scrape > 3) { this._scrape = t; this.log(`Ground scrape: ${H.kind}`, 'warn'); }
    }
    Mb.add(this.q.rotInv(torqueW));

    // load factor sensors, then gravity
    const Fng = this.q.rotInv(Fw);
    this.s.gload = Fng.y / (m * G); this.s.ay = Fng.x / (m * G);
    Fw.y -= m * G;

    // integrate
    vel.addScaled(Fw, dt / m); pos.addScaled(vel, dt);
    const sc = m / d.mass.ref, Ix = d.mass.I[1] * sc, Iy = d.mass.I[2] * sc, Iz = d.mass.I[0] * sc;
    const gy = wb.cross(new V3(Ix * wb.x, Iy * wb.y, Iz * wb.z));
    wb.x = clamp(wb.x + (Mb.x - gy.x) / Ix * dt, -6, 6);
    wb.y = clamp(wb.y + (Mb.y - gy.y) / Iy * dt, -6, 6);
    wb.z = clamp(wb.z + (Mb.z - gy.z) / Iz * dt, -6, 6);
    this.q.integrate(wb, dt);

    // fuel
    let flow = 0;
    for (const e of this.engines) flow += e.flow;
    this.fuel = Math.max(0, this.fuel - flow * dt); this.flow = flow;
    if (this.fuel <= 0) for (const e of this.engines) if (e.running) { e.running = false; this.log('FUEL EXHAUSTED: engine flame-out', 'warn'); }
    if ((++this.stepCount & 31) === 0) this.refreshCG();

    this.derive(dt, air, alpha, beta, rr);
    this.checkLimits(dt, hard);
    if (!Number.isFinite(pos.x + pos.y + pos.z + vel.x + vel.y + vel.z + wb.x + wb.y + wb.z)) this.crash('Simulation error');
  }

  touchdown(L, vs) {
    const d = this.def, lim = d.limits, hard = this.realism === REALISM.HARD;
    this.lastTouch = { vs, t: this.time, ias: this.s.ias, gload: this.s.gload, leg: L.n, cross: 0 };
    if (this.realism === REALISM.ARCADE) return;
    if (vs > lim.collapse && hard) { L.failed = true; this.log(`${L.n.toUpperCase()} GEAR COLLAPSED (${vs.toFixed(1)} m/s)`, 'crash'); }
    else if (vs > lim.hard) { this.log(`HARD LANDING ${Math.round(vs / 0.00508)} fpm`, 'warn'); if (hard && L.brake && Math.random() < 0.5) { L.tire = 0.2; this.log('Tyre burst', 'warn'); } }
  }

  checkLimits(dt, hard) {
    const lim = this.def.limits, s = this.s, st = this.status;
    s.warn = {};
    s.warn.stall = s.alpha > 0.88 * this.aStall && !s.onGround;
    s.warn.overspeed = s.ias > lim.vne;
    s.warn.flap = this.surf.flap > 0.5 && s.ias > this.def.flaps.vfe[this.c.flaps] + 3 && this.surf.flap > this.def.flaps.deg[Math.max(0, this.c.flaps - 1)];
    s.warn.gear = this.def.gear.retract && this.surf.gear > 0.05 && s.ias > this.def.gear.vle;
    s.warn.gload = s.gload > lim.gMax * 0.95 || s.gload < lim.gMin * 0.95;
    s.warn.engineTemp = this.engines.some(e => e.temp > 0.95);
    s.warn.fuel = this.fuel < this.def.mass.fuelMax * 0.08;
    s.warn.gearUp = this.def.gear.retract && !s.onGround && this.surf.gear < 0.5 && s.agl < 150 && s.vs < -1 && this.c.throttle.every(t => t < 0.4);
    if (!hard) return;
    if (s.gload > lim.gMax * 1.45 || s.gload < lim.gMin * 1.45) this.crash('Structural failure: wing overloaded');
    else if (s.ias > lim.vne * 1.25) this.crash('Structural failure: flutter (extreme overspeed)');
    for (const e of this.engines) {
      if (e.temp > 1.0 && e.running) { e.overheat += dt; if (e.overheat > 12) { e.failed = true; e.running = false; this.log(`ENGINE ${e.i + 1} DAMAGED (overtemp)`, 'warn'); } } else e.overheat = Math.max(0, e.overheat - dt);
    }
  }

  // ----- derived instrument values
  derive(dt, air, alpha, beta, rr) {
    const s = this.s, e = this.q.euler(), vel = this.vel;
    s.hdg = e.hdg; s.pitch = e.pitch; s.roll = e.roll;
    const V = vel.clone().sub(this.env.weather.wind(this.pos, this.time, Math.max(this.pos.y - this.env.terrain.groundH(this.pos.x, this.pos.z), 0))).len();
    s.tas = V; s.ias = V * Math.sqrt(air.sigma) / KT; s.mach = V / air.a;
    s.alt = this.pos.y; s.indAlt = altimeter(air.p, this.baro);
    s.vs += (vel.y - s.vs) * (1 - Math.exp(-dt / 0.5));
    s.alpha = alpha; s.aoa = alpha * RAD; s.beta = beta * RAD; s.rr = rr;
    s.gs = Math.hypot(vel.x, vel.z); s.track = (Math.atan2(vel.x, -vel.z) * RAD + 360) % 360;
    s.agl = this.pos.y - this.env.terrain.groundH(this.pos.x, this.pos.z);
    s.p = -this.w.z; s.q = this.w.x; s.r = -this.w.y;
    s.air = air;
  }
}
