// Navigation helpers: runway ends, ILS deviation, routes/waypoints, coordinate conversion.
import { DEG, RAD, NM, wrap360, clamp } from './math.js';

export const bearing = (x1, z1, x2, z2) => wrap360(Math.atan2(x2 - x1, -(z2 - z1)) * RAD);
export const dist2 = (x1, z1, x2, z2) => Math.hypot(x2 - x1, z2 - z1);

export function toLatLon(ap, x, z) {
  return { lat: ap.lat - z / 111320, lon: ap.lon + x / (111320 * Math.cos(ap.lat * DEG)) };
}
export const fmtLat = v => `${Math.abs(v).toFixed(4)}°${v >= 0 ? 'N' : 'S'}`;
export const fmtLon = v => `${Math.abs(v).toFixed(4)}°${v >= 0 ? 'E' : 'W'}`;

// Two ends per runway. Each end: threshold position, direction, ILS data.
export function runwayEnds(layoutRunways) {
  const out = [];
  for (const r of layoutRunways) {
    const L = r.len;
    out.push({
      id: r.a, hdg: r.hdg, dx: r.dx, dz: r.dz, len: L, wid: r.wid, rw: r,
      thr: { x: r.cx - r.dx * L / 2, z: r.cz - r.dz * L / 2 }, elev: r.elev - r.slope * L / 2,
      ils: r.ils && r.ils.a ? r.ils.a : null,
    });
    out.push({
      id: r.b, hdg: wrap360(r.hdg + 180), dx: -r.dx, dz: -r.dz, len: L, wid: r.wid, rw: r,
      thr: { x: r.cx + r.dx * L / 2, z: r.cz + r.dz * L / 2 }, elev: r.elev + r.slope * L / 2,
      ils: r.ils && r.ils.b ? r.ils.b : null,
    });
  }
  return out;
}

// ILS deviation for an aircraft position against a runway end.
// loc: degrees (+ = aircraft right of centreline). gs: degrees (+ = above glidepath).
export function ilsDeviation(end, pos) {
  const rx = pos.x - end.thr.x, rz = pos.z - end.thr.z;
  const along = rx * end.dx + rz * end.dz, cross = -rx * end.dz + rz * end.dx;
  const D = end.len + 305 - along, gsDist = 300 - along;
  const loc = Math.atan2(cross, Math.max(D, 1)) * RAD;
  const gsAng = Math.atan2(pos.y - end.elev, Math.max(gsDist, 1)) * RAD;
  const gsNom = (end.ils && end.ils.gs) || 3;
  const valid = !!end.ils && D > 0 && D < 35 * NM && Math.abs(loc) < 35 && along < 300;
  return { loc, gs: gsAng - gsNom, gsNom, cross, along, dist: -along, valid, gsValid: valid && gsDist > 0 && gsAng < 8 };
}

// Auto-generated approach fixes on the extended centreline of a runway end.
export function approachFixes(end) {
  return [[15, 'IAF'], [8, 'FAF']].map(([nm, tag]) => ({
    id: `${end.id}-${tag}`, x: end.thr.x - end.dx * nm * NM, z: end.thr.z - end.dz * nm * NM,
  }));
}

export class Route {
  constructor() { this.wps = []; this.idx = 0; }
  clear() { this.wps.length = 0; this.idx = 0; }
  add(wp) { this.wps.push({ id: wp.id || `WP${this.wps.length + 1}`, x: wp.x, z: wp.z }); }
  get active() { return this.wps[this.idx] || null; }
  get prev() { return this.idx > 0 ? this.wps[this.idx - 1] : null; }
  advance() { if (this.idx < this.wps.length) this.idx++; return this.active; }
  directTo(i) { this.idx = clamp(i, 0, Math.max(0, this.wps.length - 1)); }
}
