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

/** Terrarium DEM tiles: z=3 is 64 tiles / 2048px, comfortably above the 1754px target. */
const DEM_Z = 3;
const DEM_N = 1 << DEM_Z;
const DEM_TILE = 256;
const DEM_GRID = DEM_N * DEM_TILE;
const DEM_CONCURRENCY = 8;
/** Web Mercator cannot represent the poles; rows beyond this clamp to the nearest sample. */
const MERCATOR_MAX_LAT = 85.05112878;
/** Quantisation ceiling in metres. 9000/255 is ~35m per step, invisible at game scale. */
const HEIGHT_MAX_M = 9000;
const DEM_HOSTS = [
  "https://s3.amazonaws.com/elevation-tiles-prod/terrarium",
  "https://elevation-tiles-prod.s3.amazonaws.com/terrarium",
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
  [[-17, 21], [-14, 16], [-16, 12], [-5, 5], [8, 4], [9, 1], [14, -5], [12, -6], [14, -11], [40, -15], [38, -20], [32, -29], [29, -32], [20, -35], [18, -33], [12, -17], [14, 1], [10, 4], [-5, 5], [-17, 12], [-17, 21]],
  [[-17, 21], [-5, 36], [10, 37], [25, 32], [32, 31], [32, 10], [43, 12], [51, 12], [43, -1], [40, -15], [14, -11], [12, -6], [9, 1], [8, 4], [-5, 5], [-16, 12], [-14, 16], [-17, 21]],
  // Asia
  [[26, 40], [28, 45], [40, 47], [48, 50], [60, 54], [66, 55], [80, 51], [95, 56], [110, 53], [135, 55], [160, 62], [180, 65], [180, 60], [140, 50], [145, 44], [142, 46], [130, 43], [128, 35], [120, 25], [109, 20], [100, 12], [104, 3], [98, 8], [94, 16], [88, 22], [80, 22], [77, 28], [67, 24], [62, 25], [57, 27], [48, 27], [44, 12], [50, 12], [43, 12], [32, 31], [26, 36], [26, 40]],
  [[95, 5], [104, 3], [119, 5], [105, -8], [95, 5]],
  [[130, -10], [134, -8], [150, -10], [142, -11], [130, -10]],
  // Japan / UK-ish already in europe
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
  return pb <= pc ? b : c;
}

function unfilter(raw: Buffer, width: number, height: number, channels: number): Uint8Array {
  const stride = width * channels;
  const out = new Uint8Array(stride * height);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const row = y * stride;
    const prev = row - stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[pos + i];
      const a = i >= channels ? out[row + i - channels] : 0;
      const b = y > 0 ? out[prev + i] : 0;
      const c = i >= channels && y > 0 ? out[prev + i - channels] : 0;
      let v: number;
      switch (filter) {
        case 0:
          v = x;
          break;
        case 1:
          v = x + a;
          break;
        case 2:
          v = x + b;
          break;
        case 3:
          v = x + ((a + b) >> 1);
          break;
        case 4:
          v = x + paeth(a, b, c);
          break;
        default:
          throw new Error(`png filter ${filter}`);
      }
      out[row + i] = v & 255;
    }
    pos += stride;
  }
  return out;
}

/** Mirror of encodePng: 8-bit non-interlaced truecolour only, which is what terrarium serves. */
function decodePng(buf: Buffer): {
  width: number;
  height: number;
  channels: number;
  data: Uint8Array;
} {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a png");
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8) throw new Error(`png bit depth ${body[8]}`);
      if (body[12] !== 0) throw new Error("interlaced png");
      const colorType = body[9];
      channels = colorType === 2 ? 3 : colorType === 6 ? 4 : 0;
      if (!channels) throw new Error(`png color type ${colorType}`);
    } else if (type === "IDAT") {
      idat.push(Buffer.from(body));
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + len;
  }
  if (!width || !height || !idat.length) throw new Error("png missing data");
  const raw = inflateSync(Buffer.concat(idat));
  return { width, height, channels, data: unfilter(raw, width, height, channels) };
}

