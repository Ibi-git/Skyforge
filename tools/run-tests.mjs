// `npm test`: flight-model regression tests with pass/fail assertions, followed by the browser-code smoke test.
import { spawnSync } from 'node:child_process';
import { setup, run } from './harness.mjs';
import { Autopilot } from '../public/js/sim/autopilot.js';
import { Route, ilsDeviation } from '../public/js/sim/nav.js';
import { clamp, wrap180, FT, KT, NM } from '../public/js/sim/math.js';

let fails = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); if (!ok) fails++; };
const quiet = (fn) => { const l = console.log; console.log = () => {}; try { return fn(); } finally { console.log = l; } };

function takeoff(acId, icao, rwy, vr, pitchT) {
  const { ac, end } = setup(acId, icao), e = end(rwy); ac.placeOnRunway(e, 20); ac.c.flaps = ac.def.flaps.takeoff; ac.surf.flap = ac.def.flaps.deg[ac.c.flaps]; ac.c.parking = false; ac.c.trim = ac.trimFor(vr, 1);
  let lifted = false, lift = null, roll = 0, gearUp = false; const x0 = ac.pos.x, z0 = ac.pos.z;
  quiet(() => run(ac, 70, () => {
    ac.c.throttle.fill(1); ac.c.yaw = clamp(wrap180(e.hdg - ac.s.hdg) * 0.08 - ac.s.rr * 0.5, -1, 1);
    if (ac.s.ias > vr && !lifted) ac.c.pitch = clamp((pitchT - ac.s.pitch) * 0.06 - ac.s.q * 0.4, -0.2, 0.4);
    if (!ac.s.onGround && !lifted) { lifted = true; lift = ac.s.ias; roll = Math.hypot(ac.pos.x - x0, ac.pos.z - z0); }
    if (lifted) { ac.c.pitch = clamp((pitchT - ac.s.pitch) * 0.08 - ac.s.q * 0.3, -0.6, 0.6); ac.c.roll = clamp(-ac.s.roll * 0.05 - ac.s.p * 0.2, -1, 1); if (ac.s.agl > 30 && ac.def.gear.retract && !gearUp) { ac.c.gearTarget = 0; gearUp = true; } }
  }, 1 / 240, 0));
  return { ac, lift, roll };
}
let r = takeoff('c172', 'EGLL', '27R', 55, 8);
check('C172 takeoff: lift-off speed 45-62 kt', r.lift > 45 && r.lift < 62, `(${r.lift && r.lift.toFixed(0)} kt)`);
check('C172 takeoff: ground roll 150-450 m', r.roll > 150 && r.roll < 450, `(${r.roll.toFixed(0)} m)`);
check('C172 climbs > 400 fpm', r.ac.s.vs / 0.00508 > 400 && !r.ac.status.crashed, `(${(r.ac.s.vs / 0.00508).toFixed(0)} fpm)`);
r = takeoff('kingair', 'EGLL', '27R', 100, 10); check('King Air takeoff 90-120 kt, airborne', r.lift > 90 && r.lift < 120 && !r.ac.status.crashed, `(${r.lift && r.lift.toFixed(0)} kt)`);
r = takeoff('cj4', 'EGLL', '27R', 105, 10); check('CJ4 takeoff 95-125 kt, airborne', r.lift > 95 && r.lift < 125 && !r.ac.status.crashed, `(${r.lift && r.lift.toFixed(0)} kt)`);
r = takeoff('b738', 'EGLL', '27R', 145, 12); check('737 takeoff 135-165 kt, airborne, no tail-strike crash', r.lift > 135 && r.lift < 165 && !r.ac.status.crashed, `(${r.lift && r.lift.toFixed(0)} kt, ${r.roll.toFixed(0)} m)`);

function ils(acId, rwy, wx, flapsAt, startNm, alt, ias, appSpeeds) {
  const S = setup(acId, 'EGLL', wx), end = S.end(rwy), ac = S.ac;
  ac.placeAirborne({ x: end.thr.x - end.dx * startNm * NM + 800, z: end.thr.z - end.dz * startNm * NM - 500, alt: alt * FT, hdg: 265, ias, flaps: 0, gear: acId === 'c172' });
  const nav = { route: new Route(), ils: end }, ap = new Autopilot(ac, nav); ap.engage(); ap.athr = true; ap.tgt.ias = ias; ap.setLat('APPR'); let st = 0;
  quiet(() => run(ac, 900, (t, dt) => {
    const d = ilsDeviation(end, ac.pos), nm = -d.along / NM;
    while (st < flapsAt.length && nm < flapsAt[st][0]) { const f = flapsAt[st]; if (f[1] === 'gear') ac.c.gearTarget = 1; else ac.c.flaps = f[1]; ap.tgt.ias = typeof f[2] === 'function' ? f[2](ac) : f[2]; st++; }
    if (ac.s.onGround) { ac.c.brake = 0.5; ac.c.reverse = true; ac.c.yaw = clamp(wrap180(end.hdg - ac.s.hdg) * 0.1 - ac.s.rr * 0.5, -1, 1); }
    ap.update(dt);
  }, 1 / 120, 0));
  return { ac, d: ilsDeviation(end, ac.pos) };
}
let L = ils('b738', '27R', {}, [[9, 'gear', 170], [8, 1, 170], [7, 2, 160], [5, 7, 150], [3.5, 8, ac => Math.round(ac.refSpeeds().vref + 5)]], 12, 3000, 200);
check('737 ILS autoland: no crash, soft touchdown, on centreline', !L.ac.status.crashed && L.ac.lastTouch && L.ac.lastTouch.vs < 2.5 && Math.abs(L.d.cross) < 15, `(${L.ac.lastTouch ? (L.ac.lastTouch.vs / 0.00508).toFixed(0) : '-'} fpm, off-centre ${L.d.cross.toFixed(1)} m)`);
L = ils('c172', '27L', { windDir: 280, windSpeed: 7, gust: 4, turb: 0.3 }, [[3.5, 2, 70], [1.5, 3, 65]], 6, 1800, 90);
check('C172 ILS autoland in gusty wind: lands and stops on runway', !L.ac.status.crashed && L.ac.lastTouch && L.ac.s.gs < 1 && Math.abs(L.d.cross) < 22, `(${L.ac.lastTouch ? (L.ac.lastTouch.vs / 0.00508).toFixed(0) : '-'} fpm)`);

