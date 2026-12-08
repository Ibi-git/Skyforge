// DOM user interface. All state lives in `game` (see main.js); this file only builds markup and forwards events.
import { PRESETS } from '../sim/weather.js';
import { runwayEnds, fmtLat, fmtLon, toLatLon } from '../sim/nav.js';
import { buildLayout } from '../sim/terrain.js';
import { KT, FT, FPM, NM } from '../sim/math.js';

const $ = id => document.getElementById(id);
const fmt = (n, d = 0) => Number(n).toLocaleString('en-GB', { maximumFractionDigits: d, minimumFractionDigits: d });
const hhmm = h => `${String(Math.floor(h) % 24).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
const seg = (name, items, cur) => `<div class="seg">${items.map(([v, l]) => `<button data-set="${name}" data-v="${v}" class="${String(cur) === String(v) ? 'sel' : ''}">${l}</button>`).join('')}</div>`;
export const calcWB = (def, load) => {
  let m = def.mass.empty, mom = m * def.cg.empty;
  for (const s of def.stations) { const kg = load.payload[s.id] || 0; m += kg; mom += kg * s.arm; }
  m += load.fuel; mom += load.fuel * def.cg.fuel; return { m, cg: mom / m };
};
export const endsOf = ap => runwayEnds(buildLayout(ap).runways);

// ====================================================================== planner
export function initPlanner(game) {
  const { aircraft, airports } = game.data, cfg = game.cfg, root = $('plannerCols');
  $('loading').classList.add('hidden');
  const resetLoad = () => { const d = aircraft.find(a => a.id === cfg.aircraft); cfg.payload = {}; for (const s of d.stations) cfg.payload[s.id] = s.def || 0; cfg.fuelPct = 70; };
  if (!cfg.payload) resetLoad();
  const render = () => {
    const def = aircraft.find(a => a.id === cfg.aircraft), ap = airports.find(a => a.icao === cfg.airport), ends = endsOf(ap);
    if (!ends.find(e => e.id === cfg.runway)) cfg.runway = ends[0].id;
    const load = { fuel: def.mass.fuelMax * cfg.fuelPct / 100, payload: cfg.payload }, wb = calcWB(def, load);
    const over = wb.m > def.mass.mtow, cgOK = wb.cg >= def.cg.fwd && wb.cg <= def.cg.aft, lo = def.cg.fwd - 0.12, hi = def.cg.aft + 0.12, pc = v => ((v - lo) / (hi - lo) * 100).toFixed(1) + '%';
    root.innerHTML = `
      <div>
        <h3>Aircraft</h3>
        ${aircraft.map(a => `<button class="opt ${a.id === cfg.aircraft ? 'sel' : ''}" data-pick="aircraft" data-v="${a.id}">${a.name}<small>${a.role} · MTOW ${fmt(a.mass.mtow)} kg · Vne ${a.limits.vne} kt</small></button>`).join('')}
        <h3>Airport</h3>
        ${airports.map(a => `<button class="opt ${a.icao === cfg.airport ? 'sel' : ''}" data-pick="airport" data-v="${a.icao}">${a.name} <b>${a.icao}/${a.iata}</b><small>${a.city}, ${a.country} · ${a.tier} · elev ${fmt(a.elev / FT)} ft · ${a.runways.length} rwy</small></button>`).join('')}
      </div>
      <div>
        <h3>Runway &amp; start</h3>
        <div class="row"><label>Runway</label><select data-sel="runway">${ends.map(e => `<option value="${e.id}" ${e.id === cfg.runway ? 'selected' : ''}>${e.id} · ${Math.round(e.len)} m · ${Math.round(e.hdg)}°${e.ils ? ' · ILS ' + e.ils.freq.toFixed(2) : ''}</option>`).join('')}</select></div>
        ${seg('spawn', [['runway', 'On runway'], ['ramp', 'At the ramp'], ['final', 'Final approach'], ['cruise', 'Airborne']], cfg.spawn)}
        <h3>Realism</h3>
        ${seg('realism', [[0, 'Arcade'], [1, 'Sim-Lite'], [2, 'Study-level']], cfg.realism)}
        <div class="keys">${['Assisted flight, forgiving ground and no damage.', 'Full aerodynamics; crashes on bad impacts.', 'Overstress, overspeed and engine damage; gear collapse; cold-and-dark ramp start.'][cfg.realism]}</div>
        <h3>Conditions</h3>
        <div class="row"><label>Local time</label><input type="range" min="0" max="24" step="0.25" value="${cfg.hour}" data-range="hour"><output>${hhmm(cfg.hour)}</output></div>
        <div class="row"><label>Weather</label><select data-sel="preset">${Object.entries(PRESETS).map(([k, p]) => `<option value="${k}" ${k === cfg.preset ? 'selected' : ''}>${p.label}</option>`).join('')}</select></div>
        <h3>Graphics</h3>
        ${seg('quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], cfg.quality)}
      </div>
      <div>
        <h3>Weight &amp; balance — ${def.name}</h3>
        <div class="row"><label>Fuel</label><input type="range" min="5" max="100" value="${cfg.fuelPct}" data-range="fuelPct"><output>${fmt(def.mass.fuelMax * cfg.fuelPct / 100)} kg</output></div>
        ${def.stations.map(s => `<div class="row"><label>${s.name}</label><input type="range" min="0" max="${s.max}" step="5" value="${cfg.payload[s.id] || 0}" data-pay="${s.id}"><output>${fmt(cfg.payload[s.id] || 0)} kg</output></div>`).join('')}
        <div class="wb">
          <div>Take-off mass <b class="${over ? 'warn' : ''}">${fmt(wb.m)} kg</b> / MTOW ${fmt(def.mass.mtow)} kg ${over ? '<span class="warn">OVERWEIGHT</span>' : ''}</div>
          <div class="cgbar" style="--f:${pc(def.cg.fwd)};--a:${pc(def.cg.aft)}"><i style="left:${pc(wb.cg)}"></i></div>
          <div>CG <b class="${cgOK ? '' : 'warn'}">${(wb.cg * 100).toFixed(1)}% MAC</b> (limits ${(def.cg.fwd * 100).toFixed(0)}–${(def.cg.aft * 100).toFixed(0)}%) ${cgOK ? '' : '<span class="warn">OUT OF LIMITS</span>'}</div>
        </div>
        <button class="fly" data-fly>FLY</button>
        <div class="keys"><b>↑↓←→</b> pitch/roll · <b>A D</b> rudder · <b>W S</b> throttle · <b>Space</b> brakes · <b>G</b> gear · <b>F V</b> flaps · <b>Z</b> autopilot · <b>C</b> camera · <b>H</b> all controls · <b>Esc</b> pause</div>
      </div>`;
  };
  root.onclick = e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.pick) { cfg[t.dataset.pick] = t.dataset.v; if (t.dataset.pick === 'aircraft') resetLoad(); render(); }
    else if (t.dataset.set) { cfg[t.dataset.set] = isNaN(t.dataset.v) ? t.dataset.v : Number(t.dataset.v); render(); }
    else if (t.dataset.fly !== undefined) { cfg.load = { fuel: aircraft.find(a => a.id === cfg.aircraft).mass.fuelMax * cfg.fuelPct / 100, payload: { ...cfg.payload } }; game.start(cfg); }
  };
  root.onchange = e => { if (e.target.dataset.sel) { cfg[e.target.dataset.sel] = e.target.value; render(); } };
  root.oninput = e => {
    const t = e.target;
    if (t.dataset.range) { cfg[t.dataset.range] = Number(t.value); if (t.dataset.range === 'hour') t.nextElementSibling.textContent = hhmm(cfg.hour); else render(); }
    else if (t.dataset.pay) { cfg.payload[t.dataset.pay] = Number(t.value); render(); }
  };
  render();
}
export const showPlanner = () => $('planner').classList.remove('hidden');
export const hidePlanner = () => $('planner').classList.add('hidden');

// ====================================================================== in-flight HUD
export function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2200); }
export function toggle(id) { $(id).classList.toggle('hidden'); }

const HELP = `<h4 style="margin:0 0 6px;color:#8b95a0;letter-spacing:.14em;font-size:11px">CONTROLS</h4><div class="g">
<div><b>↑ ↓</b> elevator (↓ = pull up) · <b>← →</b> ailerons<br><b>A / D</b> rudder &amp; nose-wheel steering<br><b>W / S</b> throttle · <b>Home / End</b> full / idle<br><b>Space / B</b> wheel brakes · <b>P</b> parking brake<br><b>R</b> hold: reverse thrust (on the ground)<br><b>G</b> landing gear · <b>F / V</b> flaps down / up<br><b>X</b> speed-brake · <b>, . /</b> pitch trim (centre)</div>
<div><b>Z</b> autopilot · <b>C</b> camera (cockpit/chase/tower/wing)<br><b>Mouse drag</b> look / orbit · <b>wheel</b> zoom · dbl-click reset<br><b>M</b> map orientation · <b>+ −</b> map range · click map = waypoint<br><b>L</b> landing light · <b>Y</b> systems · <b>K</b> hide/show panel<br><b>Tab</b> time compression · <b>Esc</b> pause menu<br><b>Shift+R</b> restart flight · <b>H</b> this help<br>Gamepad: sticks fly, triggers throttle, A brakes, Y gear, LB/RB flaps</div></div>`;

export function buildHud(game) {
  $('help').innerHTML = HELP;
  const ac = game.ac, nav = game.nav, ends = game.ends.filter(e => e.ils);
  const adj = (lab, id, vals) => `<div class="sel4"><span>${lab}</span><b id="${id}">-</b>${vals.map(v => `<button data-a="adj:${lab.toLowerCase()}" data-n="${v}">${v > 0 ? '+' : '−'}${Math.abs(v)}</button>`).join('')}</div>`;
  $('apPanel').innerHTML = `
    <h4><span>Autopilot</span><span id="apStat">OFF</span></h4>
    <div class="btns"><button data-a="ap" id="b_ap">AP</button><button data-a="athr" id="b_athr">A/THR</button><button data-a="mode:hdg" id="b_hdg">HDG</button><button data-a="mode:nav" id="b_nav">NAV</button>
      <button data-a="mode:appr" id="b_appr">APPR</button><button data-a="mode:alt" id="b_alt">ALT</button><button data-a="mode:vs" id="b_vs">V/S</button><button data-a="mode:flc" id="b_flc">FLC</button></div>
    ${adj('HDG', 'v_hdg', [-10, -1, 1, 10])}${adj('ALT', 'v_alt', [-1000, -100, 100, 1000])}${adj('VS', 'v_vs', [-500, -100, 100, 500])}${adj('SPD', 'v_spd', [-10, -1, 1, 10])}
    <div class="mini">ILS / approach<select id="ilsSel"><option value="">— none —</option>${ends.map(e => `<option value="${e.id}">${e.id}  ·  ${e.ils.freq.toFixed(2)} MHz</option>`).join('')}</select></div>
    <div class="mini">Route: <span id="routeTxt" style="color:#ff5fd2">empty (click the map)</span></div>
    <button class="wide" data-a="routefixes">Route to approach fixes of selected ILS</button><button class="wide" data-a="routeclear">Clear route</button>
    <div class="sel4" style="margin-top:6px"><span>BARO</span><b id="v_baro" style="grid-column:2/4">-</b><button data-a="adj:baro" data-n="-1">−1</button><button data-a="adj:baro" data-n="1">+1</button><button data-a="adj:baro" data-n="0">STD</button></div>`;
  $('ilsSel').value = nav.ils && nav.ils.ils ? nav.ils.id : '';
  $('ilsSel').onchange = e => game.act('ils', e.target.value);
  $('apPanel').onclick = e => { const b = e.target.closest('button[data-a]'); if (b) game.act(b.dataset.a, b.dataset.n !== undefined ? Number(b.dataset.n) : undefined); };
  const L = ac.sys.lights, sw = [['batt', 'BATT'], ['avi', 'AVIONICS'], ['pump', 'FUEL PUMP'], ['nav', 'NAV LT'], ['beacon', 'BEACON'], ['strobe', 'STROBE'], ['land', 'LANDING'], ['taxi', 'TAXI'], ['pitot', 'PITOT HT']];
  $('sysPanel').innerHTML = `<h4><span>Systems</span><span>Y</span></h4><div class="btns">${sw.map(([k, l]) => `<button data-a="sys:${k}" id="s_${k}">${l}</button>`).join('')}</div>
    <div class="btns">${ac.engines.map((e, i) => `<button data-a="start:${i}" id="s_e${i}" style="grid-column:span ${ac.engines.length > 2 ? 1 : 1}">START ${i + 1}</button>`).join('')}<button data-a="sys:park" id="s_park">PARK BRK</button></div>`;
  $('sysPanel').onclick = e => { const b = e.target.closest('button[data-a]'); if (b) game.act(b.dataset.a); };
}

let hudT = 0;
export function updateHud(game, dt) {
  hudT += dt; if (hudT < 0.12) return; hudT = 0;
  const { ac, ap, nav, weather, world } = game, s = ac.s, def = ac.def, on = (id, v) => $(id).classList.toggle('on', !!v);
  const endur = ac.flow > 0 ? ac.fuel / ac.flow / 3600 : 0, tl = toLatLon(world.ap, ac.pos.x, ac.pos.z);
  $('info').innerHTML = `<div class="t">${def.name} · ${world.ap.icao}</div>
    <span class="k">IAS</span> <span class="v">${fmt(s.ias)} kt</span> <span class="k">GS</span> <span class="v">${fmt(s.gs / KT)}</span> <span class="k">M</span> <span class="v">${s.mach.toFixed(2)}</span><br>
    <span class="k">ALT</span> <span class="v">${fmt(s.indAlt / FT)} ft</span> <span class="k">AGL</span> <span class="v">${fmt(Math.max(0, s.agl) / FT)}</span><br>
    <span class="k">V/S</span> <span class="v">${fmt(s.vs / FPM)} fpm</span> <span class="k">HDG</span> <span class="v">${String(Math.round(s.hdg) % 360).padStart(3, '0')}°</span><br>
    <span class="k">AOA</span> <span class="v">${s.aoa.toFixed(1)}°</span> <span class="k">G</span> <span class="v">${s.gload.toFixed(2)}</span> <span class="k">WIND</span> <span class="v">${String(Math.round(weather.windDir)).padStart(3, '0')}°/${Math.round(weather.windSpeed / KT)}</span><br>
    <span class="k">FUEL</span> <span class="v">${fmt(ac.fuel)} kg</span> <span class="k">END</span> <span class="v">${Math.floor(endur)}h${String(Math.floor((endur % 1) * 60)).padStart(2, '0')}</span><br>
    <span class="k">MASS</span> <span class="v">${fmt(ac.mass)} kg</span> <span class="k">CG</span> <span class="v" style="color:${ac.cgOK() ? '#e8ebee' : '#ff4a3d'}">${(ac.cg * 100).toFixed(0)}%</span><br>
    <span class="k">POS</span> <span class="v">${fmtLat(tl.lat)} ${fmtLon(tl.lon)}</span><br>
    <span class="k">TIME</span> <span class="v">${hhmm(world.hour)}</span> <span class="k">SIM</span> <span class="v">×${game.effScale}</span> <span class="k">CAM</span> <span class="v">${world.camMode}</span>`;
  // autopilot
  on('b_ap', ap.on); on('b_athr', ap.athr); on('b_hdg', ap.on && ap.lat === 'HDG'); on('b_nav', ap.on && ap.lat === 'NAV'); on('b_appr', ap.on && (ap.lat === 'LOC' || ap.vert === 'GS' || ap.vert === 'FLARE'));
  on('b_alt', ap.on && ap.vert === 'ALT'); on('b_vs', ap.on && ap.vert === 'VS'); on('b_flc', ap.on && ap.vert === 'FLC');
  $('b_appr').classList.toggle('arm', ap.armLoc || ap.armGs);
  $('apStat').textContent = ap.on ? `${ap.lat}${ap.armLoc ? '·LOC' : ''} / ${ap.vert}${ap.armGs ? '·GS' : ''}` : 'OFF';
  $('apStat').style.color = ap.on ? '#38e07b' : '#8b95a0';
  $('v_hdg').textContent = String(Math.round(ap.tgt.hdg) % 360).padStart(3, '0') + '°'; $('v_alt').textContent = fmt(ap.tgt.alt / FT) + ' ft'; $('v_vs').textContent = fmt(ap.tgt.vs / FPM) + ' fpm'; $('v_spd').textContent = Math.round(ap.tgt.ias) + ' kt';
  $('v_baro').textContent = ac.baro.toFixed(0) + ' hPa';
  const R = nav.route; $('routeTxt').textContent = R.wps.length ? R.wps.map((w, i) => (i === R.idx ? '▶' : '') + w.id).join(' → ') : 'empty (click the map)';
  // systems
  const L = ac.sys.lights; on('s_batt', ac.sys.battery); on('s_avi', ac.sys.avionics); on('s_pump', ac.sys.fuelPump); on('s_nav', L.nav); on('s_beacon', L.beacon); on('s_strobe', L.strobe); on('s_land', L.landing); on('s_taxi', L.taxi); on('s_pitot', ac.sys.pitotHeat); on('s_park', ac.c.parking);
  ac.engines.forEach((e, i) => on('s_e' + i, e.running));
  // alerts
  const al = [], w = s.warn || {}; const push = (t, c) => al.push(`<div class="${c}">${t}</div>`);
  if (ac.status.crashed) return;
  if (w.stall) push('STALL', 'red'); if (w.overspeed) push('OVERSPEED', 'red'); if (w.gearUp) push('GEAR', 'amber'); if (w.flap) push('FLAPS OVERSPEED', 'amber'); if (w.gear) push('GEAR OVERSPEED', 'amber');
  if (w.gload) push('G-LIMIT', 'amber'); if (w.fuel) push('LOW FUEL', 'amber'); if (w.engineTemp) push('ENGINE TEMP', 'amber');
  ac.engines.forEach((e, i) => { if (e.failed) push(`ENGINE ${i + 1} FAIL`, 'red'); else if (!e.running && ac.sys.battery) push(`ENGINE ${i + 1} OFF`, 'cyan'); });
  if (ap.msg && ac.time - ap.msgT < 4) push(ap.msg, 'cyan');
  if (!ac.cgOK() && s.onGround) push('CG OUT OF LIMITS', 'amber');
  $('alerts').innerHTML = al.join('');
}

// ====================================================================== pause & crash
export function showPause(game) {
  const { weather: w, ac, world, cfg } = game, el = $('pauseMenu'); el.classList.remove('hidden');
  const sl = (lab, k, min, max, step, val, unit, conv = v => v) => `<div class="row"><label>${lab}</label><input type="range" min="${min}" max="${max}" step="${step}" value="${val}" data-wx="${k}"><output>${conv(val)}${unit}</output></div>`;
  const chips = (name, items, cur) => `<div class="chips">${items.map(([v, l]) => `<button data-pm="${name}" data-v="${v}" class="${String(cur) === String(v) ? 'sel' : ''}">${l}</button>`).join('')}</div>`;
  el.innerHTML = `<div class="dlg"><h2>Paused</h2><div class="grid2"><div>
    <h3>Weather</h3>
    ${sl('Wind from', 'windDir', 0, 359, 1, Math.round(w.windDir), '°')}${sl('Wind speed', 'windSpeed', 0, 50, 1, Math.round(w.windSpeed / KT), ' kt')}${sl('Gusts', 'gust', 0, 30, 1, Math.round(w.gust / KT), ' kt')}${sl('Turbulence', 'turb', 0, 1, 0.05, w.turb, '')}
    ${sl('Visibility', 'vis', 300, 50000, 100, w.vis, ' m')}${sl('Cloud cover', 'cloudCover', 0, 1, 0.05, w.cloudCover, '')}${sl('Cloud base', 'cloudBase', 100, 6000, 50, Math.round(w.cloudBase / FT), ' ft', v => fmt(v))}
    ${sl('ISA deviation', 'dT', -30, 30, 1, w.dT, ' °C')}${sl('QNH', 'qnh', 960, 1045, 1, Math.round(w.qnh), ' hPa')}
    <h3>Runway condition</h3>${chips('surface', [['dry', 'Dry'], ['wet', 'Wet'], ['snow', 'Snow'], ['ice', 'Ice']], w.surface)}
    </div><div>
    <h3>Simulation</h3>
    <div class="row"><label>Time of day</label><input type="range" min="0" max="24" step="0.25" value="${world.hour.toFixed(2)}" data-pm-range="hour"><output>${hhmm(world.hour)}</output></div>
    <div class="row"><label>Brightness</label><input type="range" min="0.4" max="1.8" step="0.05" value="${world.exposure}" data-pm-range="exposure"><output>${world.exposure.toFixed(2)}</output></div>
    <div class="row"><label>Volume</label><input type="range" min="0" max="1" step="0.05" value="${game.audio.master}" data-pm-range="volume"><output>${game.audio.master.toFixed(2)}</output></div>
    <h3>Time compression (airborne only)</h3>${chips('timeScale', [[1, '1×'], [2, '2×'], [4, '4×'], [8, '8×'], [16, '16×']], game.timeScale)}
    <h3>Realism</h3>${chips('realism', [[0, 'Arcade'], [1, 'Sim-Lite'], [2, 'Study-level']], ac.realism)}
    <h3>Graphics</h3>${chips('quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], cfg.quality)}
    <h3>Options</h3>${chips('toggle', [['voice', game.audio.voice ? 'GPWS voice: on' : 'GPWS voice: off'], ['sound', game.audio.on ? 'Sound: on' : 'Sound: off'], ['invert', game.input.invertPitch ? 'Pitch inverted' : 'Pitch normal']], '')}
    <h3>Failures (practice emergencies)</h3><div class="chips">${ac.engines.map((e, i) => `<button data-pm="fail" data-v="eng${i}">Fail engine ${i + 1}</button>`).join('')}<button data-pm="fail" data-v="tyre">Burst tyre</button><button data-pm="fail" data-v="fuel">Fuel leak (−50%)</button><button data-pm="fail" data-v="fix">Repair all</button></div>
    </div></div>
    <div class="acts"><button class="main" data-pm="resume">Resume</button><button data-pm="restart">Restart flight</button><button data-pm="planner">New flight (planner)</button></div></div>`;
  el.onclick = e => { const b = e.target.closest('button[data-pm]'); if (b) game.pauseAction(b.dataset.pm, b.dataset.v); };
  el.oninput = e => { const t = e.target; if (t.dataset.wx) { game.setWeather(t.dataset.wx, Number(t.value)); t.nextElementSibling.textContent = t.value + (t.nextElementSibling.textContent.replace(/^[-\d.,]+/, '')); } else if (t.dataset.pmRange) { game.pauseAction(t.dataset.pmRange, Number(t.value)); t.nextElementSibling.textContent = t.dataset.pmRange === 'hour' ? hhmm(Number(t.value)) : Number(t.value).toFixed(2); } };
  el.onchange = e => { if (e.target.dataset.wx) game.weatherCommit(e.target.dataset.wx); };
}
export const hidePause = () => $('pauseMenu').classList.add('hidden');
export function showCrash(game, reason) {
  const el = $('crashScreen'), t = game.ac.lastTouch; el.classList.remove('hidden');
  el.innerHTML = `<div class="dlg crash"><h2>Flight ended</h2><p>${reason}</p>${t ? `<p>Last touchdown: ${fmt(t.vs / FPM)} fpm at ${fmt(t.ias)} kt</p>` : ''}<div class="acts"><button class="main" data-pm="restart">Try again</button><button data-pm="planner">New flight</button></div></div>`;
  el.onclick = e => { const b = e.target.closest('button[data-pm]'); if (b) { el.classList.add('hidden'); game.pauseAction(b.dataset.pm); } };
}