async function fetchTile(tx: number, ty: number): Promise<Buffer | null> {
  for (const host of DEM_HOSTS) {
    try {
      const res = await fetch(`${host}/${DEM_Z}/${tx}/${ty}.png`, {
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) continue;
      return Buffer.from(await res.arrayBuffer());
    } catch {
      /* try next */
    }
  }
  return null;
}

/** Downloads the z=3 terrarium pyramid into one Web Mercator grid of metres. */
async function bakeDem(): Promise<Float32Array | null> {
  const grid = new Float32Array(DEM_GRID * DEM_GRID);
  const jobs: Array<[number, number]> = [];
  for (let ty = 0; ty < DEM_N; ty++) {
    for (let tx = 0; tx < DEM_N; tx++) jobs.push([tx, ty]);
  }
  let cursor = 0;
  let failed = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const job = jobs[cursor++];
      if (!job) return;
      const [tx, ty] = job;
      const buf = await fetchTile(tx, ty);
      if (!buf) {
        failed++;
        continue;
      }
      let png: ReturnType<typeof decodePng>;
      try {
        png = decodePng(buf);
      } catch {
        failed++;
        continue;
      }
      if (png.channels < 3) {
        failed++;
        continue;
      }
      for (let y = 0; y < png.height; y++) {
        const gy = ty * DEM_TILE + y;
        if (gy >= DEM_GRID) break;
        for (let x = 0; x < png.width; x++) {
          const gx = tx * DEM_TILE + x;
          if (gx >= DEM_GRID) break;
          const s = (y * png.width + x) * png.channels;
          grid[gy * DEM_GRID + gx] =
            png.data[s] * 256 + png.data[s + 1] + png.data[s + 2] / 256 - 32768;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: DEM_CONCURRENCY }, () => worker()));
  if (failed) console.warn(`DEM: ${failed}/${jobs.length} tiles unavailable.`);
  return failed > jobs.length / 8 ? null : grid;
}

function latToMercY(lat: number): number {
  const clamped = Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, lat));
  const rad = (clamped * Math.PI) / 180;
  return 0.5 - Math.log(Math.tan(Math.PI / 4 + rad / 2)) / (2 * Math.PI);
}

function sampleDem(grid: Float32Array, u: number, v: number): number {
  const fx = u * (DEM_GRID - 1);
  const fy = v * (DEM_GRID - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(DEM_GRID - 1, x0 + 1);
  const y1 = Math.min(DEM_GRID - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const a = grid[y0 * DEM_GRID + x0];
  const b = grid[y0 * DEM_GRID + x1];
  const c = grid[y1 * DEM_GRID + x0];
  const d = grid[y1 * DEM_GRID + x1];
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

/** Inverse of project(): equirectangular rows map back through the Mercator y curve. */
function reprojectDem(grid: Float32Array): Float32Array {
  const out = new Float32Array(MAP_W * MAP_H);
  for (let y = 0; y < MAP_H; y++) {
    const lat = 90 - ((y + 0.5) / MAP_H) * 180;
    const v = latToMercY(lat);
    const row = y * MAP_W;
    for (let x = 0; x < MAP_W; x++) {
      out[row + x] = sampleDem(grid, (x + 0.5) / MAP_W, v);
    }
  }
  return out;
}

function chamferDistance(land: Uint8Array, fromLand: boolean): Float32Array {
  const diag = Math.SQRT2;
  const d = new Float32Array(land.length);
  for (let i = 0; i < land.length; i++) d[i] = !!land[i] === fromLand ? 0 : 1e9;
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const i = y * MAP_W + x;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 1);
      if (y > 0) v = Math.min(v, d[i - MAP_W] + 1);
      if (y > 0 && x > 0) v = Math.min(v, d[i - MAP_W - 1] + diag);
      if (y > 0 && x < MAP_W - 1) v = Math.min(v, d[i - MAP_W + 1] + diag);
      d[i] = v;
    }
  }
  for (let y = MAP_H - 1; y >= 0; y--) {
    for (let x = MAP_W - 1; x >= 0; x--) {
      const i = y * MAP_W + x;
      let v = d[i];
      if (x < MAP_W - 1) v = Math.min(v, d[i + 1] + 1);
      if (y < MAP_H - 1) v = Math.min(v, d[i + MAP_W] + 1);
      if (y < MAP_H - 1 && x < MAP_W - 1) v = Math.min(v, d[i + MAP_W + 1] + diag);
      if (y < MAP_H - 1 && x > 0) v = Math.min(v, d[i + MAP_W - 1] + diag);
      d[i] = v;
    }
  }
  return d;
}

/** Same spirit as FALLBACK_CONTINENTS: keep the build green when the network is not there. */
function proceduralHeight(land: Uint8Array): Float32Array {
  const dist = chamferDistance(land, false);
  let maxD = 1;
  for (let i = 0; i < dist.length; i++) if (land[i] && dist[i] > maxD) maxD = dist[i];
  const out = new Float32Array(land.length);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const i = y * MAP_W + x;
      if (!land[i]) continue;
      const n = ((x * 73 + y * 149) & 255) / 255;
      const ridge = Math.sin(x * 0.031) * Math.cos(y * 0.027) * 0.5 + 0.5;
      const t = Math.pow(Math.min(1, dist[i] / maxD), 1.15);
      out[i] = t * 2800 + ridge * 1400 + n * 400;
    }
  }
  return out;
}

