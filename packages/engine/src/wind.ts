import { pressureMb, standardTempK } from './atmosphere.ts';
import type { LatLon, Sec } from './types.ts';

/** Wind blowing towards east (u) and north (v), in kt. */
export interface Weather {
  u: number;
  v: number;
  tempK: number;
}

/** Wind and temperature at a place, height and time, or null where there is no data. */
export type WeatherAt = (position: LatLon, altFt: number, t: Sec) => Weather | null;

export interface WindGrid {
  source: string;
  run: Sec;
  times: Sec[];
  /** Pressure levels in mb, highest pressure first. */
  levels: number[];
  lat0: number;
  lon0: number;
  step: number;
  nLat: number;
  nLon: number;
  /** Order: time, field (u, v, t), level, latitude, longitude. m/s and degrees C. */
  data: Int8Array;
}

const MISSING = -128;
const MS_TO_KT = 3600 / 1852;

/** Read a file made by tools/winds/build.py. Throws if it is damaged. */
export function decodeWinds(file: ArrayBuffer): WindGrid {
  const size = file.byteLength > 4 ? new DataView(file).getUint32(0, true) : Infinity;
  if (size > file.byteLength - 4) throw new Error('The wind file is damaged');
  const header = JSON.parse(
    Array.from(new Uint8Array(file, 4, size), (c) => String.fromCharCode(c)).join(''),
  ) as Omit<WindGrid, 'data'>;
  const data = new Int8Array(file, 4 + size);
  const expected = header.times.length * 3 * header.levels.length * header.nLat * header.nLon;
  if (data.length !== expected) throw new Error('The wind file is damaged');
  return { ...header, data };
}

/** Index below x in a sorted list, and how far x is towards the next one. Held at the ends. */
function bracket(list: number[], x: number, by: (n: number) => number = (n) => n): [number, number] {
  const rising = by(list[list.length - 1] ?? 0) >= by(list[0] ?? 0);
  let i = 0;
  while (i < list.length - 2 && (rising ? by(list[i + 1] ?? 0) <= x : by(list[i + 1] ?? 0) >= x)) i++;
  const a = by(list[i] ?? 0);
  const b = by(list[i + 1] ?? list[i] ?? 0);
  return [i, a === b ? 0 : Math.min(1, Math.max(0, (x - a) / (b - a)))];
}

/**
 * Linear in position and time, and in the logarithm of pressure. Height is turned into
 * pressure with the standard atmosphere, because the feed gives altitude only.
 * Outside the grid the answer is null. Outside its times, the nearest time is used.
 */
export function windField(g: WindGrid): WeatherAt {
  const at = (it: number, field: number, il: number, iy: number, ix: number): number =>
    g.data[(((it * 3 + field) * g.levels.length + il) * g.nLat + iy) * g.nLon + ix] ?? MISSING;
  return (position, altFt, t) => {
    const y = (position.lat - g.lat0) / g.step;
    const x = (position.lon - g.lon0) / g.step;
    if (!(y >= 0 && x >= 0 && y <= g.nLat - 1 && x <= g.nLon - 1)) return null;
    const iy = Math.min(Math.floor(y), g.nLat - 2);
    const ix = Math.min(Math.floor(x), g.nLon - 2);
    const [il, fl] = bracket(g.levels, Math.log(pressureMb(altFt)), Math.log);
    const [it, ft] = bracket(g.times, t);
    const sum = [0, 0, 0];
    for (const [dt, wt] of [[0, 1 - ft], [1, ft]] as const) {
      for (const [dl, wl] of [[0, 1 - fl], [1, fl]] as const) {
        for (const [dy, wy] of [[0, 1 - (y - iy)], [1, y - iy]] as const) {
          for (const [dx, wx] of [[0, 1 - (x - ix)], [1, x - ix]] as const) {
            const w = wt * wl * wy * wx;
            if (w === 0) continue;
            for (let field = 0; field < 3; field++) {
              const value = at(it + dt, field, il + dl, iy + dy, ix + dx);
              if (value === MISSING) return null;
              sum[field] = (sum[field] ?? 0) + w * value;
            }
          }
        }
      }
    }
    return { u: (sum[0] ?? 0) * MS_TO_KT, v: (sum[1] ?? 0) * MS_TO_KT, tempK: (sum[2] ?? 0) + 273.15 };
  };
}

/** Fallback when winds are missing: still air at standard temperature. The app must say so. */
export const stillAir = (altFt: number): Weather => ({ u: 0, v: 0, tempK: standardTempK(altFt) });

const RAD = Math.PI / 180;

/** Groundspeed along a track, holding that track in the wind. */
export function groundspeed(tasKt: number, trackDeg: number, w: Weather): number {
  const [sin, cos] = [Math.sin(trackDeg * RAD), Math.cos(trackDeg * RAD)];
  const tail = w.u * sin + w.v * cos;
  const cross = w.u * cos - w.v * sin;
  return Math.sqrt(Math.max(0, tasKt * tasKt - cross * cross)) + tail;
}

/** True airspeed that gives this groundspeed on this track. */
export function airspeed(groundspeedKt: number, trackDeg: number, w: Weather): number {
  return Math.hypot(
    groundspeedKt * Math.sin(trackDeg * RAD) - w.u,
    groundspeedKt * Math.cos(trackDeg * RAD) - w.v,
  );
}
