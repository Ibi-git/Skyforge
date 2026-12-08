// Core math helpers: units, vectors, quaternions, noise.
export const DEG = Math.PI / 180, RAD = 180 / Math.PI;
export const KT = 0.514444, FT = 0.3048, NM = 1852, G = 9.80665, FPM = 0.00508;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const wrap360 = d => ((d % 360) + 360) % 360;
export const wrap180 = d => { d = wrap360(d); return d > 180 ? d - 360 : d; };
export const sgn = x => (x < 0 ? -1 : 1);

export class V3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new V3(this.x, this.y, this.z); }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  scale(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  addScaled(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  cross(v) { return new V3(this.y * v.z - this.z * v.y, this.z * v.x - this.x * v.z, this.x * v.y - this.y * v.x); }
  len() { return Math.hypot(this.x, this.y, this.z); }
  norm() { const l = this.len() || 1; return this.scale(1 / l); }
}

// Quaternion maps BODY -> WORLD. Body frame = three.js object frame:
// +x right, +y up, +z aft (nose points to -z). World: +x east, +y up, +z south (north = -z).
export class Q {
  constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; }
  clone() { return new Q(this.x, this.y, this.z, this.w); }
  static axis(ax, ay, az, ang) { const s = Math.sin(ang / 2); return new Q(ax * s, ay * s, az * s, Math.cos(ang / 2)); }
  mul(b) {
    return new Q(
      this.w * b.x + this.x * b.w + this.y * b.z - this.z * b.y,
      this.w * b.y - this.x * b.z + this.y * b.w + this.z * b.x,
      this.w * b.z + this.x * b.y - this.y * b.x + this.z * b.w,
      this.w * b.w - this.x * b.x - this.y * b.y - this.z * b.z);
  }
  normalize() { const l = Math.hypot(this.x, this.y, this.z, this.w) || 1; this.x /= l; this.y /= l; this.z /= l; this.w /= l; return this; }
  rot(v) { // rotate body vector into world
    const { x: qx, y: qy, z: qz, w: qw } = this;
    const tx = 2 * (qy * v.z - qz * v.y), ty = 2 * (qz * v.x - qx * v.z), tz = 2 * (qx * v.y - qy * v.x);
    return new V3(v.x + qw * tx + (qy * tz - qz * ty), v.y + qw * ty + (qz * tx - qx * tz), v.z + qw * tz + (qx * ty - qy * tx));
  }
  rotInv(v) { // world vector into body
    const { x: qx, y: qy, z: qz, w: qw } = this;
    const tx = 2 * (-qy * v.z + qz * v.y), ty = 2 * (-qz * v.x + qx * v.z), tz = 2 * (-qx * v.y + qy * v.x);
    return new V3(v.x + qw * tx + (-qy * tz + qz * ty), v.y + qw * ty + (-qz * tx + qx * tz), v.z + qw * tz + (-qx * ty + qy * tx));
  }
  integrate(w, dt) { // w = body angular velocity (rad/s)
    const m = Math.hypot(w.x, w.y, w.z), ang = m * dt;
    if (ang < 1e-12) return this;
    const s = Math.sin(ang / 2) / m;
    const r = this.mul(new Q(w.x * s, w.y * s, w.z * s, Math.cos(ang / 2)));
    this.x = r.x; this.y = r.y; this.z = r.z; this.w = r.w;
    return this.normalize();
  }
  static fromEuler(hdgDeg, pitchDeg, rollDeg) {
    const qy = Q.axis(0, 1, 0, -hdgDeg * DEG), qp = Q.axis(1, 0, 0, pitchDeg * DEG), qr = Q.axis(0, 0, 1, -rollDeg * DEG);
    return qy.mul(qp).mul(qr);
  }
  euler() { // degrees: heading (0-360, cw from north), pitch (+nose up), roll (+right wing down)
    const f = this.rot(new V3(0, 0, -1)), r = this.rot(new V3(1, 0, 0)), u = this.rot(new V3(0, 1, 0));
    return {
      hdg: wrap360(Math.atan2(f.x, -f.z) * RAD),
      pitch: Math.asin(clamp(f.y, -1, 1)) * RAD,
      roll: Math.atan2(-r.y, u.y) * RAD,
    };
  }
}

// ---- deterministic noise ----
export function hash2(ix, iy) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function noise2(x, y) { // value noise in [-1,1]
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
export function fbm2(x, y, oct = 5) {
  let s = 0, a = 1, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise2(x * f + i * 17.3, y * f - i * 9.1); n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}
export function mulberry32(seed) {
  let a = seed | 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function strSeed(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h | 0; }
export const interp = (xs, ys, x) => {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) { const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]); return ys[i - 1] + (ys[i] - ys[i - 1]) * t; }
  return ys[ys.length - 1];
};