/**
 * Terrain vertices sit every 2 tiles, so anything sharper than a ~4-tile feature
 * aliases into needles once the relief is exaggerated. Four separable 1-2-1 passes
 * put the height field comfortably under that limit. Water reads as zero rather than
 * being skipped, which also gives coasts a few tiles of natural run-out into the sea.
 */
const HEIGHT_BLUR_PASSES = 4;

/** Water to zero, negatives clamped, then blurred below the terrain grid's Nyquist. */
function maskAndSmooth(metres: Float32Array, land: Uint8Array): Float32Array {
  let src = new Float32Array(metres.length);
  for (let i = 0; i < metres.length; i++) src[i] = land[i] ? Math.max(0, metres[i]) : 0;
  let tmp = new Float32Array(src.length);
  let out = new Float32Array(src.length);
  for (let pass = 0; pass < HEIGHT_BLUR_PASSES; pass++) {
    for (let y = 0; y < MAP_H; y++) {
      const row = y * MAP_W;
      for (let x = 0; x < MAP_W; x++) {
        const i = row + x;
        const l = x > 0 ? src[i - 1] : src[i];
        const r = x < MAP_W - 1 ? src[i + 1] : src[i];
        tmp[i] = (l + src[i] * 2 + r) * 0.25;
      }
    }
    for (let y = 0; y < MAP_H; y++) {
      const row = y * MAP_W;
      for (let x = 0; x < MAP_W; x++) {
        const i = row + x;
        const u = y > 0 ? tmp[i - MAP_W] : tmp[i];
        const d = y < MAP_H - 1 ? tmp[i + MAP_W] : tmp[i];
        out[i] = (u + tmp[i] * 2 + d) * 0.25;
      }
    }
    const spent = src;
    src = out;
    out = spent;
  }
  for (let i = 0; i < src.length; i++) if (!land[i]) src[i] = 0;
  return src;
}

function quantizeHeight(metres: Float32Array): Uint8Array {
  const out = new Uint8Array(metres.length);
  for (let i = 0; i < metres.length; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round((metres[i] / HEIGHT_MAX_M) * 255)));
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
      const absLat = Math.abs(90 - ((y + 0.5) / MAP_H) * 180);
      if (coast) {
        rgba[o] = 148;
        rgba[o + 1] = 128;
        rgba[o + 2] = 92;
      } else if (h > 0.7 || (absLat > 66 && h > 0.2)) {
        rgba[o] = 226 + (n % 8);
        rgba[o + 1] = 230 + (n % 6);
        rgba[o + 2] = 234;
      } else if (h > 0.4) {
        rgba[o] = 146 + (n % 10);
        rgba[o + 1] = 140 + (n % 8);
        rgba[o + 2] = 126;
      } else if (absLat < 24 && h < 0.16) {
        rgba[o] = 198 + (n % 8);
        rgba[o + 1] = 176 + (n % 6);
        rgba[o + 2] = 114;
      } else {
        const verdant = Math.max(0, 1 - absLat / 70) * (1 - h);
        rgba[o] = Math.round(198 + (n % 8) - verdant * 42);
        rgba[o + 1] = Math.round(178 + (n % 6) + verdant * 20);
        rgba[o + 2] = Math.round(136 - verdant * 20);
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

  console.log(`Baking elevation from ${DEM_N * DEM_N} terrarium tiles at z=${DEM_Z}…`);
  const dem = await bakeDem();
  let metres: Float32Array;
  if (dem) {
    metres = reprojectDem(dem);
  } else {
    console.warn("DEM download failed; synthesizing height from distance-to-coast.");
    metres = proceduralHeight(land);
  }
  const height = quantizeHeight(maskAndSmooth(metres, land));

  let peak = 0;
  for (let i = 0; i < height.length; i++) if (height[i] > peak) peak = height[i];

  const png = encodePng(MAP_W, MAP_H, paintBackdrop(land, height));
  const writeBoth = (name: string, data: Buffer | Uint8Array): void => {
    writeFileSync(join(OUT_DIR, name), data);
    writeFileSync(join(PUBLIC_DIR, name), data);
  };
  writeBoth("world-land.bin", land);
  writeBoth("world.png", png);
  writeBoth("world-height.bin", height);

  console.log(`World map ${MAP_W}x${MAP_H}, land pixels: ${landCount.toLocaleString()}`);
  console.log(`Peak elevation: ${Math.round((peak / 255) * HEIGHT_MAX_M)} m`);
  console.log(`Wrote ${join(OUT_DIR, "world-land.bin")}`);
  if (!existsSync(join(OUT_DIR, "world.png"))) throw new Error("png missing");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
