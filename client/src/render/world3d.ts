/**
 * Shared tunables for the 3D world. The core invariant: 1 tile = 1 world unit on
 * the XZ plane and Y is elevation only, so every map coordinate the server sends
 * (`p.cx`, `boat.x`, spawn picks) drops straight into world space unconverted.
 */

/** Must match HEIGHT_MAX_M in scripts/build-world-map.ts. */
export const HEIGHT_MAX_M = 9000;
/**
 * World units at height 1.0, the vertical exaggeration knob. A tile is ~23km wide, so
 * true relief would be invisible; this is the largest value that still reads as
 * mountains rather than needles when the camera drops to a low orbit angle.
 */
export const HEIGHT_SCALE = 88;

/** Half-resolution terrain grid; the fragment shader restores full-res relief. */
export const TERRAIN_SEG_X = 876;
export const TERRAIN_SEG_Y = 499;
export const WATER_SEG = 160;

/** Zoom range carried over verbatim from the 2D renderer. */
export const MIN_SCALE = 0.25;
export const MAX_SCALE = 12;
export const CAMERA_FOV = 42;
/** Tilt is capped either side: too flat loses the map, too steep gimbal-locks. */
export const MIN_PITCH = 0.36;
export const MAX_PITCH = 1.562;
export const DEFAULT_PITCH = 1.0;

export const DAY_SECONDS = 300;
export const CLOUD_Y = 300;
/** Ray-march budget for screenToMap. Once per click or wheel event, not per frame. */
export const RAY_STEPS = 192;
/** Distance-to-coast fields saturate here, in tiles. */
export const SHORE_MAX = 44;

/** Owner-texture delta uploads are batched into blocks of this size. */
export const DELTA_BLOCK = 64;
/** Above this many block texels a full re-upload is cheaper than many region copies. */
export const DELTA_FULL_TEXELS = 400_000;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`failed to load ${src}`));
    image.src = src;
  });
}

/** Bilinear elevation in world units, used by the CPU ray-march. */
export function sampleHeight(height: Uint8Array, w: number, h: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return 0;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const a = height[y0 * w + x0];
  const b = height[y0 * w + x1];
  const c = height[y1 * w + x0];
  const d = height[y1 * w + x1];
  const top = a + (b - a) * tx;
  const bot = c + (d - c) * tx;
  return ((top + (bot - top) * ty) / 255) * HEIGHT_SCALE;
}

/**
 * Two-pass chamfer distance transform in tiles. `fromLand` seeds on land so the
 * result is distance-to-land (shallows and foam); otherwise distance-to-water.
 */
export function chamferDistance(land: Uint8Array, w: number, h: number, fromLand: boolean): Float32Array {
  const diag = Math.SQRT2;
  const d = new Float32Array(land.length);
  for (let i = 0; i < land.length; i++) d[i] = !!land[i] === fromLand ? 0 : 1e9;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 1);
      if (y > 0) v = Math.min(v, d[i - w] + 1);
      if (y > 0 && x > 0) v = Math.min(v, d[i - w - 1] + diag);
      if (y > 0 && x < w - 1) v = Math.min(v, d[i - w + 1] + diag);
      d[i] = v;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + 1);
      if (y < h - 1) v = Math.min(v, d[i + w] + 1);
      if (y < h - 1 && x < w - 1) v = Math.min(v, d[i + w + 1] + diag);
      if (y < h - 1 && x > 0) v = Math.min(v, d[i + w - 1] + diag);
      d[i] = v;
    }
  }
  return d;
}

/** Client-side mirror of the build script's fallback, for a missing world-height.bin. */
export function proceduralHeight(land: Uint8Array, w: number, h: number): Uint8Array {
  const dist = chamferDistance(land, w, h, false);
  let maxD = 1;
  for (let i = 0; i < dist.length; i++) if (land[i] && dist[i] > maxD) maxD = dist[i];
  const out = new Uint8Array(land.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!land[i]) continue;
      const n = ((x * 73 + y * 149) & 255) / 255;
      const ridge = Math.sin(x * 0.031) * Math.cos(y * 0.027) * 0.5 + 0.5;
      const t = Math.pow(Math.min(1, dist[i] / maxD), 1.15);
      const m = t * 2800 + ridge * 1400 + n * 400;
      out[i] = Math.min(255, Math.round((m / HEIGHT_MAX_M) * 255));
    }
  }
  return out;
}
