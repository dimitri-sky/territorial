import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { MAP_H, MAP_W } from "../shared/src/constants.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(ROOT, "assets");
const PUBLIC_DIR = join(ROOT, "client", "public", "assets");

const GEO_URLS = [
  "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_land.geojson",
  "https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_110m_land.geojson",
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

function paintBackdrop(land: Uint8Array): Uint8Array {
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
      if (coast) {
        rgba[o] = 148;
        rgba[o + 1] = 128;
        rgba[o + 2] = 92;
      } else {
        rgba[o] = 198 + (n % 8);
        rgba[o + 1] = 178 + (n % 6);
        rgba[o + 2] = 136;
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

  const png = encodePng(MAP_W, MAP_H, paintBackdrop(land));
  const binPath = join(OUT_DIR, "world-land.bin");
  const pngPath = join(OUT_DIR, "world.png");
  writeFileSync(binPath, land);
  writeFileSync(pngPath, png);
  writeFileSync(join(PUBLIC_DIR, "world-land.bin"), land);
  writeFileSync(join(PUBLIC_DIR, "world.png"), png);

  console.log(`World map ${MAP_W}x${MAP_H}, land pixels: ${landCount.toLocaleString()}`);
  console.log(`Wrote ${binPath}`);
  if (!existsSync(pngPath)) throw new Error("png missing");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
