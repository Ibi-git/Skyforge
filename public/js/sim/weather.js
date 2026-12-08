import { DEG, noise2, V3 } from './math.js';

export const PRESETS = {
  clear:  { label: 'Clear & calm',       windDir: 270, windSpeed: 2,  gust: 0, turb: 0.05, vis: 40000, cloudCover: 0.15, cloudBase: 2400, dT: 0,   qnh: 1013.25, surface: 'dry' },
  breezy: { label: 'Breezy',             windDir: 250, windSpeed: 8,  gust: 4, turb: 0.25, vis: 30000, cloudCover: 0.45, cloudBase: 1800, dT: 3,   qnh: 1009.0,  surface: 'dry' },
  cross:  { label: 'Gusty crosswind',    windDir: 320, windSpeed: 11, gust: 7, turb: 0.5,  vis: 20000, cloudCover: 0.6,  cloudBase: 1500, dT: 0,   qnh: 1004.0,  surface: 'wet' },
  fog:    { label: 'Low visibility',     windDir: 190, windSpeed: 2,  gust: 0, turb: 0.05, vis: 900,   cloudCover: 1.0,  cloudBase: 120,  dT: -4,  qnh: 1020.0,  surface: 'wet' },
  winter: { label: 'Winter (cold, icy)', windDir: 30,  windSpeed: 6,  gust: 3, turb: 0.3,  vis: 8000,  cloudCover: 0.8,  cloudBase: 900,  dT: -25, qnh: 1026.0,  surface: 'ice' },
};

export class Weather {
  constructor(o = {}) { Object.assign(this, PRESETS.clear, o); this.seed = Math.random() * 500; }
  apply(p) { Object.assign(this, p); }
  // Wind vector in world axes (x east, z south). windDir = direction the wind blows FROM (degrees).
  wind(pos, t, agl) {
    const f = Math.min(Math.pow(Math.max(agl, 3) / 10, 0.14), 1.55);
    const th = this.windDir * DEG, n = noise2(t * 0.13 + this.seed, 3.1) * 0.5 + 0.5;
    const sp = (this.windSpeed + this.gust * n * n) * f;
    const tl = this.turb * (agl < 600 ? 1.3 : 0.85) * (1 + this.windSpeed * 0.06);
    const s = this.seed;
    const tx = tl * 2.0 * (noise2(t * 0.8 + s, 1.5) + 0.5 * noise2(t * 2.3 + s, 7.7));
    const ty = tl * 1.2 * (noise2(t * 0.7 + s, 11.5) + 0.5 * noise2(t * 2.9 + s, 5.2));
    const tz = tl * 2.0 * (noise2(t * 0.9 + s, 21.5) + 0.5 * noise2(t * 2.1 + s, 9.1));
    return new V3(-Math.sin(th) * sp + tx, ty, Math.cos(th) * sp + tz);
  }
}
