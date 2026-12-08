// Smoke test for the browser code: runs the real game modules against stub DOM / three.js objects.
// It cannot judge how things LOOK, but it catches typos, bad references and runtime exceptions in every UI/graphics path.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-smoke-'));
fs.cpSync(path.join(root, 'public'), path.join(tmp, 'public'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}');
// names the code uses from three
const names = new Set(); const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(f => { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (p.endsWith('.js')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/THREE\.([A-Za-z0-9_]+)/g)) names.add(m[1]); });
walk(path.join(root, 'public/js'));
const tdir = path.join(tmp, 'node_modules/three'); fs.mkdirSync(path.join(tdir, 'build'), { recursive: true }); fs.mkdirSync(path.join(tdir, 'examples/jsm/objects'), { recursive: true });
fs.writeFileSync(path.join(tdir, 'package.json'), JSON.stringify({ name: 'three', type: 'module', exports: { '.': './build/three.module.js', './addons/*': './examples/jsm/*' } }));
const stubSrc = `export function stub(n){ const store={}; const f=function(){}; return new Proxy(f,{ get(t,p){ if(p===Symbol.toPrimitive) return ()=>0; if(p===Symbol.iterator) return function*(){}; if(p==='then') return undefined; if(p in store) return store[p]; if(p==='length') return 0; if(typeof p==='symbol') return undefined; return store[p]=stub(String(p)); }, set(t,p,v){ store[p]=v; return true; }, has(){return true}, apply(){ return stub('r'); }, construct(){ return stub('i'); } }); }\n`;
fs.writeFileSync(path.join(tdir, 'build/stub.js'), stubSrc);
fs.writeFileSync(path.join(tdir, 'build/three.module.js'), `import {stub} from './stub.js';\n` + [...names].map(n => `export const ${n} = stub('${n}');`).join('\n') + '\n');
fs.writeFileSync(path.join(tdir, 'examples/jsm/objects/Sky.js'), `import {stub} from '../../../build/stub.js'; export const Sky = stub('Sky');\n`);
const { stub } = await import(pathToFileURL(path.join(tdir, 'build/stub.js')));

// ---- DOM / browser stubs
const els = {}; const el = id => els[id] || (els[id] = stub(id));
globalThis.window = globalThis; globalThis.innerWidth = 1280; globalThis.innerHeight = 720; globalThis.devicePixelRatio = 1;
globalThis.addEventListener = () => {};
globalThis.document = { getElementById: el, createElement: () => stub('el') };
try { Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [] }, configurable: true }); } catch {}
globalThis.speechSynthesis = undefined; globalThis.AudioContext = undefined; globalThis.SpeechSynthesisUtterance = function () {};
let raf = null; globalThis.requestAnimationFrame = cb => { raf = cb; return 1; };
globalThis.fetch = async u => ({ json: async () => JSON.parse(fs.readFileSync(path.join(tmp, 'public', u))) });
const errors = []; process.on('unhandledRejection', e => { errors.push(e); });

await import(pathToFileURL(path.join(tmp, 'public/js/main.js')));
await new Promise(r => setTimeout(r, 200));
const game = globalThis.__game; if (!game.data) { console.error('boot failed'); process.exit(1); }
console.log('boot ok; aircraft:', game.data.aircraft.length, 'airports:', game.data.airports.length);

let now = 1000; const frames = (n, dtms = 16.7) => { for (let i = 0; i < n; i++) { now += dtms; raf(now); } };
let fails = 0;
const attempt = (label, fn) => { try { fn(); console.log('ok  ', label); } catch (e) { fails++; console.log('FAIL', label, '\n     ', e.stack.split('\n').slice(0, 5).join('\n      ')); } };
for (const ac of game.data.aircraft) for (const spawn of ['runway', 'ramp', 'final', 'cruise']) for (const icao of ['EGLL', 'VNLK']) {
  attempt(`${ac.id} / ${icao} / ${spawn}`, () => {
    game.start({ aircraft: ac.id, airport: icao, runway: icao === 'EGLL' ? '27R' : '24', spawn, realism: 1, hour: spawn === 'cruise' ? 22 : 14, preset: spawn === 'final' ? 'fog' : 'clear', quality: 'low', fuelPct: 70, payload: undefined, load: undefined });
    frames(90);
    if (spawn === 'final' || spawn === 'cruise') { game.act('ap'); game.act('mode:hdg'); game.act('adj:alt', 1000); game.act('mode:flc'); game.act('athr'); game.act('routefixes'); game.act('mode:nav'); game.act('mode:appr'); }
    game.addWaypoint(1000, -2000); frames(120);
    game.input.keys.add('ArrowUp'); game.input.keys.add('KeyW'); frames(10); game.input.keys.clear();
    game.pause(); game.pauseAction('surface', 'wet'); game.pauseAction('fail', 'eng0'); game.pauseAction('fail', 'tyre'); game.setWeather('windSpeed', 20); game.weatherCommit('cloudCover'); game.resume(); frames(10);
    game.world.cycleCamera(); frames(3); game.world.cycleCamera(); frames(3); game.world.cycleCamera(); frames(3); game.world.cycleCamera();
  });
}
for (const icao of game.data.airports.map(a => a.icao)) attempt('airport ' + icao, () => { game.start({ aircraft: 'b738', airport: icao, runway: game.data.airports.find(a => a.icao === icao).runways[0].a, spawn: 'runway', realism: 2, hour: 2, preset: 'winter', quality: 'high', load: undefined }); frames(60); });
attempt('crash path', () => { game.start({ aircraft: 'c172', airport: 'EGLL', runway: '27R', spawn: 'cruise', realism: 1, hour: 12, preset: 'clear', quality: 'low' }); game.ac.pos.y = 5; game.ac.vel.set(0, -30, -50); frames(60); if (!game.ac.status.crashed) throw new Error('expected a crash'); });
console.log(errors.length ? 'async errors: ' + errors.map(e => e.stack).join('\n') : 'no async errors'); 
console.log(fails || errors.length ? `\nSMOKE FAILED (${fails} failing cases)` : '\nSMOKE PASSED');
fs.rmSync(tmp, { recursive: true, force: true }); process.exit(fails || errors.length ? 1 : 0);
