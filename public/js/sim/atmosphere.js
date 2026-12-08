// International Standard Atmosphere with weather offsets (temperature deviation, QNH).
import { G } from './math.js';
const R = 287.053, GAMMA = 1.4;
export function isa(h) {
  h = Math.max(h, -1000);
  let T, p;
  if (h < 11000) { T = 288.15 - 0.0065 * h; p = 101325 * Math.pow(T / 288.15, 5.25588); }
  else if (h < 20000) { T = 216.65; p = 22632.06 * Math.exp(-G * (h - 11000) / (R * 216.65)); }
  else { T = 216.65 + 0.001 * (h - 20000); p = 5474.89 * Math.pow(T / 216.65, -34.1632); }
  return { T, p };
}
export function airAt(h, wx) {
  const s = isa(h), dT = wx ? wx.dT : 0, qnh = wx ? wx.qnh : 1013.25;
  const T = s.T + dT, p = s.p * (qnh / 1013.25), rho = p / (R * T);
  return { T, p, rho, a: Math.sqrt(GAMMA * R * T), sigma: rho / 1.225 };
}
// altitude the altimeter shows for static pressure p (Pa) with Kollsman setting (hPa)
export const altimeter = (p, setting) => 44330.77 * (1 - Math.pow(p / (setting * 100), 0.190263));
