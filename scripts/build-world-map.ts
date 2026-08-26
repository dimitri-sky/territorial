import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";
import { MAP_H, MAP_W } from "../shared/src/constants.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(ROOT, "assets");
const PUBLIC_DIR = join(ROOT, "client", "public", "assets");

const GEO_URLS = [
  "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_land.geojson",
  "https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_110m_land.geojson",
];

const DEM_Z = 3;
const DEM_N = 1 << DEM_Z;
const DEM_TILE = 256;
const DEM_GRID = DEM_N * DEM_TILE;
const HEIGHT_MAX_M = 9000;
const MERCATOR_MAX_LAT = 85.05112878;
const DEM_URLS = [
  (z: number, x: number, y: number) =>
    `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  (z: number, x: number, y: number) =>
    `https://elevation-tiles-prod.s3.amazonaws.com/terrarium/${z}/${x}/${y}.png`,
];

type Ring = Array<[number, number]>;

interface GeoJSON {
  type: string;
  features?: Array<{ geometry: Geometry | null }>;
  geometry?: Geometry;
}

interface Geometry {
  type: string;
  coordinates: unknown;
}

const FALLBACK_CONTINENTS: Ring[] = [
  // North America
  [[-168, 71], [-141, 70], [-130, 55], [-125, 49], [-95, 49], [-84, 46], [-83, 43], [-74, 45], [-67, 45], [-60, 47], [-56, 51], [-45, 60], [-60, 67], [-80, 73], [-90, 74], [-120, 74], [-140, 70], [-168, 71]],
  [[-117, 32], [-110, 31], [-97, 26], [-90, 29], [-84, 30], [-81, 25], [-80, 25], [-81, 31], [-84, 34], [-90, 35], [-94, 29], [-97, 28], [-106, 31], [-117, 32]],
  [[-92, 18], [-88, 16], [-84, 10], [-83, 8], [-77, 8], [-77, 15], [-87, 21], [-92, 18]],
  // South America
  [[-81, 12], [-70, 12], [-60, 5], [-50, 2], [-35, -5], [-35, -10], [-40, -22], [-48, -28], [-53, -35], [-68, -55], [-75, -50], [-74, -40], [-73, -18], [-81, -5], [-81, 12]],
  // Greenland
  [[-73, 78], [-60, 82], [-20, 81], [-22, 70], [-44, 60], [-58, 64], [-73, 76], [-73, 78]],
  // Europe
  [[-10, 36], [-9, 44], [-2, 43], [-5, 48], [-5, 59], [5, 61], [12, 66], [16, 69], [31, 70], [30, 60], [28, 45], [29, 41], [19, 40], [12, 36], [3, 36], [-6, 36], [-10, 36]],
  [[-10, 54], [-10, 58], [-7, 58], [-6, 55], [-10, 54]],
  // Africa
  [[-17, 21], [-14, 16], [-16, 12], [-5, 5], [8, 4], [9, 1], [14, -5], [12, -6], [14, -11], [40, -15], [38, -20], [32, -29], [29, -32], [20, -35], [18, -33], [12, -17], [14, 1], [10, 4], [-5, 5], [-16, 12], [-14, 16], [-17, 21]],
  [[-17, 21], [-5, 36], [10, 37], [25, 32], [32, 31], [32, 10], [43, 12], [51, 12], [43, -1], [40, -15], [14, -11], [12, -6], [9, 1], [8, 4], [-5, 5], [-16, 12], [-14, 16], [-17, 21]],
  // Asia
  [[26, 40], [28, 45], [40, 47], [48, 50], [60, 54], [66, 55], [80, 51], [95, 56], [110, 53], [135, 55], [160, 62], [180, 65], [180, 60], [140, 50], [145, 44], [142, 46], [130, 43], [128, 35], [120, 25], [109, 20], [100, 12], [104, 3], [98, 8], [94, 16], [88, 22], [80, 22], [77, 28], [67, 24], [62, 25], [57, 27], [48, 27], [44, 12], [50, 12], [43, 12], [32, 31], [26, 36], [26, 40]],
  [[95, 5], [104, 3], [119, 5], [105, -8], [95, 5]],
  [[130, -10], [134, -8], [150, -10], [142, -11], [130, -10]],
  [[129, 33], [131, 31], [141, 35], [145, 43], [141, 45], [140, 41], [136, 35], [129, 33]],
  // Australia
  [[113, -22], [114, -32], [115, -34], [129, -32], [137, -35], [150, -38], [153, -28], [145, -15], [132, -12], [121, -18], [113, -22]],
  [[166, -47], [172, -34], [178, -37], [175, -47], [166, -47]],
  // Antarctica
  [[-180, -63], [-120, -65], [-60, -63], [0, -66], [60, -67], [120, -66], [180, -70], [180, -90], [-180, -90], [-180, -63]],
  // Madagascar
  [[43, -12], [50, -12], [47, -25], [43, -25], [43, -12]],
];

