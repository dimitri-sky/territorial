import * as THREE from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";
import type { PlayerPublic } from "@worldclaim/shared";
import { SCRATCH_SIZE } from "./world3d.ts";

export class TerritoryLayer {
  owners: Uint16Array;
  data: Uint8Array;
  texture: THREE.DataTexture;
  palette: Uint8Array;
  paletteTex: THREE.DataTexture;
  private scratch: Uint8Array;
  private scratchTex: THREE.DataTexture;
  private region = new THREE.Box2();
  private dest = new THREE.Vector2();
  gpuReady = false;
  private useRegionCopy = true;

  constructor(owners: Uint16Array) {
    this.owners = owners;
    this.data = new Uint8Array(MAP_W * MAP_H * 2);
    this.packAll();
    this.texture = makeDataTexture(this.data, MAP_W, MAP_H, THREE.RGFormat, THREE.NearestFilter);
    this.palette = new Uint8Array(256 * 4);
    this.palette[0] = 168;
    this.palette[1] = 158;
    this.palette[2] = 138;
    this.palette[3] = 255;
    this.paletteTex = makeDataTexture(this.palette, 256, 1, THREE.RGBAFormat, THREE.NearestFilter);
    this.scratch = new Uint8Array(SCRATCH_SIZE * SCRATCH_SIZE * 2);
    this.scratchTex = makeDataTexture(this.scratch, SCRATCH_SIZE, SCRATCH_SIZE, THREE.RGFormat, THREE.NearestFilter);
  }

  packAll(): void {
    const src = this.owners;
    const dst = this.data;
    for (let i = 0; i < src.length; i++) {
      const o = src[i];
      dst[i * 2] = o & 255;
      dst[i * 2 + 1] = (o >> 8) & 255;
    }
  }

  setOwner(index: number, owner: number): void {
    this.owners[index] = owner;
    this.data[index * 2] = owner & 255;
    this.data[index * 2 + 1] = (owner >> 8) & 255;
  }

  updatePalette(players: PlayerPublic[]): void {
    const pal = this.palette;
    pal.fill(0);
    pal[0] = 168;
    pal[1] = 158;
    pal[2] = 138;
    pal[3] = 255;
    for (const p of players) {
      if (p.id <= 0 || p.id > 255) continue;
      const o = p.id * 4;
      pal[o] = (p.color >> 16) & 255;
      pal[o + 1] = (p.color >> 8) & 255;
      pal[o + 2] = p.color & 255;
      pal[o + 3] = 255;
    }
    this.paletteTex.needsUpdate = true;
  }

  uploadFull(): void {
    this.packAll();
    this.texture.needsUpdate = true;
  }

  uploadDeltas(deltas: number[], renderer: THREE.WebGLRenderer): void {
    if (!deltas.length) return;
    let x0 = MAP_W;
    let y0 = MAP_H;
    let x1 = 0;
    let y1 = 0;
    for (let i = 0; i < deltas.length; i += 2) {
      const index = deltas[i];
      this.setOwner(index, deltas[i + 1]);
      const x = index % MAP_W;
      const y = (index / MAP_W) | 0;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
    if (!this.gpuReady || !this.useRegionCopy) {
      this.texture.needsUpdate = true;
      return;
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    if (w > SCRATCH_SIZE || h > SCRATCH_SIZE) {
      this.texture.needsUpdate = true;
      return;
    }
    const src = this.data;
    const scratch = this.scratch;
    for (let y = 0; y < h; y++) {
      const srcOff = ((y0 + y) * MAP_W + x0) * 2;
      const dstOff = (y * SCRATCH_SIZE) * 2;
      scratch.set(src.subarray(srcOff, srcOff + w * 2), dstOff);
    }
    this.scratchTex.needsUpdate = true;
    this.region.min.set(0, 0);
    this.region.max.set(w, h);
    this.dest.set(x0, y0);
    try {
      renderer.initTexture(this.scratchTex);
      renderer.initTexture(this.texture);
      renderer.copyTextureToTexture(this.scratchTex, this.texture, this.region, this.dest);
    } catch {
      this.useRegionCopy = false;
      this.texture.needsUpdate = true;
    }
  }

  dispose(): void {
    this.texture.dispose();
    this.paletteTex.dispose();
    this.scratchTex.dispose();
  }
}

export function makeDataTexture(
  data: Uint8Array,
  width: number,
  height: number,
  format: THREE.PixelFormat,
  filter: THREE.MagnificationTextureFilter,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, width, height, format, THREE.UnsignedByteType);
  tex.needsUpdate = true;
  tex.flipY = false;
  tex.generateMipmaps = false;
  tex.minFilter = filter;
  tex.magFilter = filter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.unpackAlignment = 1;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}
