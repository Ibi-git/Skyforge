// SkyForge game controller: boots the world, starts flights, runs the fixed-step simulation loop.
import { World } from './gfx/world.js';
import { Terrain } from './sim/terrain.js';
import { Weather, PRESETS } from './sim/weather.js';
import { Aircraft } from './sim/aircraft.js';
import { Autopilot } from './sim/autopilot.js';
import { Route, runwayEnds, approachFixes, bearing } from './sim/nav.js';
import { Panel } from './ui/panel.js';
import { Input } from './ui/input.js';
import { GameAudio } from './ui/audio.js';
import * as UI from './ui/hud.js';
import { DEG, KT, FT, FPM, NM, clamp, wrap360 } from './sim/math.js';

const $ = id => document.getElementById(id);
const STEP = { 1: 1 / 120, 2: 1 / 120, 4: 1 / 60, 8: 1 / 60, 16: 1 / 30 };

const game = {
  canvas: $('view'), data: null, world: null, ac: null, ap: null, nav: null, weather: null, terrain: null, ends: [],
  cfg: { aircraft: 'c172', airport: 'EGLL', runway: '27R', spawn: 'runway', realism: 1, hour: 14, preset: 'clear', quality: 'medium', fuelPct: 70 },
  flying: false, paused: false, timeScale: 1, effScale: 1, simT: 0, crashShown: false,

  toast: UI.toast, toggle: UI.toggle,
  togglePanel() { $('panelWrap').classList.toggle('down'); },
  cycleTime() { const v = [1, 2, 4, 8, 16], i = (v.indexOf(this.timeScale) + 1) % v.length; this.timeScale = v[i]; UI.toast(`Time compression ×${this.timeScale} (airborne only)`); },

  // ------------------------------------------------------------------ start a flight
  start(cfg) {
    const { aircraft, airports } = this.data, def = aircraft.find(a => a.id === cfg.aircraft), apt = airports.find(a => a.icao === cfg.airport);
    this.cfg = cfg; this.simT = 0; this.crashShown = false;
    UI.hidePlanner(); UI.hidePause(); $('crashScreen').classList.add('hidden');
    const terrain = this.terrain = new Terrain(apt), weather = this.weather = new Weather(PRESETS[cfg.preset]);
    const w = this.world; w.setQuality(cfg.quality); w.hour = cfg.hour;
    w.setAirport(apt, terrain, { b738: aircraft.find(a => a.id === 'b738') }, weather);
    const ac = this.ac = new Aircraft(def, { terrain, weather }, { realism: cfg.realism, load: cfg.load });
    w.setAircraft(def); w.camMode = 'cockpit'; w.look.yaw = w.look.pitch = 0;
    const ends = this.ends = runwayEnds(terrain.layout.runways), end = ends.find(e => e.id === cfg.runway) || ends[0];
    this.nav = { route: new Route(), ils: end.ils ? end : (ends.find(e => e.rw === end.rw && e.ils) || null) };
    this.ap = new Autopilot(ac, this.nav);
    this.spawn(cfg.spawn, def, apt, end);
    this.paused = false; this.flying = true; this.timeScale = 1;
    UI.buildHud(this); $('hud').classList.remove('hidden'); $('panelWrap').classList.remove('hidden', 'down'); $('help').classList.add('hidden');
    this.audio.start(); this.audio.said = {};
    const ap = this.ap; ap.tgt.hdg = Math.round(end.hdg); ap.tgt.alt = Math.round((apt.elev + 2000 * FT) / (100 * FT)) * 100 * FT;
  },
  restart() { this.start(this.cfg); },

  spawn(mode, def, apt, end) {
    const ac = this.ac, sp = ac.refSpeeds(), cat = def.category;
    const takeoffSetup = () => { ac.c.parking = false; ac.c.flaps = def.flaps.takeoff; ac.surf.flap = def.flaps.deg[def.flaps.takeoff]; ac.c.trim = ac.trimFor(sp.vr, 1.0); };
    if (mode === 'ramp' && this.terrain.layout.aprons.length) {
      const a = this.terrain.layout.aprons[0], hdg = bearing(a.cx, a.cz, end.thr.x, end.thr.z);
      ac.restOnGround(a.cx, a.cz, hdg); ac.c.parking = true; ac.c.flaps = 0;
      for (const e of ac.engines) { e.running = true; e.n = e.target(0); }
      if (ac.realism === 2) { ac.sys.battery = false; ac.sys.avionics = false; ac.sys.fuelPump = false; ac.engines.forEach(e => { e.running = false; e.n = 0; }); UI.toast('Cold & dark: BATT, FUEL PUMP, then START (Y panel). Taxi to the runway.'); }
      else UI.toast('Ramp start: release the parking brake (P) and taxi to the runway.');
      ac.c.flaps = def.flaps.takeoff; ac.surf.flap = def.flaps.deg[def.flaps.takeoff]; ac.c.trim = ac.trimFor(sp.vr, 1.0);
    } else if (mode === 'final') {
      const nm = cat === 'piston' ? 4 : cat === 'turboprop' ? 6 : 8, dist = nm * NM, flIdx = Math.max(0, def.flaps.landing - 1);
      const alt = end.elev + Math.tan(3 * DEG) * dist + 25, ias = Math.round(sp.vref + 8);
      ac.placeAirborne({ x: end.thr.x - end.dx * dist, z: end.thr.z - end.dz * dist, alt, hdg: end.hdg, ias, gamma: -3, flaps: flIdx, gear: true });
      this.ap.tgt.ias = ias;
      UI.toast(end.ils ? `Final for ${end.id}. Press Z, then APPR for an automatic ILS approach.` : `Final for ${end.id} (no ILS here).`);
    } else if (mode === 'cruise') {
      const t = { piston: [3500 * FT, 100], turboprop: [9000 * FT, 190], jet: [def.id === 'cj4' ? 12000 * FT : 10000 * FT, def.id === 'cj4' ? 230 : 250] }[cat];
      const mountain = (apt.terrain.amp || 0) > 200, alt = apt.elev + (mountain ? 1100 : t[0]), dist = mountain ? 5000 : 9000;
      ac.placeAirborne({ x: end.thr.x - end.dx * dist, z: end.thr.z - end.dz * dist, alt, hdg: end.hdg, ias: t[1], gamma: 0, flaps: 0, gear: false });
      this.ap.tgt.ias = t[1]; this.ap.tgt.alt = Math.round(alt / (100 * FT)) * 100 * FT; UI.toast(mountain ? 'Mountain airport: watch the terrain display (red = above you).' : 'Airborne and trimmed. Press Z for the autopilot.');
    } else {
      ac.placeOnRunway(end, Math.min(40, end.len * 0.04)); takeoffSetup();
      this.ap.tgt.ias = Math.round((sp.vr + 15) / 5) * 5; UI.toast(`On runway ${end.id}: full throttle (W / Home), rotate at ${Math.round(sp.vr)} kt.`);
    }
  },

  // ------------------------------------------------------------------ UI actions
  act(a, n) {
    const ac = this.ac, ap = this.ap, nav = this.nav, s = ac.s;
    if (a === 'ap') ap.toggle(); else if (a === 'athr') { ap.toggleAthr(); }
    else if (a.startsWith('mode:')) {
      const m = a.slice(5); if (!ap.on) ap.engage();
      if (m === 'hdg') ap.setLat('HDG'); else if (m === 'nav') ap.setLat('NAV'); else if (m === 'appr') ap.setLat('APPR');
      else if (m === 'alt') ap.setVert('ALT'); else if (m === 'vs') ap.setVert('VS', clamp(Math.round(s.vs / (100 * FPM)) * 100 * FPM, -ap.cfg.vsMax, ap.cfg.vsMax)); else if (m === 'flc') ap.setVert('FLC');
    }
    else if (a === 'adj:hdg') ap.tgt.hdg = wrap360(ap.tgt.hdg + n);
    else if (a === 'adj:alt') ap.setAlt(Math.max(0, ap.tgt.alt + n * FT));
    else if (a === 'adj:vs') { ap.tgt.vs = clamp(ap.tgt.vs + n * FPM, -ap.cfg.vsMax, ap.cfg.vsMax); if (ap.on && ap.vert === 'VS') { /* applies live */ } }
    else if (a === 'adj:spd') ap.tgt.ias = Math.max(40, ap.tgt.ias + n);
    else if (a === 'adj:baro') ac.baro = n === 0 ? 1013.25 : clamp(ac.baro + n, 940, 1050);
    else if (a === 'ils') { nav.ils = this.ends.find(e => e.id === n) || null; if (!n) { ap.armLoc = ap.armGs = false; } }
    else if (a === 'routeclear') { nav.route.clear(); if (ap.lat === 'NAV') ap.setLat('HDG'); }
    else if (a === 'routefixes') { if (!nav.ils) { UI.toast('Select an ILS first'); return; } nav.route.clear(); approachFixes(nav.ils).forEach(f => nav.route.add(f)); UI.toast('Route set. Press NAV, then APPR to arm the ILS.'); }
    else if (a.startsWith('sys:')) {
      const k = a.slice(4), S = ac.sys, L = S.lights;
      if (k === 'batt') S.battery = !S.battery; else if (k === 'avi') S.avionics = !S.avionics; else if (k === 'pump') S.fuelPump = !S.fuelPump; else if (k === 'nav') L.nav = !L.nav;
      else if (k === 'beacon') L.beacon = !L.beacon; else if (k === 'strobe') L.strobe = !L.strobe; else if (k === 'land') L.landing = !L.landing; else if (k === 'taxi') L.taxi = !L.taxi;
      else if (k === 'pitot') S.pitotHeat = !S.pitotHeat; else if (k === 'park') ac.c.parking = !ac.c.parking;
    }
    else if (a.startsWith('start:')) ac.startEngine(Number(a.slice(6)));
  },
  addWaypoint(x, z) { const R = this.nav.route; R.add({ id: `WP${R.wps.length + 1}`, x, z }); UI.toast(`Waypoint WP${R.wps.length} added — press NAV on the autopilot`); },

  setWeather(k, v) {
    const w = this.weather; if (k === 'windSpeed' || k === 'gust') w[k] = v * KT; else if (k === 'cloudBase') w[k] = v * FT; else w[k] = v;
    if (k === 'qnh') this.ac.baro = v;
  },
  weatherCommit(k) { if (k === 'cloudCover' || k === 'cloudBase') this.world.buildClouds(this.weather); },

  togglePause() { this.paused ? this.resume() : this.pause(); },
  pause() { if (!this.flying || this.ac.status.crashed) return; this.paused = true; UI.showPause(this); },
  resume() { this.paused = false; UI.hidePause(); },
  pauseAction(a, v) {
    const ac = this.ac, w = this.weather;
    switch (a) {
      case 'resume': this.resume(); return;
      case 'restart': this.restart(); return;
      case 'planner': this.flying = false; UI.hidePause(); $('hud').classList.add('hidden'); $('panelWrap').classList.add('hidden'); UI.showPlanner(); return;
      case 'surface': w.surface = v; this.world.airportGfx.setCondition(v); break;
      case 'timeScale': this.timeScale = Number(v); break;
      case 'realism': ac.realism = Number(v); this.cfg.realism = Number(v); break;
      case 'quality': this.cfg.quality = v; this.world.setQuality(v); break;
      case 'toggle': if (v === 'voice') this.audio.voice = !this.audio.voice; else if (v === 'sound') this.audio.on = !this.audio.on; else this.input.invertPitch = !this.input.invertPitch; break;
      case 'hour': this.world.hour = v; return;
      case 'exposure': this.world.setExposure(v); return;
      case 'volume': this.audio.master = v; return;
      case 'fail':
        if (v.startsWith('eng')) ac.failEngine(Number(v.slice(3)));
        else if (v === 'tyre') { const L = ac.legs.find(l => l.brake); if (L) { L.tire = 0.2; UI.toast('Tyre burst'); } }
        else if (v === 'fuel') { ac.fuel *= 0.5; UI.toast('Fuel leak: half the fuel is gone'); }
        else if (v === 'fix') { ac.engines.forEach(e => { e.failed = false; }); ac.legs.forEach(l => { l.tire = 1; l.failed = false; }); UI.toast('Systems repaired (engines can be restarted from the Y panel)'); }
        break;
    }
    if (this.paused) UI.showPause(this);
  },
};

