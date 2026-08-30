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

const DEM_ZOOM = 3;
const DEM_SIDE = 1 << DEM_ZOOM;
const DEM_TILE_SIZE = 256;
const DEM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";
const MAX_HEIGHT_METERS = 9000;

type Ring = Array<[number, number]>;

type DecodedPng = {
  width: number;
  height: number;
  channels: 3 | 4;
  pixels: Uint8Array;
};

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

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function decodePng(data: Buffer): DecodedPng {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!data.subarray(0, 8).equals(signature)) throw new Error("DEM tile is not a PNG");

  let width = 0;
  let height = 0;
  let channels: 3 | 4 = 4;
  const idat: Buffer[] = [];
  for (let offset = 8; offset + 12 <= data.length;) {
    const length = data.readUInt32BE(offset);
    const type = data.toString("ascii", offset + 4, offset + 8);
    const body = data.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const bitDepth = body[8];
      const colorType = body[9];
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || body[12] !== 0) {
        throw new Error(`Unsupported DEM PNG format: depth=${bitDepth}, color=${colorType}, interlace=${body[12]}`);
      }
      channels = colorType === 2 ? 3 : 4;
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
    offset += length + 12;
  }
  if (!width || !height || !idat.length) throw new Error("Incomplete DEM PNG");

  const packed = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (packed.length !== height * (stride + 1)) throw new Error("Unexpected DEM PNG payload size");
  const pixels = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    const filter = packed[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const raw = packed[src + x];
      const left = x >= channels ? pixels[dst + x - channels] : 0;
      const up = y > 0 ? pixels[dst + x - stride] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[dst + x - stride - channels] : 0;
      let value = raw;
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += Math.floor((left + up) / 2);
      else if (filter === 4) value += paethPredictor(left, up, upLeft);
      else if (filter !== 0) throw new Error(`Unsupported DEM PNG filter ${filter}`);
      pixels[dst + x] = value & 0xff;
    }
  }
  return { width, height, channels, pixels };
}

async function fetchDemTiles(): Promise<DecodedPng[] | null> {
  try {
    const jobs: Array<Promise<DecodedPng>> = [];
    for (let ty = 0; ty < DEM_SIDE; ty++) {
      for (let tx = 0; tx < DEM_SIDE; tx++) {
        jobs.push((async () => {
          const url = `${DEM_URL}/${DEM_ZOOM}/${tx}/${ty}.png`;
          const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
          if (!res.ok) throw new Error(`${res.status} ${url}`);
          return decodePng(Buffer.from(await res.arrayBuffer()));
        })());
      }
    }
    const tiles = await Promise.all(jobs);
    if (tiles.some((tile) => tile.width !== DEM_TILE_SIZE || tile.height !== DEM_TILE_SIZE)) {
      throw new Error("Unexpected DEM tile dimensions");
    }
    return tiles;
  } catch (err) {
    console.warn(`DEM download failed; using procedural relief. ${String(err)}`);
    return null;
  }
}

function sampleTerrarium(tiles: DecodedPng[], worldX: number, worldY: number): number {
  const lat = 90 - ((worldY + 0.5) / MAP_H) * 180;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const latRad = clampedLat * Math.PI / 180;
  const mercatorY = 0.5 - Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / (2 * Math.PI);
  const globalX = Math.min(DEM_SIDE * DEM_TILE_SIZE - 1, ((worldX + 0.5) / MAP_W) * DEM_SIDE * DEM_TILE_SIZE);
  const globalY = Math.min(DEM_SIDE * DEM_TILE_SIZE - 1, Math.max(0, mercatorY * DEM_SIDE * DEM_TILE_SIZE));
  const tileX = Math.min(DEM_SIDE - 1, Math.floor(globalX / DEM_TILE_SIZE));
  const tileY = Math.min(DEM_SIDE - 1, Math.floor(globalY / DEM_TILE_SIZE));
  const pixelX = Math.min(DEM_TILE_SIZE - 1, Math.floor(globalX - tileX * DEM_TILE_SIZE));
  const pixelY = Math.min(DEM_TILE_SIZE - 1, Math.floor(globalY - tileY * DEM_TILE_SIZE));
  const tile = tiles[tileY * DEM_SIDE + tileX];
  const offset = (pixelY * tile.width + pixelX) * tile.channels;
  return tile.pixels[offset] * 256 + tile.pixels[offset + 1] + tile.pixels[offset + 2] / 256 - 32768;
}

function distanceInsideLand(land: Uint8Array): Uint16Array {
  const far = 0xffff;
  const distance = new Uint16Array(land.length);
  distance.fill(far);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const i = y * MAP_W + x;
      if (!land[i]) {
        distance[i] = 0;
        continue;
      }
      if (x > 0) distance[i] = Math.min(distance[i], distance[i - 1] + 1);
      if (y > 0) distance[i] = Math.min(distance[i], distance[i - MAP_W] + 1);
    }
  }
  for (let y = MAP_H - 1; y >= 0; y--) {
    for (let x = MAP_W - 1; x >= 0; x--) {
      const i = y * MAP_W + x;
      if (x + 1 < MAP_W) distance[i] = Math.min(distance[i], distance[i + 1] + 1);
      if (y + 1 < MAP_H) distance[i] = Math.min(distance[i], distance[i + MAP_W] + 1);
    }
  }
  return distance;
}

