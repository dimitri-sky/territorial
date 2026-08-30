import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  NearestFilter,
  NoColorSpace,
  RedFormat,
  UnsignedByteType,
} from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";

export const HEIGHT_WORLD_SCALE = 84;
export const WATER_LEVEL = -0.8;
export const TERRAIN_SEGMENTS_X = 585;
export const TERRAIN_SEGMENTS_Y = 332;

export function scalarTexture(
  data: Uint8Array,
  width = MAP_W,
  height = MAP_H,
  smooth = false,
): DataTexture {
  const texture = new DataTexture(data, width, height, RedFormat, UnsignedByteType);
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.minFilter = smooth ? LinearFilter : NearestFilter;
  texture.magFilter = smooth ? LinearFilter : NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.unpackAlignment = 1;
  texture.colorSpace = NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function heightAt(height: Uint8Array, x: number, z: number): number {
  const fx = Math.max(0, Math.min(MAP_W - 1.001, x));
  const fz = Math.max(0, Math.min(MAP_H - 1.001, z));
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const x1 = Math.min(MAP_W - 1, x0 + 1);
  const z1 = Math.min(MAP_H - 1, z0 + 1);
  const tx = fx - x0;
  const tz = fz - z0;
  const a = height[z0 * MAP_W + x0] * (1 - tx) + height[z0 * MAP_W + x1] * tx;
  const b = height[z1 * MAP_W + x0] * (1 - tx) + height[z1 * MAP_W + x1] * tx;
  return (a * (1 - tz) + b * tz) / 255 * HEIGHT_WORLD_SCALE;
}

export function shoreDistanceTexture(land: Uint8Array, radius = 18): DataTexture {
  const far = 0xffff;
  const distance = new Uint16Array(land.length);
  distance.fill(far);
  for (let i = 0; i < land.length; i++) {
    if (land[i]) distance[i] = 0;
  }

  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const i = y * MAP_W + x;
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

  const shore = new Uint8Array(land.length);
  for (let i = 0; i < shore.length; i++) {
    const normalized = 1 - Math.min(radius, distance[i]) / radius;
    shore[i] = Math.round(normalized * 255);
  }
  return scalarTexture(shore, MAP_W, MAP_H, true);
}

export function proceduralHeight(land: Uint8Array): Uint8Array {
  const far = 0xffff;
  const inland = new Uint16Array(land.length);
  inland.fill(far);
  for (let i = 0; i < land.length; i++) {
    if (!land[i]) inland[i] = 0;
  }
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const i = y * MAP_W + x;
      if (x > 0) inland[i] = Math.min(inland[i], inland[i - 1] + 1);
      if (y > 0) inland[i] = Math.min(inland[i], inland[i - MAP_W] + 1);
    }
  }
  for (let y = MAP_H - 1; y >= 0; y--) {
    for (let x = MAP_W - 1; x >= 0; x--) {
      const i = y * MAP_W + x;
      if (x + 1 < MAP_W) inland[i] = Math.min(inland[i], inland[i + 1] + 1);
      if (y + 1 < MAP_H) inland[i] = Math.min(inland[i], inland[i + MAP_W] + 1);
    }
  }

  const height = new Uint8Array(land.length);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const i = y * MAP_W + x;
      if (!land[i]) continue;
      const continental = Math.min(1, inland[i] / 80);
      const ridge =
        Math.abs(Math.sin(x * 0.021 + Math.sin(y * 0.014) * 2.1)) * 0.55 +
        Math.abs(Math.sin(y * 0.033 - x * 0.009)) * 0.3 +
        Math.abs(Math.sin((x + y) * 0.071)) * 0.15;
      const latitude = Math.abs(1 - (y / MAP_H) * 2);
      const meters = 80 + continental * continental * (900 + ridge * 2600) + Math.max(0, latitude - 0.72) * 2200;
      height[i] = Math.round(Math.min(9000, meters) / 9000 * 255);
    }
  }
  return height;
}

export function mapUvVertex(): string {
  return `
    varying vec2 vMapUv;
    uniform sampler2D uHeight;
    uniform float uHeightScale;

    void main() {
      vMapUv = vec2(uv.x, 1.0 - uv.y);
      float elevation = texture2D(uHeight, vMapUv).r * uHeightScale;
      vec3 displaced = vec3(position.xy, elevation);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
    }
  `;
}

export const GLSL_NOISE = `
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise21(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0)), f.x), f.y);
  }

  float fbm(vec2 p) {
    float value = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < 5; i++) {
      value += amplitude * noise21(p);
      p = p * 2.03 + 19.1;
      amplitude *= 0.5;
    }
    return value;
  }
`;
