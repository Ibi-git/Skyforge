import { setup, run, print } from './harness.mjs';
import { Autopilot } from '../public/js/sim/autopilot.js';
import { Route, ilsDeviation } from '../public/js/sim/nav.js';
import { FT, KT, NM, DEG } from '../public/js/sim/math.js';

function mk(acId, icao, p, wx = {}) {
  const S = setup(acId, icao, wx);
  S.ac.placeAirborne(p);
  const nav = { route: new Route(), ils: null };
  const ap = new Autopilot(S.ac, nav);
  return { ...S, ap, nav };
}
const loop = (S, f) => (t, dt) => { f && f(t); S.ap.update(dt); };

console.log('\n=== C172: climb to 3500 ft, turn to 360, speed 90');
{ const S = mk('c172', 'EGLL', { x: 0, z: 0, alt: 1500 * FT, hdg: 270, ias: 85 }, { windSpeed: 6, windDir: 200, turb: 0.2 });
  S.ap.engage(); S.ap.setAlt(3500 * FT); S.ap.tgt.hdg = 360; S.ap.setLat('HDG'); S.ap.tgt.hdg = 360; S.ap.athr = false;
  S.ap.athr = true; S.ap.tgt.ias = 85;
  run(S.ac, 110, loop(S), 1/120, 10, 'c172'); console.log('AP:', S.ap.lat, S.ap.vert, 'alt tgt', (S.ap.tgt.alt/FT).toFixed(0)); }

console.log('\n=== 737: FLC climb 4000->12000 ft @ 250 kt with athr, then ALT, HDG 090');
{ const S = mk('b738', 'EGLL', { x: 0, z: 0, alt: 4000 * FT, hdg: 270, ias: 250 });
  S.ap.engage(); S.ap.athr = true; S.ap.tgt.ias = 250; S.ap.setAlt(12000 * FT); S.ap.setVert('FLC'); S.ap.tgt.hdg = 90; S.ap.lat = 'HDG';
  run(S.ac, 240, loop(S), 1/60, 20, 'b738'); console.log('AP:', S.ap.lat, S.ap.vert); }

console.log('\n=== 737: ILS 27R autoland from 12 NM, 1500 m left offset');
{ const end = setup('b738', 'EGLL').end('27R');
  const S = mk('b738', 'EGLL', { x: end.thr.x - end.dx * 12 * NM + 1500, z: end.thr.z - end.dz * 12 * NM - 1000, alt: 3000 * FT, hdg: 250, ias: 200, flaps: 2, gear: false });
  S.nav.ils = S.end('27R'); S.ap.engage(); S.ap.athr = true; S.ap.tgt.ias = 190; S.ap.setVert('ALT'); S.ap.tgt.hdg = 270; S.ap.setLat('HDG'); S.ap.tgt.hdg = 275; S.ap.setLat('APPR');
  let stage = 0, lastMsg = '';
  const f = (t) => {
    const dev = ilsDeviation(S.nav.ils, S.ac.pos);
    if (S.ap.msg !== lastMsg) { lastMsg = S.ap.msg; console.log(`  [${t.toFixed(0)}s] ${S.ap.msg} (loc ${dev.loc.toFixed(2)} gs ${dev.gs.toFixed(2)})`); }
    const nm = -dev.along / NM;
    if (stage === 0 && nm < 9) { S.ac.c.gearTarget = 1; S.ac.setFlaps(1); S.ap.tgt.ias = 170; stage = 1; }
    if (stage === 1 && nm < 7) { S.ac.setFlaps(2); S.ap.tgt.ias = 160; stage = 2; }
    if (stage === 2 && nm < 5) { S.ac.c.flaps = 7; S.ap.tgt.ias = 150; stage = 3; }
    if (stage === 3 && nm < 3.5) { S.ac.c.flaps = 8; S.ap.tgt.ias = Math.round(S.ac.refSpeeds().vref + 5); stage = 4; }
    if (S.ac.s.onGround && S.ac.c.parking === false) { S.ac.c.reverse = true; S.ac.c.brake = 0.5; }
  };
  run(S.ac, 420, loop(S, f), 1/120, 30, 'ils');
  console.log('touchdown:', S.ac.lastTouch && { vsFpm: (S.ac.lastTouch.vs/0.00508).toFixed(0), ias: S.ac.lastTouch.ias.toFixed(0) }, 'cross-track m:', ilsDeviation(S.nav.ils, S.ac.pos).cross.toFixed(1), 'gs', (S.ac.s.gs/KT).toFixed(0), 'kt'); }
