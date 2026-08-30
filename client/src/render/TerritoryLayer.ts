import {
  Box2,
  ClampToEdgeWrapping,
  DataTexture,
  NearestFilter,
  NoColorSpace,
  RedFormat,
  RGBAFormat,
  UnsignedByteType,
  Vector2,
  WebGLRenderer,
} from "three";
import { MAP_H, MAP_W, rgb } from "@worldclaim/shared";
import type { PlayerPublic } from "@worldclaim/shared";

export class TerritoryLayer {
  readonly ownerBytes = new Uint8Array(MAP_W * MAP_H);
  readonly paletteBytes = new Uint8Array(256 * 4);
  readonly ownerTexture: DataTexture;
  readonly paletteTexture: DataTexture;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly owners: Uint16Array,
  ) {
    this.ownerTexture = new DataTexture(this.ownerBytes, MAP_W, MAP_H, RedFormat, UnsignedByteType);
    this.ownerTexture.wrapS = ClampToEdgeWrapping;
    this.ownerTexture.wrapT = ClampToEdgeWrapping;
    this.ownerTexture.minFilter = NearestFilter;
    this.ownerTexture.magFilter = NearestFilter;
    this.ownerTexture.generateMipmaps = false;
    this.ownerTexture.flipY = false;
    this.ownerTexture.unpackAlignment = 1;
    this.ownerTexture.colorSpace = NoColorSpace;

    this.paletteTexture = new DataTexture(this.paletteBytes, 256, 1, RGBAFormat, UnsignedByteType);
    this.paletteTexture.wrapS = ClampToEdgeWrapping;
    this.paletteTexture.wrapT = ClampToEdgeWrapping;
    this.paletteTexture.minFilter = NearestFilter;
    this.paletteTexture.magFilter = NearestFilter;
    this.paletteTexture.generateMipmaps = false;
    this.paletteTexture.flipY = false;
    this.paletteTexture.unpackAlignment = 1;
    this.paletteTexture.colorSpace = NoColorSpace;

    this.paletteBytes.set([168, 158, 138, 255], 0);
    this.paletteTexture.needsUpdate = true;
    this.fullUpload();
  }

  updatePalette(players: PlayerPublic[]): void {
    this.paletteBytes.fill(0);
    this.paletteBytes.set([168, 158, 138, 255], 0);
    for (const player of players) {
      if (player.id < 0 || player.id > 255) continue;
      const { r, g, b } = rgb(player.color);
      const offset = player.id * 4;
      this.paletteBytes[offset] = r;
      this.paletteBytes[offset + 1] = g;
      this.paletteBytes[offset + 2] = b;
      this.paletteBytes[offset + 3] = 255;
    }
    this.paletteTexture.needsUpdate = true;
  }

  fullUpload(): void {
    for (let i = 0; i < this.owners.length; i++) {
      this.ownerBytes[i] = this.owners[i] & 0xff;
    }
    this.ownerTexture.needsUpdate = true;
  }

  applyDeltas(deltas: number[]): void {
    if (!deltas.length) return;
    let minX = MAP_W;
    let minY = MAP_H;
    let maxX = -1;
    let maxY = -1;
    for (let i = 0; i < deltas.length; i += 2) {
      const index = deltas[i];
      const owner = deltas[i + 1];
      this.owners[index] = owner;
      this.ownerBytes[index] = owner & 0xff;
      const x = index % MAP_W;
      const y = (index / MAP_W) | 0;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }

    const width = maxX - minX + 1;
    const height = maxY - minY + 1;
    if (width * height > MAP_W * MAP_H * 0.3) {
      this.ownerTexture.needsUpdate = true;
      return;
    }

    const patch = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      const sourceStart = (minY + y) * MAP_W + minX;
      patch.set(this.ownerBytes.subarray(sourceStart, sourceStart + width), y * width);
    }
    const scratch = new DataTexture(patch, width, height, RedFormat, UnsignedByteType);
    scratch.minFilter = NearestFilter;
    scratch.magFilter = NearestFilter;
    scratch.generateMipmaps = false;
    scratch.flipY = false;
    scratch.unpackAlignment = 1;
    scratch.colorSpace = NoColorSpace;
    scratch.needsUpdate = true;
    this.renderer.copyTextureToTexture(
      scratch,
      this.ownerTexture,
      new Box2(new Vector2(0, 0), new Vector2(width, height)),
      new Vector2(minX, minY),
    );
    scratch.dispose();
  }

  dispose(): void {
    this.ownerTexture.dispose();
    this.paletteTexture.dispose();
  }
}

export const TERRITORY_GLSL = `
  uniform sampler2D uOwners;
  uniform sampler2D uPalette;
  uniform sampler2D uLand;
  uniform vec2 uMapSize;

  float ownerAt(vec2 uv) {
    return floor(texture2D(uOwners, clamp(uv, vec2(0.0), vec2(1.0))).r * 255.0 + 0.5);
  }

  float territoryBorder(vec2 uv, float owner) {
    vec2 texel = 1.0 / uMapSize;
    float border = 0.0;
    border = max(border, step(0.5, abs(ownerAt(uv + vec2(texel.x, 0.0)) - owner)));
    border = max(border, step(0.5, abs(ownerAt(uv - vec2(texel.x, 0.0)) - owner)));
    border = max(border, step(0.5, abs(ownerAt(uv + vec2(0.0, texel.y)) - owner)));
    border = max(border, step(0.5, abs(ownerAt(uv - vec2(0.0, texel.y)) - owner)));
    return border;
  }

  vec3 territoryColor(float owner) {
    return texture2D(uPalette, vec2((mod(owner, 256.0) + 0.5) / 256.0, 0.5)).rgb;
  }
`;