async function fetchGeoJSON(): Promise<GeoJSON | null> {
  for (const url of GEO_URLS) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(25_000) });
      if (!res.ok) continue;
      const json = (await res.json()) as GeoJSON;
      if (json) return json;
    } catch {
      /* try next */
    }
  }
  return null;
}

function project(lon: number, lat: number): [number, number] {
  const x = ((lon + 180) / 360) * MAP_W;
  const y = ((90 - lat) / 180) * MAP_H;
  return [x, y];
}

function collectRings(geom: Geometry, out: Ring[]): void {
  if (geom.type === "Polygon") {
    for (const ring of geom.coordinates as number[][][]) {
      out.push(ring.map(([lon, lat]) => project(lon, lat)));
    }
  } else if (geom.type === "MultiPolygon") {
    for (const poly of geom.coordinates as number[][][][]) {
      for (const ring of poly) {
        out.push(ring.map(([lon, lat]) => project(lon, lat)));
      }
    }
  }
}

function fillEvenOdd(land: Uint8Array, rings: Ring[]): void {
  const xs: number[] = [];
  for (let y = 0; y < MAP_H; y++) {
    const scan = y + 0.5;
    xs.length = 0;
    for (const ring of rings) {
      const n = ring.length;
      if (n < 3) continue;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const yi = ring[i][1];
        const yj = ring[j][1];
        if ((yi > scan) === (yj > scan)) continue;
        const xi = ring[i][0];
        const xj = ring[j][0];
        const t = (scan - yj) / (yi - yj);
        xs.push(xj + t * (xi - xj));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      let x0 = Math.floor(xs[k]);
      let x1 = Math.floor(xs[k + 1]);
      if (x1 < 0 || x0 >= MAP_W) continue;
      x0 = Math.max(0, x0);
      x1 = Math.min(MAP_W - 1, x1);
      const row = y * MAP_W;
      for (let x = x0; x <= x1; x++) land[row + x] = 1;
    }
  }
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crcBuf = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcBuf));
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const src = y * width * 4;
    const dst = y * (1 + width * 4);
    raw[dst] = 0;
    raw.set(rgba.subarray(src, src + width * 4), dst + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilterRow(filter: number, row: Uint8Array, out: Uint8Array, prev: Uint8Array, bpp: number): void {
  const n = row.length;
  if (filter === 0) {
    out.set(row);
    return;
  }
  for (let i = 0; i < n; i++) {
    const left = i >= bpp ? out[i - bpp] : 0;
    const up = prev[i];
    const upLeft = i >= bpp ? prev[i - bpp] : 0;
    let v = row[i];
    if (filter === 1) v += left;
    else if (filter === 2) v += up;
    else if (filter === 3) v += (left + up) >> 1;
    else if (filter === 4) v += paeth(left, up, upLeft);
    else throw new Error(`unsupported png filter ${filter}`);
    out[i] = v & 255;
  }
}

function decodePng(buf: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) throw new Error("not a png");
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let off = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idats: Uint8Array[] = [];
  while (off + 12 <= buf.length) {
    const len = view.getUint32(off);
    const type = String.fromCharCode(buf[off + 4], buf[off + 5], buf[off + 6], buf[off + 7]);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = view.getUint32(off + 8);
      height = view.getUint32(off + 12);
      bitDepth = buf[off + 16];
      colorType = buf[off + 17];
      const interlace = buf[off + 20];
      if (interlace !== 0) throw new Error("interlaced png");
    } else if (type === "IDAT") {
      idats.push(data);
    } else if (type === "IEND") {
      break;
    }
    off += 12 + len;
  }
  if (!width || !height) throw new Error("png missing IHDR");
  if (bitDepth !== 8) throw new Error(`png bit depth ${bitDepth}`);
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!channels) throw new Error(`png color type ${colorType}`);
  const compressed = Buffer.concat(idats.map((d) => Buffer.from(d)));
  const raw = inflateSync(compressed);
  const stride = width * channels;
  const recon = new Uint8Array(height * stride);
  let src = 0;
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    const row = raw.subarray(src, src + stride);
    src += stride;
    const out = recon.subarray(y * stride, (y + 1) * stride);
    unfilterRow(filter, row, out, prev, channels);
    prev = out;
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (colorType === 2) {
      const s = i * 3;
      rgba[o] = recon[s];
      rgba[o + 1] = recon[s + 1];
      rgba[o + 2] = recon[s + 2];
      rgba[o + 3] = 255;
    } else if (colorType === 6) {
      rgba.set(recon.subarray(i * 4, i * 4 + 4), o);
    } else if (colorType === 0) {
      const g = recon[i];
      rgba[o] = g;
      rgba[o + 1] = g;
      rgba[o + 2] = g;
      rgba[o + 3] = 255;
    } else {
      const s = i * 2;
      rgba[o] = recon[s];
      rgba[o + 1] = recon[s];
      rgba[o + 2] = recon[s];
      rgba[o + 3] = recon[s + 1];
    }
  }
  return { width, height, rgba };
}

