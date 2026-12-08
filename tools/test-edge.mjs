import { setup, run, print } from './harness.mjs';
import { Autopilot } from '../public/js/sim/autopilot.js';
import { Route, ilsDeviation } from '../public/js/sim/nav.js';
import { clamp, wrap180, FT, KT, NM, DEG } from '../public/js/sim/math.js';

console.log('=== C172 power-off stall from 85 kt, 3000 ft (pitch up steadily)');
{ const { ac } = setup('c172', 'EGLL'); ac.placeAirborne({ x: 0, z: 0, alt: 3000 * FT, hdg: 270, ias: 85 });
  ac.c.throttle.fill(0); let t0 = 0;
  run(ac, 60, (t) => { ac.c.pitch = clamp(ac.c.pitch + 0.004, 0, 0.5); ac.c.roll = clamp(-ac.s.roll * 0.02, -0.3, 0.3);
    if (ac.s.warn && ac.s.warn.stall && !t0) { t0 = t; console.log(`  stall warning at ${ac.s.ias.toFixed(0)} kt aoa ${ac.s.aoa.toFixed(1)}`); } }, 1/240, 4, 'stall'); }

console.log('\n=== C172 ILS autoland EGLL 27L from 8 NM, wind 270@8 gusting');
{ const S = setup('c172', 'EGLL', { windDir: 280, windSpeed: 7, gust: 4, turb: 0.3 }); const end = S.end('27L'), ac = S.ac;
  ac.placeAirborne({ x: end.thr.x - end.dx * 8 * NM + 300, z: end.thr.z - end.dz * 8 * NM, alt: 2000 * FT, hdg: 265, ias: 90, flaps: 0, gear: true });
  const nav = { route: new Route(), ils: end }, ap = new Autopilot(ac, nav); ap.engage(); ap.athr = true; ap.tgt.ias = 85; ap.setLat('APPR'); let st = 0, lm = '';
  run(ac, 400, (t, dt) => { const dev = ilsDeviation(end, ac.pos); const nm = -dev.along / NM;
    if (ap.msg !== lm) { lm = ap.msg; console.log(`  [${t.toFixed(0)}] ${ap.msg}`); }
    if (st === 0 && nm < 4) { ac.c.flaps = 2; ap.tgt.ias = 70; st = 1; } if (st === 1 && nm < 2) { ac.c.flaps = 3; ap.tgt.ias = 65; st = 2; }
    if (ac.s.onGround) { ac.c.brake = 0.6; ac.c.yaw = clamp(wrap180(end.hdg - ac.s.hdg) * 0.1 - ac.s.rr * 0.5, -1, 1); ac.c.throttle.fill(0); }
    ap.update(dt); }, 1/120, 0, 'ils');
  console.log('  touchdown', ac.lastTouch && (ac.lastTouch.vs / 0.00508).toFixed(0) + ' fpm @ ' + ac.lastTouch.ias.toFixed(0) + ' kt', ' stopped x', ac.pos.x.toFixed(0), 'speed', ac.s.gs.toFixed(1), 'cross', ilsDeviation(end, ac.pos).cross.toFixed(1), 'm'); }

console.log('\n=== B738 crosswind takeoff KJFK 13R, wind 220@15 kt gusting');
{ const S = setup('b738', 'KJFK', { windDir: 220, windSpeed: 15 * KT, gust: 5, turb: 0.4 }); const end = S.end('13R'), ac = S.ac; ac.placeOnRunway(end, 30);
  ac.c.parking = false; ac.c.flaps = 3; let lifted = false;
  run(ac, 45, () => { ac.c.throttle.fill(1); ac.c.yaw = clamp(wrap180(end.hdg - ac.s.hdg) * 0.1 - ac.s.rr * 0.6, -1, 1);
    if (ac.s.ias > 148 && !lifted) ac.c.pitch = clamp((10 - ac.s.pitch) * 0.06 - ac.s.q * 0.4, -0.2, 0.4);
    if (!ac.s.onGround) { lifted = true; ac.c.pitch = clamp((12 - ac.s.pitch) * 0.06 - ac.s.q * 0.4, -0.4, 0.4); ac.c.roll = clamp(-ac.s.roll * 0.05 - ac.s.p * 0.2, -1, 1); } }, 1/240, 9, 'xw'); }

console.log('\n=== C172 Lukla 24 downhill takeoff, light load, 2832 m');
{ const S = setup('c172', 'VNLK', {}, 1, { fuel: 70, payload: { front: 85, rear: 0, bag: 0 } }); const end = S.end('24'), ac = S.ac; ac.placeOnRunway(end, 15);
  ac.c.parking = false; ac.c.flaps = 1; ac.surf.flap = 10; let lifted = false;
  run(ac, 30, () => { ac.c.throttle.fill(1); ac.c.yaw = clamp(wrap180(end.hdg - ac.s.hdg) * 0.1 - ac.s.rr * 0.5, -1, 1);
    if (ac.s.ias > 48 && !lifted) ac.c.pitch = 0.2; if (!ac.s.onGround) { lifted = true; ac.c.pitch = clamp((5 - ac.s.pitch) * 0.08 - ac.s.q * 0.3, -0.3, 0.4); } }, 1/240, 3, 'lukla'); }
