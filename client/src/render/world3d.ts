import { MAP_H, MAP_W } from "@worldclaim/shared";

export const HEIGHT_SCALE = 110;
export const TERRAIN_SEG_X = 875;
export const TERRAIN_SEG_Y = 498;
export const WATER_SEG_X = 220;
export const WATER_SEG_Y = 125;
export const CAMERA_FOV = 50;
export const MIN_SCALE = 0.25;
export const MAX_SCALE = 12;
export const MIN_PITCH = 0.08;
export const MAX_PITCH = 0.98;
export const DAY_SECONDS = 210;
export const SCRATCH_SIZE = 256;
export const RAY_STEPS = 128;

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

export function sampleHeight(height: Uint8Array, x: number, z: number): number {
  const fx = clamp(x, 0, MAP_W - 1.001);
  const fz = clamp(z, 0, MAP_H - 1.001);
  const x0 = fx | 0;
  const z0 = fz | 0;
  const x1 = Math.min(MAP_W - 1, x0 + 1);
  const z1 = Math.min(MAP_H - 1, z0 + 1);
  const tx = fx - x0;
  const tz = fz - z0;
  const h00 = height[z0 * MAP_W + x0];
  const h10 = height[z0 * MAP_W + x1];
  const h01 = height[z1 * MAP_W + x0];
  const h11 = height[z1 * MAP_W + x1];
  const h = h00 * (1 - tx) * (1 - tz) + h10 * tx * (1 - tz) + h01 * (1 - tx) * tz + h11 * tx * tz;
  return (h / 255) * HEIGHT_SCALE;
}

export function seedDistance(land: Uint8Array, w: number, h: number, seedLand: boolean): Uint8Array {
  const dist = new Uint16Array(land.length);
  const qx = new Int32Array(land.length);
  const qy = new Int32Array(land.length);
  let head = 0;
  let tail = 0;
  dist.fill(0xffff);
  for (let i = 0; i < land.length; i++) {
    if (Boolean(land[i]) !== seedLand) continue;
    dist[i] = 0;
    qx[tail] = i % w;
    qy[tail] = (i / w) | 0;
    tail++;
  }
  while (head < tail) {
    const x = qx[head];
    const y = qy[head];
    head++;
    const i = y * w + x;
    const nd = dist[i] + 1;
    if (nd > 255) continue;
    const nbs = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];
    for (const [nx, ny] of nbs) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const ni = ny * w + nx;
      if (nd >= dist[ni]) continue;
      dist[ni] = nd;
      qx[tail] = nx;
      qy[tail] = ny;
      tail++;
    }
  }
  const out = new Uint8Array(land.length);
  for (let i = 0; i < land.length; i++) out[i] = dist[i] > 255 ? 255 : dist[i];
  return out;
}

export function coastDistance(land: Uint8Array, w: number, h: number): Uint8Array {
  return seedDistance(land, w, h, true);
}

export function proceduralHeight(land: Uint8Array, w: number, h: number): Uint8Array {
  const dist = seedDistance(land, w, h, false);
  let maxD = 1;
  for (let i = 0; i < dist.length; i++) if (land[i] && dist[i] > maxD) maxD = dist[i];
  const out = new Uint8Array(land.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!land[i]) continue;
      const n = ((x * 73 + y * 149) & 255) / 255;
      const ridge = Math.sin(x * 0.031) * Math.cos(y * 0.027) * 0.5 + 0.5;
      const t = Math.pow(dist[i] / maxD, 1.15);
      const m = t * 2800 + ridge * 1400 + n * 500;
      out[i] = Math.min(255, Math.round((Math.max(0, m) / 9000) * 255));
    }
  }
  return out;
}