async function fetchTile(z: number, x: number, y: number): Promise<Uint8Array | null> {
  for (const make of DEM_URLS) {
    try {
      const res = await fetch(make(z, x, y), { signal: AbortSignal.timeout(25_000) });
      if (!res.ok) continue;
      return new Uint8Array(await res.arrayBuffer());
    } catch {
      /* try next host */
    }
  }
  return null;
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  const n = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: n }, () => worker()));
  return out;
}

function terrariumMeters(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

function latToMercY(lat: number): number {
  const clamped = Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, lat));
  const latRad = (clamped * Math.PI) / 180;
  return 0.5 - Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / (2 * Math.PI);
}

function sampleBilinear(grid: Float32Array, w: number, h: number, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const a = grid[y0 * w + x0];
  const b = grid[y0 * w + x1];
  const c = grid[y1 * w + x0];
  const d = grid[y1 * w + x1];
  return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
}

async function bakeDem(): Promise<Float32Array | null> {
  const jobs: Array<{ tx: number; ty: number }> = [];
  for (let ty = 0; ty < DEM_N; ty++) {
    for (let tx = 0; tx < DEM_N; tx++) jobs.push({ tx, ty });
  }
  console.log(`Fetching ${jobs.length} terrarium tiles at z=${DEM_Z}…`);
  const tiles = await mapPool(jobs, 8, async ({ tx, ty }) => ({ tx, ty, buf: await fetchTile(DEM_Z, tx, ty) }));
  const ok = tiles.filter((t) => t.buf).length;
  if (ok < jobs.length * 0.75) {
    console.warn(`DEM download incomplete (${ok}/${jobs.length} tiles).`);
    return null;
  }
  const grid = new Float32Array(DEM_GRID * DEM_GRID);
  for (const tile of tiles) {
    if (!tile.buf) continue;
    try {
      const png = decodePng(tile.buf);
      const tw = png.width;
      const th = png.height;
      for (let py = 0; py < th; py++) {
        for (let px = 0; px < tw; px++) {
          const o = (py * tw + px) * 4;
          const gx = tile.tx * DEM_TILE + Math.floor((px * DEM_TILE) / tw);
          const gy = tile.ty * DEM_TILE + Math.floor((py * DEM_TILE) / th);
          if (gx >= DEM_GRID || gy >= DEM_GRID) continue;
          grid[gy * DEM_GRID + gx] = terrariumMeters(png.rgba[o], png.rgba[o + 1], png.rgba[o + 2]);
        }
      }
    } catch (err) {
      console.warn(`Failed to decode tile ${tile.tx},${tile.ty}:`, err);
      return null;
    }
  }
  const elev = new Float32Array(MAP_W * MAP_H);
  for (let y = 0; y < MAP_H; y++) {
    const lat = 90 - ((y + 0.5) / MAP_H) * 180;
    const mercY = Math.max(0, Math.min(1, latToMercY(lat)));
    const gy = mercY * (DEM_GRID - 1);
    for (let x = 0; x < MAP_W; x++) {
      const lon = ((x + 0.5) / MAP_W) * 360 - 180;
      const mercX = (lon + 180) / 360;
      const gx = ((mercX % 1) + 1) % 1 * (DEM_GRID - 1);
      elev[y * MAP_W + x] = sampleBilinear(grid, DEM_GRID, DEM_GRID, gx, gy);
    }
  }
  return elev;
}