// ====================================================================== main loop
let last = performance.now(), panelAcc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.1); last = now;
  if (!game.flying) return; // planner is showing: no need to render the 3D scene behind it
  const { ac, ap, world } = game;
  game.effScale = (ac.s.onGround || ac.s.agl < 200) ? 1 : game.timeScale;
  if (!game.paused) {
    game.input.update(dt);
    const sim = dt * game.effScale, h = STEP[game.effScale] || 1 / 120, n = clamp(Math.ceil(sim / h), 1, 90), sdt = sim / n;
    for (let i = 0; i < n; i++) { game.simT += sdt; ap.update(sdt); ac.step(sdt, game.simT); if (ac.status.crashed) break; }
    for (const ev of ac.events.splice(0)) { if (ev.level !== 'crash') UI.toast(ev.msg); }
    if (ac.status.crashed && !game.crashShown) { game.crashShown = true; setTimeout(() => UI.showCrash(game, ac.status.reason), 1400); }
  }
  world.update(ac, game.weather, game.paused ? 0 : dt, game.paused ? 0 : game.effScale);
  panelAcc += dt;
  if (panelAcc > 1 / 30) { game.panel.draw({ ac, ap, nav: game.nav, terrain: game.terrain, dt: panelAcc, showIls: false }, game.simT); panelAcc = 0; }
  UI.updateHud(game, dt); game.audio.cockpit = world.camMode === 'cockpit'; game.audio.update(ac, game.simT, dt, game.paused);
}

async function boot() {
  try {
    const [a, p] = await Promise.all([fetch('/data/aircraft.json').then(r => r.json()), fetch('/data/airports.json').then(r => r.json())]);
    game.data = { aircraft: a.aircraft, airports: p.airports };
    game.world = new World(game.canvas); game.audio = new GameAudio();
    game.input = new Input(game); game.panel = new Panel($('panel'), { addWaypoint: (x, z) => game.addWaypoint(x, z) });
    UI.initPlanner(game); requestAnimationFrame(frame);
  } catch (err) {
    console.error(err); $('loading').classList.remove('hidden');
    $('loading').innerHTML = `<b>Could not start.</b><br>${err.message}<br><small>SkyForge needs a browser with WebGL. If the page is blank, run <code>npm install</code> so three.js is available.</small>`;
  }
}
window.__game = game; boot();
