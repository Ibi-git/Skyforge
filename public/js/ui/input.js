// Keyboard / mouse / gamepad -> aircraft controls.
import { clamp } from '../sim/math.js';
const approach = (cur, tgt, rate, dt) => cur + clamp(tgt - cur, -rate * dt, rate * dt);
const dz = v => (Math.abs(v) < 0.08 ? 0 : (v - Math.sign(v) * 0.08) / 0.92);
const BLOCK = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab', 'BracketLeft', 'BracketRight', 'Home', 'End', 'PageUp', 'PageDown']);

export class Input {
  constructor(game) {
    this.g = game; this.keys = new Set(); this.pitch = 0; this.roll = 0; this.yaw = 0; this.brake = 0; this.invertPitch = false;
    this.drag = null; this.pad = { prev: [] }; this.padActive = false;
    window.addEventListener('keydown', e => this.down(e));
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    const cv = game.canvas;
    cv.addEventListener('mousedown', e => { this.drag = { x: e.clientX, y: e.clientY }; });
    window.addEventListener('mouseup', () => { this.drag = null; });
    window.addEventListener('mousemove', e => this.move(e));
    cv.addEventListener('dblclick', () => { game.world.look.yaw = game.world.look.pitch = 0; game.world.orbit.yaw = 0; game.world.orbit.pitch = 0.18; });
    cv.addEventListener('wheel', e => { e.preventDefault(); const o = game.world.orbit; o.dist = clamp(o.dist * (e.deltaY > 0 ? 1.08 : 0.93), 0.4, 6); }, { passive: false });
  }
  move(e) {
    if (!this.drag || !this.g.flying || this.g.paused) return;
    const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y; this.drag.x = e.clientX; this.drag.y = e.clientY;
    const w = this.g.world;
    if (w.camMode === 'cockpit') { w.look.yaw = clamp(w.look.yaw - dx * 0.005, -2.6, 2.6); w.look.pitch = clamp(w.look.pitch - dy * 0.004, -1.0, 1.1); }
    else { w.orbit.yaw -= dx * 0.006; w.orbit.pitch = clamp(w.orbit.pitch + dy * 0.004, -0.2, 1.4); }
  }
  down(e) {
    const t = e.target.tagName; if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA') { if (e.code !== 'Escape') return; }
    if (BLOCK.has(e.code)) e.preventDefault();
    this.keys.add(e.code); if (e.repeat) return;
    const g = this.g; if (!g.flying) return;
    if (e.code === 'Escape') { g.togglePause(); return; }
    if (g.paused) return;
    const ac = g.ac, ap = g.ap, p = g.panel;
    switch (e.code) {
      case 'KeyG': ac.toggleGear(); break;
      case 'KeyF': case 'BracketRight': ac.setFlaps(1); g.toast(`Flaps ${ac.def.flaps.deg[ac.c.flaps]}°`); break;
      case 'KeyV': case 'BracketLeft': ac.setFlaps(-1); g.toast(`Flaps ${ac.def.flaps.deg[ac.c.flaps]}°`); break;
      case 'KeyX': ac.c.speedbrake = ac.c.speedbrake > 0.5 ? 0 : 1; if (!ac.def.aero.CDsb) g.toast('No speedbrakes on this aircraft'); break;
      case 'KeyP': ac.c.parking = !ac.c.parking; g.toast(ac.c.parking ? 'Parking brake ON' : 'Parking brake off'); break;
      case 'KeyZ': ap.toggle(); break;
      case 'KeyC': g.toast('Camera: ' + g.world.cycleCamera()); break;
      case 'KeyH': g.toggle('help'); break;
      case 'KeyY': g.toggle('sysPanel'); break;
      case 'KeyM': p.headingUp = !p.headingUp; break;
      case 'Equal': case 'NumpadAdd': p.zoom(-1); break;
      case 'Minus': case 'NumpadSubtract': p.zoom(1); break;
      case 'KeyL': ac.sys.lights.landing = !ac.sys.lights.landing; g.toast('Landing light ' + (ac.sys.lights.landing ? 'ON' : 'off')); break;
      case 'KeyK': g.togglePanel(); break;
      case 'Tab': g.cycleTime(); break;
      case 'Home': ac.c.throttle.fill(1); ap.athr = false; break;
      case 'End': ac.c.throttle.fill(0); ap.athr = false; break;
      case 'KeyR': if (e.shiftKey) g.restart(); break;
      case 'Comma': ac.c.trim = clamp(ac.c.trim - 0.02, -1, 1); break;
      case 'Period': ac.c.trim = clamp(ac.c.trim + 0.02, -1, 1); break;
      case 'Slash': ac.c.trim = 0; break;
    }
  }
  pollPad(dt) {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [], gp = [...pads].find(p => p && p.connected);
    if (!gp) { this.padActive = false; return null; }
    const g = this.g, ac = g.ac, ax = gp.axes, b = i => gp.buttons[i] && gp.buttons[i].pressed;
    const edge = i => { const now = b(i), was = this.pad.prev[i]; this.pad.prev[i] = now; return now && !was; };
    if (edge(3)) ac.toggleGear(); if (edge(5)) ac.setFlaps(1); if (edge(4)) ac.setFlaps(-1); if (edge(2)) g.ap.toggle(); if (edge(1)) g.toast('Camera: ' + g.world.cycleCamera()); if (edge(9)) g.togglePause();
    const thr = (b(7) ? 1 : 0) - (b(6) ? 1 : 0); if (thr) { ac.c.throttle = ac.c.throttle.map(v => clamp(v + thr * 0.45 * dt, 0, 1)); g.ap.athr = false; }
    const out = { roll: dz(ax[0] || 0), pitch: dz(ax[1] || 0), yaw: dz(ax[2] || 0), brake: b(0) ? 1 : 0 };
    const mag = Math.abs(out.roll) + Math.abs(out.pitch) + Math.abs(out.yaw); this.padActive = mag > 0.02;
    return out;
  }
  update(dt) {
    const g = this.g, ac = g.ac, k = this.keys, ap = g.ap, c = ac.c, pad = this.pollPad(dt);
    const up = k.has('ArrowUp'), dn = k.has('ArrowDown'), lt = k.has('ArrowLeft'), rt = k.has('ArrowRight');
    const pTgt = ((dn ? 1 : 0) - (up ? 1 : 0)) * (this.invertPitch ? -1 : 1), rTgt = (rt ? 1 : 0) - (lt ? 1 : 0), yTgt = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    this.pitch = approach(this.pitch, pTgt * 0.85, pTgt ? 1.5 : 3.2, dt); this.roll = approach(this.roll, rTgt, rTgt ? 2.2 : 4, dt); this.yaw = approach(this.yaw, yTgt, yTgt ? 2.5 : 5, dt);
    let pitch = this.pitch, roll = this.roll, yaw = this.yaw;
    if (pad && this.padActive) { pitch = pad.pitch; roll = pad.roll; yaw = pad.yaw || yaw; }
    const manualFlight = Math.abs(pTgt) > 0 || Math.abs(rTgt) > 0 || (pad && this.padActive && (Math.abs(pad.pitch) > 0.15 || Math.abs(pad.roll) > 0.15));
    if (ap.on && manualFlight) ap.disengage('AP OFF — manual input');
    if (!ap.on) { c.pitch = pitch; c.roll = roll; c.yaw = yaw; } else if (Math.abs(yTgt) > 0) c.yaw = yaw;
    // throttle
    const dThr = ((k.has('KeyW') || k.has('PageUp') ? 1 : 0) - (k.has('KeyS') || k.has('PageDown') ? 1 : 0)) * 0.4 * dt;
    if (dThr) { c.throttle = c.throttle.map(v => clamp(v + dThr, 0, 1)); if (ap.athr) { ap.athr = false; g.toast('Autothrottle off'); } }
    c.brake = approach(c.brake, (k.has('Space') || k.has('KeyB') || (pad && pad.brake)) ? 1 : 0, 5, dt);
    c.reverse = k.has('KeyR') && !k.has('ShiftLeft') && !k.has('ShiftRight');
  }
}