{ const { ac } = setup('b738', 'EGLL'); ac.placeAirborne({ x: 0, z: 0, alt: 4000 * FT, hdg: 270, ias: 250 }); const ap = new Autopilot(ac, { route: new Route(), ils: null });
  ap.engage(); ap.athr = true; ap.tgt.ias = 250; ap.setAlt(12000 * FT); ap.setVert('FLC'); quiet(() => run(ac, 260, (t, dt) => ap.update(dt), 1 / 60, 0));
  check('737 autopilot FLC climb captures 12,000 ft and holds', Math.abs(ac.s.indAlt / FT - 12000) < 60 && ap.vert === 'ALT', `(${(ac.s.indAlt / FT).toFixed(0)} ft)`); }
{ const { ac } = setup('c172', 'EGLL'); ac.placeAirborne({ x: 0, z: 0, alt: 6000 * FT, hdg: 270, ias: 80 }); ac.c.throttle.fill(0); let warned = null; const base = ac.c.trim;
  // gentle 1 kt/s deceleration: hold altitude with elevator, never snatch the stick
  quiet(() => run(ac, 90, (t) => { ac.c.pitch = clamp((ac.s.vs * -0.04) + ac.c.pitch * 0 + (t * 0.0035), -0.2, 0.6); ac.c.roll = clamp(-ac.s.roll * 0.04 - ac.s.p * 0.2, -0.5, 0.5); if (ac.s.warn && ac.s.warn.stall && !warned) warned = ac.s.ias; }, 1 / 240, 0));
  check('C172 stall warning comes at slow speed (45-68 kt) in a gentle power-off stall', warned !== null && warned > 45 && warned < 68, `(${warned && warned.toFixed(0)} kt; real 1g stall about 48-53 kt)`); }
{ const { ac, end } = setup('c172', 'VNLK', {}, 1, { fuel: 70, payload: { front: 85, rear: 0, bag: 0 } }); ac.placeOnRunway(end('24'), 15); ac.c.parking = false; ac.c.flaps = 1; ac.surf.flap = 10; let lifted = false;
  quiet(() => run(ac, 25, () => { ac.c.throttle.fill(1); ac.c.yaw = clamp(wrap180(end('24').hdg - ac.s.hdg) * 0.1 - ac.s.rr * 0.5, -1, 1); if (ac.s.ias > 48 && !lifted) ac.c.pitch = 0.2; if (!ac.s.onGround) { lifted = true; ac.c.pitch = clamp((5 - ac.s.pitch) * 0.08 - ac.s.q * 0.3, -0.3, 0.4); } }, 1 / 240, 0));
  check('Lukla 2,832 m downhill takeoff in a C172 works', lifted && !ac.status.crashed); }
{ let ok = true; for (const id of ['c172', 'kingair', 'cj4', 'b738']) { const { ac, end } = setup(id, 'EGLL'); ac.placeOnRunway(end('27R'), 30); ac.c.parking = false; quiet(() => run(ac, 40, null, 1 / 120, 0)); if (ac.s.gs > 3) ok = false; }
  check('No runaway creep at idle on a flat runway', ok); }
{ const { ac } = setup('c172', 'EGLL'); ac.placeAirborne({ x: 0, z: 3000, alt: 5, hdg: 270, ias: 80 }); ac.pos.y = 8; ac.vel.set(-40, -25, 0); quiet(() => run(ac, 5, null, 1 / 240, 0)); check('Dive into the ground is detected as a crash', ac.status.crashed, ac.status.reason); }

const smoke = spawnSync(process.execPath, [new URL('./smoke-gfx.mjs', import.meta.url).pathname], { encoding: 'utf8' });
const lastLine = smoke.stdout.trim().split('\n').slice(-1)[0];
check('Browser code smoke test (all aircraft x airports x spawn modes)', smoke.status === 0, `(${lastLine})`);
if (smoke.status !== 0) console.log(smoke.stdout.split('\n').filter(l => l.startsWith('FAIL') || l.startsWith('  ')).slice(0, 20).join('\n'));
console.log(fails ? `\n${fails} test(s) FAILED` : '\nAll tests passed'); process.exit(fails ? 1 : 0);
