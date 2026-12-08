// Procedural terrain around an airport: flat pads (runways/taxiways/aprons) blended into noise terrain.
// Frame: x east, z south, y up (metres). Runway headings are magnetic; the world grid is aligned to magnetic north.
import { DEG, clamp, lerp, smooth, fbm2, V3, strSeed } from './math.js';

export const SURF = {
  asphalt: { mu: 0.80, roll: 0.018 }, concrete: { mu: 0.78, roll: 0.016 },
  grass: { mu: 0.45, roll: 0.060 }, gravel: { mu: 0.45, roll: 0.055 }, dirt: { mu: 0.42, roll: 0.070 },
  sand: { mu: 0.40, roll: 0.090 }, snow: { mu: 0.25, roll: 0.070 }, ice: { mu: 0.10, roll: 0.020 },
  water: { mu: 0.05, roll: 0.900 },
};
const PAVED_COND = { dry: { k: 1, r: 1 }, wet: { k: 0.6, r: 1.2 }, snow: { k: 0.32, r: 3.5 }, ice: { k: 0.13, r: 1 } };
const SOFT_COND = { dry: 1, wet: 0.78, snow: 0.62, ice: 0.55 };

function rectDist(r, x, z) { // signed distance (m): negative inside
  const rx = x - r.cx, rz = z - r.cz;
  const u = rx * r.dx + rz * r.dz, v = -rx * r.dz + rz * r.dx;
  const qx = Math.abs(u) - r.hl, qy = Math.abs(v) - r.hw;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
}
const rectU = (r, x, z) => (x - r.cx) * r.dx + (z - r.cz) * r.dz;

// Derive runway vectors, taxiways and pads from airport JSON.
export function buildLayout(ap) {
  const runways = ap.runways.map(r => {
    const h = r.hdg * DEG, dx = Math.sin(h), dz = -Math.cos(h);
    const elev = r.elev ?? ap.elev, slope = r.slope || 0;
    return { ...r, dx, dz, elev, slope, rect: { cx: r.cx, cz: r.cz, dx, dz, hl: r.len / 2, hw: r.wid / 2, elev, slope } };
  });
  const taxi = [];
  for (const r of runways) {
    const side = r.taxi === undefined ? 1 : r.taxi;
    if (!side) continue;
    const rx = -r.dz * side, rz = r.dx * side, off = r.wid / 2 + 160;
    taxi.push({ cx: r.cx + rx * off, cz: r.cz + rz * off, dx: r.dx, dz: r.dz, hl: r.len * 0.48, hw: 11, elev: r.elev, slope: r.slope, kind: 'taxi' });
    for (const f of [-0.42, -0.16, 0.16, 0.42]) {
      const px = r.cx + r.dx * r.len * f, pz = r.cz + r.dz * r.len * f;
      taxi.push({ cx: px + rx * off / 2, cz: pz + rz * off / 2, dx: rx, dz: rz, hl: off / 2, hw: 11, elev: r.elev + r.slope * r.len * f, slope: 0, kind: 'taxi' });
    }
  }
  const aprons = (ap.aprons || []).map(a => {
    const h = (a.rot || 0) * DEG;
    return { cx: a.x, cz: a.z, dx: Math.cos(h), dz: Math.sin(h), hl: a.w / 2, hw: a.d / 2, elev: a.elev ?? ap.elev, slope: 0, kind: 'apron' };
  });
  return { runways, taxi, aprons };
}

export class Terrain {
  constructor(ap) {
    this.ap = ap; this.T = ap.terrain || {};
    this.layout = buildLayout(ap);
    this.pads = [...this.layout.runways.map(r => r.rect), ...this.layout.taxi, ...this.layout.aprons];
    const s = strSeed(ap.icao || 'x');
    this.ox = (s & 1023) * 0.37; this.oz = ((s >> 10) & 1023) * 0.41;
    this.n0 = this.rawNoise(0, 0);
    this.flat = ap.flatMargin ?? 70; this.blend = ap.blend ?? 350;
  }
  rawNoise(x, z) {
    const T = this.T, sc = T.scale || 5000;
    let n = fbm2(x / sc + (this.ox || 0), z / sc + (this.oz || 0), T.oct || 5);
    if (T.ridge) { const r = 1 - Math.abs(fbm2(x / (sc * 0.8) + 31.7, z / (sc * 0.8) - 12.3, 4)); n = n * (1 - T.ridge) + (r * 2 - 1) * T.ridge; }
    return n;
  }
  natural(x, z) {
    const T = this.T;
    let h = this.ap.elev + (T.amp ?? 10) * (this.rawNoise(x, z) - this.n0);
    if (T.gauss) for (const g of T.gauss) { const d2 = (x - g.x) ** 2 + (z - g.z) ** 2; h += g.h * Math.exp(-d2 / (2 * g.r * g.r)); }
    if (T.valley) {
      const v = T.valley, a = v.angle * DEG, l = Math.abs(x * Math.cos(a) + z * Math.sin(a));
      h += v.rise * Math.pow(smooth(v.half, v.half + v.width, l), 1.25);
    }
    if (T.sea) {
      let s = -1e9;
      for (const p of T.sea) s = Math.max(s, x * p.nx + z * p.nz - p.d);
      if (s > -400) { const t = smooth(0, 380, s); h = lerp(h, -28, t); }
    }
    return h;
  }
  heightAt(x, z) {
    let best = 0, padH = 0;
    for (const r of this.pads) {
      const d = rectDist(r, x, z) - this.flat;
      if (d > this.blend) continue;
      const m = 1 - smooth(0, this.blend, d);
      if (m > best) { best = m; padH = r.elev + r.slope * rectU(r, x, z); }
    }
    if (best >= 1) return padH;
    const n = this.natural(x, z);
    return best <= 0 ? n : lerp(n, padH, best);
  }
  padDist(x, z) { let m = 1e9; for (const r of this.pads) m = Math.min(m, rectDist(r, x, z)); return m; }
  groundH(x, z) { return Math.max(this.heightAt(x, z), 0); } // sea surface at 0
  isWater(x, z) { return this.heightAt(x, z) < 0; }
  normalAt(x, z, e = 2) {
    const hx = this.groundH(x + e, z) - this.groundH(x - e, z), hz = this.groundH(x, z + e) - this.groundH(x, z - e);
    return new V3(-hx / (2 * e), 1, -hz / (2 * e)).norm();
  }
  // Which surface is under (x,z)? Returns {key, mu, roll}
  surfaceAt(x, z, wx) {
    let key = null;
    for (const r of this.layout.runways) if (rectDist(r.rect, x, z) <= 0) { key = r.surf || 'asphalt'; break; }
    if (!key) for (const r of this.layout.taxi) if (rectDist(r, x, z) <= 0) { key = 'asphalt'; break; }
    if (!key) for (const r of this.layout.aprons) if (rectDist(r, x, z) <= 0) { key = 'concrete'; break; }
    if (!key) {
      const h = this.heightAt(x, z);
      key = h < 0 ? 'water' : (this.T.snowLine && h > this.T.snowLine ? 'snow' : (this.T.ground || 'grass'));
    }
    const base = SURF[key] || SURF.grass, cond = (wx && wx.surface) || 'dry';
    if (key === 'asphalt' || key === 'concrete') { const c = PAVED_COND[cond]; return { key, mu: base.mu * c.k, roll: base.roll * c.r }; }
    const f = SOFT_COND[cond] ?? 1;
    return { key, mu: base.mu * f, roll: base.roll };
  }
  onRunway(x, z) { for (const r of this.layout.runways) if (rectDist(r.rect, x, z) <= 0) return r; return null; }
}