function distanceToCoast(land: Uint8Array): Float32Array {
  const dist = new Float32Array(land.length);
  const qx = new Int32Array(land.length);
  const qy = new Int32Array(land.length);
  let head = 0;
  let tail = 0;
  dist.fill(1e9);
  for (let i = 0; i < land.length; i++) {
    if (land[i]) continue;
    dist[i] = 0;
    qx[tail] = i % MAP_W;
    qy[tail] = (i / MAP_W) | 0;
    tail++;
  }
  if (!tail) {
    dist.fill(0);
    return dist;
  }
  while (head < tail) {
    const x = qx[head];
    const y = qy[head];
    head++;
    const i = y * MAP_W + x;
    const d = dist[i] + 1;
    const nbs = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];
    for (const [nx, ny] of nbs) {
      if (nx < 0 || ny < 0 || nx >= MAP_W || ny >= MAP_H) continue;
      const ni = ny * MAP_W + nx;
      if (d >= dist[ni]) continue;
      dist[ni] = d;
      qx[tail] = nx;
      qy[tail] = ny;
      tail++;
    }
  }
  return dist;
}

function proceduralHeight(land: Uint8Array): Float32Array {
  const dist = distanceToCoast(land);
  let maxD = 1;
  for (let i = 0; i < dist.length; i++) if (land[i] && dist[i] > maxD) maxD = dist[i];
  const hash = createHash("sha1").update(land).digest();
  const elev = new Float32Array(land.length);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const i = y * MAP_W + x;
      if (!land[i]) continue;
      const n = hash[i % hash.length] / 255;
      const ridge = Math.sin(x * 0.031) * Math.cos(y * 0.027) * 0.5 + 0.5;
      const t = Math.pow(dist[i] / maxD, 1.15);
      elev[i] = t * 2800 + ridge * 1400 + n * 500;
    }
  }
  return elev;
}

function blurLand(elev: Float32Array, land: Uint8Array): void {
  const next = new Float32Array(elev.length);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const i = y * MAP_W + x;
      if (!land[i]) {
        next[i] = 0;
        continue;
      }
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= MAP_W || ny >= MAP_H) continue;
          const ni = ny * MAP_W + nx;
          if (!land[ni]) continue;
          sum += elev[ni];
          n++;
        }
      }
      next[i] = n ? sum / n : elev[i];
    }
  }
  elev.set(next);
}

function quantizeHeight(elev: Float32Array, land: Uint8Array): Uint8Array {
  const out = new Uint8Array(land.length);
  for (let i = 0; i < land.length; i++) {
    if (!land[i]) continue;
    const m = Math.max(0, elev[i]);
    out[i] = Math.min(255, Math.round((m / HEIGHT_MAX_M) * 255));
  }
  return out;
}

