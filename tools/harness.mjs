// Shared helpers for headless simulation tests.
import fs from 'node:fs';
import { Terrain } from '../public/js/sim/terrain.js';
import { Weather } from '../public/js/sim/weather.js';
import { Aircraft, REALISM, defaultLoad } from '../public/js/sim/aircraft.js';
import { runwayEnds } from '../public/js/sim/nav.js';
const rd = p => JSON.parse(fs.readFileSync(new URL('../public/data/' + p, import.meta.url)));
export const AC = Object.fromEntries(rd('aircraft.json').aircraft.map(a => [a.id, a]));
export const AP = Object.fromEntries(rd('airports.json').airports.map(a => [a.icao, a]));
export function setup(acId, icao, wxOver = {}, realism = REALISM.LITE, loadOver = null) {
  const terrain = new Terrain(AP[icao]);
  const weather = new Weather({ windSpeed: 0, gust: 0, turb: 0, ...wxOver });
  const def = AC[acId];
  const ac = new Aircraft(def, { terrain, weather }, { realism, load: loadOver || defaultLoad(def) });
  const ends = runwayEnds(terrain.layout.runways);
  return { terrain, weather, ac, ends, end: id => ends.find(e => e.id === id) };
}
export function run(ac, seconds, ctl, dt = 1 / 240, every = 5, tag = '') {
  let t = ac.time, n = Math.round(seconds / dt), lastPrint = -1e9;
  for (let i = 0; i < n; i++) {
    t += dt; ctl && ctl(t, dt); ac.step(dt, t);
    if (ac.status.crashed) { console.log(tag, 't=' + t.toFixed(1), 'CRASH:', ac.status.reason); break; }
    if (every && t - lastPrint >= every) { lastPrint = t; print(ac, t); }
  }
}
export function print(ac, t) {
  const s = ac.s;
  console.log(`t=${t.toFixed(1).padStart(5)} ias=${s.ias.toFixed(0).padStart(3)} alt=${(s.alt / 0.3048).toFixed(0).padStart(5)}ft agl=${s.agl.toFixed(1).padStart(5)} vs=${(s.vs / 0.00508).toFixed(0).padStart(5)}fpm pit=${s.pitch.toFixed(1).padStart(5)} rol=${s.roll.toFixed(1).padStart(5)} hdg=${s.hdg.toFixed(1).padStart(5)} aoa=${s.aoa.toFixed(1).padStart(5)} g=${s.gload.toFixed(2)} gnd=${s.onGround ? 1 : 0} thr=${ac.c.throttle[0].toFixed(2)} x=${ac.pos.x.toFixed(0)} z=${ac.pos.z.toFixed(0)}`);
}
