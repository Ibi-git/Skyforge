// Procedural audio (no sound files): engine tone/roar, wind, stall horn, tyre chirp and GPWS voice callouts.
import { clamp, FT, KT } from '../sim/math.js';

export class GameAudio {
  constructor() { this.ctx = null; this.on = true; this.voice = true; this.said = {}; this.lastTouch = null; this.master = 0.5; }
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC(), out = this.out = c.createGain(); out.gain.value = this.master; out.connect(c.destination);
    const noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const mkNoise = (type, freq, q) => { const s = c.createBufferSource(); s.buffer = noise; s.loop = true; const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(f); f.connect(g); g.connect(out); s.start(); return { f, g }; };
    this.wind = mkNoise('bandpass', 500, 0.6); this.roar = mkNoise('lowpass', 600, 0.7); this.hiss = mkNoise('highpass', 2500, 0.5);
    this.osc = c.createOscillator(); this.osc.type = 'sawtooth'; this.oscG = c.createGain(); this.oscG.gain.value = 0; this.oscF = c.createBiquadFilter(); this.oscF.type = 'lowpass'; this.oscF.frequency.value = 900;
    this.osc.connect(this.oscF); this.oscF.connect(this.oscG); this.oscG.connect(out); this.osc.start();
    this.horn = c.createOscillator(); this.horn.type = 'square'; this.horn.frequency.value = 680; this.hornG = c.createGain(); this.hornG.gain.value = 0; this.horn.connect(this.hornG); this.hornG.connect(out); this.horn.start();
  }
  chirp() { const c = this.ctx; if (!c) return; const s = c.createBufferSource(), b = c.createBuffer(1, c.sampleRate * 0.35, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length); s.buffer = b; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.8; const g = c.createGain(); g.gain.value = 0.45; s.connect(f); f.connect(g); g.connect(this.out); s.start(); }
  say(key, text, gap = 4) {
    if (!this.voice || !window.speechSynthesis) return; const now = performance.now();
    if (this.said[key] && now - this.said[key] < gap * 1000) return; this.said[key] = now;
    const u = new SpeechSynthesisUtterance(text); u.rate = 1.15; u.pitch = 0.8; u.volume = 0.9; speechSynthesis.cancel(); speechSynthesis.speak(u);
  }
  update(ac, t, dt, paused) {
    if (!this.ctx) return; const c = this.ctx, now = c.currentTime, s = ac.s;
    if (paused || !this.on || ac.status.crashed) { this.out.gain.setTargetAtTime(0, now, 0.1); return; }
    this.out.gain.setTargetAtTime(this.master, now, 0.1);
    const e = ac.engines[0], run = ac.engines.some(x => x.running), n = ac.engines.reduce((a, x) => a + (x.running ? x.n : 0), 0) / ac.engines.length, ias = s.ias;
    const cab = this.cockpit !== false ? 0.55 : 1;
    if (e.d.type === 'piston') {
      this.osc.frequency.setTargetAtTime(Math.max(20, e.rpm / 60 * 4), now, 0.08); this.oscF.frequency.setTargetAtTime(500 + 900 * n, now, 0.1); this.oscG.gain.setTargetAtTime(run ? (0.05 + 0.1 * n) * cab : 0, now, 0.1);
      this.roar.g.gain.setTargetAtTime(run ? (0.05 + 0.12 * n) * cab : 0, now, 0.1); this.roar.f.frequency.setTargetAtTime(300 + 500 * n, now, 0.1);
    } else {
      const isJet = e.d.type === 'jet';
      this.osc.frequency.setTargetAtTime(isJet ? 120 + 260 * n : 60 + 40 * n, now, 0.2); this.oscF.frequency.setTargetAtTime(800 + 1500 * n, now, 0.2); this.oscG.gain.setTargetAtTime(run ? (isJet ? 0.015 : 0.05) * (0.3 + n) * cab : 0, now, 0.2);
      this.roar.g.gain.setTargetAtTime(run ? (0.05 + 0.3 * n * n) * cab : 0, now, 0.2); this.roar.f.frequency.setTargetAtTime(350 + 1400 * n, now, 0.2);
      this.hiss.g.gain.setTargetAtTime(run && isJet ? 0.12 * n * n * n * cab : 0, now, 0.2);
    }
    const w = clamp(ias / 200, 0, 1.3);
    this.wind.g.gain.setTargetAtTime(s.onGround ? Math.min(w, 0.25) * 0.12 : 0.03 + w * w * 0.32, now, 0.2); this.wind.f.frequency.setTargetAtTime(300 + 1200 * w, now, 0.2);
    const stall = s.warn && s.warn.stall; this.hornG.gain.setTargetAtTime(stall && Math.sin(t * 22) > -0.2 ? 0.12 : 0, now, 0.02);
    if (ac.lastTouch && ac.lastTouch !== this.lastTouch) { this.lastTouch = ac.lastTouch; this.chirp(); }
    // GPWS voice
    const ra = s.agl / FT, down = s.vs < -0.5 && !s.onGround, jetty = ac.def.category !== 'piston';
    if (down && ac.surf.gear > 0.9) for (const h of [50, 40, 30, 20, 10]) if (ra < h + 4 && ra > h - 4 && jetty) this.say('ra' + h, String(h), 0.8);
    if (down && ra < 25 && ra > 8 && jetty && ac.c.throttle[0] > 0.15) this.say('retard', 'Retard', 3);
    if (down && ra < 1000 && s.vs < -9 && ra > 30) this.say('sink', 'Sink rate', 5);
    if (down && ra < 300 && s.vs < -13) this.say('pull', 'Pull up', 3);
    if (ac.def.gear.retract && ac.surf.gear < 0.5 && down && ra < 220 && ra > 40) this.say('gear', 'Too low, gear', 5);
    if (s.warn && s.warn.overspeed) this.say('ovs', 'Overspeed', 6);
  }
}