function proceduralHeight(land: Uint8Array): Float32Array {
  const distance = distanceInsideLand(land);
  const height = new Float32Array(land.length);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const i = y * MAP_W + x;
      if (!land[i]) continue;
      const continental = Math.min(1, distance[i] / 80);
      const ridges =
        Math.abs(Math.sin(x * 0.021 + Math.sin(y * 0.014) * 2.1)) * 0.55 +
        Math.abs(Math.sin(y * 0.033 - x * 0.009)) * 0.3 +
        Math.abs(Math.sin((x + y) * 0.071)) * 0.15;
      const latitude = Math.abs(1 - (y / MAP_H) * 2);
      height[i] = 80 + continental * continental * (900 + ridges * 2600) + Math.max(0, latitude - 0.72) * 2200;
    }
  }
  return height;
}

function bakeHeight(land: Uint8Array, tiles: DecodedPng[] | null): Uint8Array {
  const meters = tiles ? new Float32Array(land.length) : proceduralHeight(land);
  if (tiles) {
    for (let y = 0; y < MAP_H; y++) {
      for (let x = 0; x < MAP_W; x++) {
        const i = y * MAP_W + x;
        if (land[i]) meters[i] = Math.max(0, sampleTerrarium(tiles, x, y));
      }
    }
  }

  let current = meters;
  for (let pass = 0; pass < 3; pass++) {
    const smoothed = new Float32Array(meters.length);
    for (let y = 0; y < MAP_H; y++) {
      for (let x = 0; x < MAP_W; x++) {
        const i = y * MAP_W + x;
        if (!land[i]) continue;
        let total = current[i] * 4;
        let weight = 4;
        if (x > 0 && land[i - 1]) { total += current[i - 1]; weight++; }
        if (x + 1 < MAP_W && land[i + 1]) { total += current[i + 1]; weight++; }
        if (y > 0 && land[i - MAP_W]) { total += current[i - MAP_W]; weight++; }
        if (y + 1 < MAP_H && land[i + MAP_W]) { total += current[i + MAP_W]; weight++; }
        smoothed[i] = total / weight;
      }
    }
    current = smoothed;
  }

  const height = new Uint8Array(land.length);
  for (let i = 0; i < height.length; i++) {
    height[i] = land[i] ? Math.round(Math.min(MAX_HEIGHT_METERS, current[i]) / MAX_HEIGHT_METERS * 255) : 0;
  }
  return height;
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
      if (coast) {
        rgba[o] = 148;
        rgba[o + 1] = 128;
        rgba[o + 2] = 92;
      } else {
        const altitude = height[i] / 255;
        const polar = Math.max(0, Math.abs(1 - (y / MAP_H) * 2) - 0.72) / 0.28;
        const snow = Math.min(1, Math.max(altitude * 1.9 - 0.48, polar * 0.62));
        rgba[o] = 198 + (n % 8) + Math.round(snow * 33);
        rgba[o + 1] = 178 + (n % 6) + Math.round(snow * 48);
        rgba[o + 2] = 136 + Math.round(snow * 79);
        const hL = height[y * MAP_W + x0];
        const hR = height[y * MAP_W + x1];
        const hN = height[y0 * MAP_W + x];
        const hS = height[y1 * MAP_W + x];
        const hillshade = Math.max(0.7, Math.min(1.24, 0.96 + (hL - hR) * 0.028 + (hN - hS) * 0.034));
        rgba[o] = Math.min(255, Math.round(rgba[o] * hillshade));
        rgba[o + 1] = Math.min(255, Math.round(rgba[o + 1] * hillshade));
        rgba[o + 2] = Math.min(255, Math.round(rgba[o + 2] * hillshade));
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

  const demTiles = await fetchDemTiles();
  const height = bakeHeight(land, demTiles);

  let landCount = 0;
  for (let i = 0; i < land.length; i++) if (land[i]) landCount++;

  const png = encodePng(MAP_W, MAP_H, paintBackdrop(land, height));
  const binPath = join(OUT_DIR, "world-land.bin");
  const heightPath = join(OUT_DIR, "world-height.bin");
  const pngPath = join(OUT_DIR, "world.png");
  writeFileSync(binPath, land);
  writeFileSync(heightPath, height);
  writeFileSync(pngPath, png);
  writeFileSync(join(PUBLIC_DIR, "world-land.bin"), land);
  writeFileSync(join(PUBLIC_DIR, "world-height.bin"), height);
  writeFileSync(join(PUBLIC_DIR, "world.png"), png);

  console.log(`World map ${MAP_W}x${MAP_H}, land pixels: ${landCount.toLocaleString()}`);
  console.log(`Elevation: ${demTiles ? "Terrarium z3" : "procedural fallback"}; wrote ${heightPath}`);
  console.log(`Wrote ${binPath}`);
  if (!existsSync(pngPath)) throw new Error("png missing");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
