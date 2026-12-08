import { setup, run, print } from './harness.mjs';
import { clamp, wrap180, DEG, KT } from '../public/js/sim/math.js';

// scripted pilot: hold runway heading with rudder, rotate at vr
function takeoff(acId, icao, rwy, vr, pitchTarget, flaps, label, wx) {
  const { ac, end } = setup(acId, icao, wx);
  const e = end(rwy); ac.placeOnRunway(e, 20);
  ac.c.flaps = flaps; ac.surf.flap = ac.def.flaps.deg[flaps]; ac.c.parking = false; ac.c.trim = ac.trimFor(vr, 1.0);
  console.log(`\n=== ${label}: ${ac.def.name} on ${icao} ${rwy}, mass ${ac.mass.toFixed(0)} kg, cg ${(ac.cg*100).toFixed(0)}%MAC, CLmax clean ${ac.CLmaxClean.toFixed(2)} @ ${(ac.aStall/DEG).toFixed(1)} deg`);
  const sp = ac.refSpeeds(); console.log('refs', Object.fromEntries(Object.entries(sp).map(([k,v])=>[k,v.toFixed(0)])));
  let lifted = false, x0 = ac.pos.x, z0 = ac.pos.z, rollDist = 0, gearUp = false;
  const ctl = (t) => {
    ac.c.throttle.fill(1);
    const herr = wrap180(e.hdg - ac.s.hdg);
    ac.c.yaw = clamp(herr * 0.08 - ac.s.rr * 0.5, -1, 1);
    if (ac.s.ias > vr && !lifted) { ac.c.pitch = clamp((pitchTarget - ac.s.pitch) * 0.06 - ac.s.q * 0.4, -0.2, 0.4); }
    if (!ac.s.onGround && !lifted) { lifted = true; rollDist = Math.hypot(ac.pos.x - x0, ac.pos.z - z0); console.log(`liftoff at ${ac.s.ias.toFixed(0)} kt after ${rollDist.toFixed(0)} m`); }
    if (lifted) { ac.c.pitch = clamp((pitchTarget - ac.s.pitch) * 0.08 - ac.s.q * 0.3, -0.6, 0.6); ac.c.roll = clamp(-ac.s.roll * 0.05 - ac.s.p * 0.2, -1, 1);
      if (ac.s.agl > 30 && ac.def.gear.retract && !gearUp) { ac.c.gearTarget = 0; gearUp = true; } }
  };
  run(ac, 60, ctl, 1 / 240, 6, label);
  return ac;
}
takeoff('c172', 'EGLL', '27R', 55, 8, 1, 'C172');
takeoff('kingair', 'EGLL', '27R', 100, 10, 1, 'KingAir');
takeoff('cj4', 'EGLL', '27R', 105, 10, 1, 'CJ4');
takeoff('b738', 'EGLL', '27R', 145, 12, 3, 'B738');