function paintBackdrop(land: Uint8Array, height: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(MAP_W * MAP_H * 4);
  const hash = createHash("sha1").update(land).digest();
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const i = y * MAP_W + x;
      const o = i * 4;
      const n = ((hash[i % hash.length] / 255) * 10) | 0;
      if (!land[i]) {
        const deep = 18 + Math.floor((y / MAP_H) * 10);
        rgba[o] = 14 + n;
        rgba[o + 1] = deep + n;
        rgba[o + 2] = 58 + n * 2;
        rgba[o + 3] = 255;
        continue;
      }
      const x0 = x > 0 ? x - 1 : x;
      const x1 = x < MAP_W - 1 ? x + 1 : x;
      const y0 = y > 0 ? y - 1 : y;
      const y1 = y < MAP_H - 1 ? y + 1 : y;
      const coast =
        !land[y * MAP_W + x0] ||
        !land[y * MAP_W + x1] ||
        !land[y0 * MAP_W + x] ||
        !land[y1 * MAP_W + x];
      const h = height[i] / 255;
      const lat = 90 - ((y + 0.5) / MAP_H) * 180;
      const absLat = Math.abs(lat);
      if (coast) {
        rgba[o] = 148;
        rgba[o + 1] = 128;
        rgba[o + 2] = 92;
      } else if (h > 0.72 || (absLat > 66 && h > 0.22)) {
        rgba[o] = 228 + (n % 8);
        rgba[o + 1] = 232 + (n % 6);
        rgba[o + 2] = 236;
      } else if (h > 0.42) {
        rgba[o] = 142 + (n % 10);
        rgba[o + 1] = 138 + (n % 8);
        rgba[o + 2] = 124;
      } else if (absLat < 23 && h < 0.18) {
        rgba[o] = 196 + (n % 8);
        rgba[o + 1] = 178 + (n % 6);
        rgba[o + 2] = 118;
      } else {
        const green = Math.max(0, 1 - absLat / 70) * (1 - h);
        rgba[o] = Math.round(198 + (n % 8) - green * 40);
        rgba[o + 1] = Math.round(178 + (n % 6) + green * 22);
        rgba[o + 2] = Math.round(136 - green * 18);
      }
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

function dropSpecks(land: Uint8Array, minSize: number): void {
  const seen = new Uint8Array(land.length);
  const qx = new Int32Array(land.length);
  const qy = new Int32Array(land.length);
  for (let start = 0; start < land.length; start++) {
    if (!land[start] || seen[start]) continue;
    let head = 0;
    let tail = 0;
    qx[tail] = start % MAP_W;
    qy[tail] = (start / MAP_W) | 0;
    tail++;
    seen[start] = 1;
    const cells: number[] = [];
    while (head < tail) {
      const x = qx[head];
      const y = qy[head];
      head++;
      const idx = y * MAP_W + x;
      cells.push(idx);
      const nbs = [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ];
      for (const [nx, ny] of nbs) {
        if (nx < 0 || ny < 0 || nx >= MAP_W || ny >= MAP_H) continue;
        const ni = ny * MAP_W + nx;
        if (!land[ni] || seen[ni]) continue;
        seen[ni] = 1;
        qx[tail] = nx;
        qy[tail] = ny;
        tail++;
      }
    }
    if (cells.length < minSize) {
      for (const i of cells) land[i] = 0;
    }
  }
}

function writeBoth(name: string, data: Uint8Array | Buffer): void {
  writeFileSync(join(OUT_DIR, name), data);
  writeFileSync(join(PUBLIC_DIR, name), data);
}

async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  mkdirSync(PUBLIC_DIR, { recursive: true });

  const land = new Uint8Array(MAP_W * MAP_H);
  const geo = await fetchGeoJSON();
  const rings: Ring[] = [];

  if (geo) {
    const features = geo.features ?? [{ geometry: geo.geometry ?? null }];
    for (const f of features) {
      if (f.geometry) collectRings(f.geometry, rings);
    }
    console.log(`Rasterizing ${rings.length} rings from Natural Earth…`);
  } else {
    console.warn("Natural Earth download failed; using fallback continent outlines.");
    for (const ring of FALLBACK_CONTINENTS) rings.push(ring.map(([lon, lat]) => project(lon, lat)));
  }

  fillEvenOdd(land, rings);
  dropSpecks(land, 12);

  let landCount = 0;
  for (let i = 0; i < land.length; i++) if (land[i]) landCount++;

  let elev = await bakeDem();
  if (!elev) {
    console.warn("DEM unavailable; synthesizing height from distance-to-coast.");
    elev = proceduralHeight(land);
  }
  for (let i = 0; i < land.length; i++) {
    if (!land[i]) elev[i] = 0;
    else if (elev[i] < 0) elev[i] = 0;
  }
  blurLand(elev, land);
  const height = quantizeHeight(elev, land);

  const png = encodePng(MAP_W, MAP_H, paintBackdrop(land, height));
  writeBoth("world-land.bin", land);
  writeBoth("world-height.bin", height);
  writeBoth("world.png", png);

  const pngPath = join(OUT_DIR, "world.png");
  console.log(`World map ${MAP_W}x${MAP_H}, land pixels: ${landCount.toLocaleString()}`);
  console.log(`Wrote ${join(OUT_DIR, "world-land.bin")}`);
  console.log(`Wrote ${join(OUT_DIR, "world-height.bin")}`);
  if (!existsSync(pngPath)) throw new Error("png missing");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
