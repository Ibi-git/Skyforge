import { setup, run } from './harness.mjs';
import { Autopilot } from '../public/js/sim/autopilot.js';
import { Route, ilsDeviation } from '../public/js/sim/nav.js';
import { clamp, wrap180, FT, NM } from '../public/js/sim/math.js';
const S = setup('c172', 'EGLL', { windDir: 280, windSpeed: 7, gust: 4, turb: 0.3 }); const end = S.end('27L'), ac = S.ac;
ac.placeAirborne({ x: end.thr.x - end.dx * 6 * NM + 300, z: end.thr.z - end.dz * 6 * NM, alt: 1800 * FT, hdg: 265, ias: 90, flaps: 0, gear: true });
const nav = { route: new Route(), ils: end }, ap = new Autopilot(ac, nav); ap.engage(); ap.athr = true; ap.tgt.ias = 85; ap.setLat('APPR'); let st = 0, lm = '';
run(ac, 520, (t, dt) => { const dev = ilsDeviation(end, ac.pos); const nm = -dev.along / NM;
  if (ap.msg !== lm) { lm = ap.msg; console.log(`  [${t.toFixed(0)}] ${ap.msg}`); }
  if (st === 0 && nm < 3.5) { ac.c.flaps = 2; ap.tgt.ias = 70; st = 1; } if (st === 1 && nm < 1.5) { ac.c.flaps = 3; ap.tgt.ias = 65; st = 2; }
  if (ac.s.onGround) { ac.c.brake = 0.6; ac.c.yaw = clamp(wrap180(end.hdg - ac.s.hdg) * 0.1 - ac.s.rr * 0.5, -1, 1); ac.c.throttle.fill(0); }
  ap.update(dt); }, 1/120, 0, 'ils');
console.log('touchdown', ac.lastTouch && (ac.lastTouch.vs / 0.00508).toFixed(0) + ' fpm @ ' + ac.lastTouch.ias.toFixed(0) + ' kt', '| now x', ac.pos.x.toFixed(0), 'gs', ac.s.gs.toFixed(1), 'cross', ilsDeviation(end, ac.pos).cross.toFixed(1), 'm', ac.status.crashed ? ac.status.reason : '');
// performance: physics steps per second
const P = setup('b738', 'EGLL'); P.ac.placeAirborne({ x: 0, z: 0, alt: 3000, hdg: 90, ias: 250 });
const t0 = performance.now(); let t = 0; for (let i = 0; i < 200000; i++) { t += 1 / 240; P.ac.step(1 / 240, t); }
console.log('physics steps/sec:', Math.round(200000 / ((performance.now() - t0) / 1000)), '(need 240 at 1x)');
