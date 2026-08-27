import * as THREE from "three";
import { MAP_H, MAP_W, rgb } from "@worldclaim/shared";
import type { PlayerPublic } from "@worldclaim/shared";
import { DELTA_BLOCK, DELTA_FULL_TEXELS } from "./world3d.ts";

const BLOCKS_X = Math.ceil(MAP_W / DELTA_BLOCK);
/** Neutral tan for unclaimed land, matching the old CPU overlay. */
const UNOWNED_RGB = [168, 158, 138];

/**
 * Territory ownership on the GPU. The owner ID grid lives in an RG8 texture (low
 * byte, high byte) and a 256x1 palette maps ID to colour, so a delta is one texel
 * write instead of the old repaint-plus-four-neighbours CPU pass. Border detection
 * moves into the fragment shader, which compares the four neighbouring texels.
 */
export class TerritoryLayer {
  readonly ownerTex: THREE.DataTexture;
  readonly paletteTex: THREE.DataTexture;
  private readonly ownerData: Uint8Array;
  private readonly paletteData: Uint8Array;
  /** Never bound to a material, so three copies straight from this CPU buffer. */
  private readonly scratch: THREE.DataTexture;
  private readonly scratchData: Uint8Array;
  private readonly dirtyBlocks = new Set<number>();
  private readonly srcRegion = new THREE.Box2();
  private readonly dstPos = new THREE.Vector2();
  private paletteSig = "";
  private fullUploadPending = true;

  constructor() {
    this.ownerData = new Uint8Array(MAP_W * MAP_H * 2);
    this.ownerTex = new THREE.DataTexture(this.ownerData, MAP_W, MAP_H, THREE.RGFormat);
    this.ownerTex.minFilter = THREE.NearestFilter;
    this.ownerTex.magFilter = THREE.NearestFilter;
    this.ownerTex.generateMipmaps = false;
    this.ownerTex.flipY = false;
    this.ownerTex.unpackAlignment = 1;
    this.ownerTex.needsUpdate = true;

    this.paletteData = new Uint8Array(256 * 4);
    this.paletteTex = new THREE.DataTexture(this.paletteData, 256, 1, THREE.RGBAFormat);
    this.paletteTex.minFilter = THREE.NearestFilter;
    this.paletteTex.magFilter = THREE.NearestFilter;
    this.paletteTex.generateMipmaps = false;
    this.paletteTex.flipY = false;
    this.paletteTex.needsUpdate = true;

    this.scratchData = new Uint8Array(DELTA_BLOCK * DELTA_BLOCK * 2);
    this.scratch = new THREE.DataTexture(this.scratchData, DELTA_BLOCK, DELTA_BLOCK, THREE.RGFormat);
    this.scratch.flipY = false;
    this.scratch.unpackAlignment = 1;
  }

  /** Repacks the whole grid; used on snapshots, where most texels change anyway. */
  packAll(owners: Uint16Array): void {
    const data = this.ownerData;
    for (let i = 0; i < owners.length; i++) {
      const id = owners[i];
      data[i * 2] = id & 255;
      data[i * 2 + 1] = (id >> 8) & 255;
    }
    this.dirtyBlocks.clear();
    this.fullUploadPending = true;
    this.ownerTex.needsUpdate = true;
  }

  syncPalette(players: PlayerPublic[]): void {
    let sig = "";
    for (const p of players) sig += `${p.id}:${p.color},`;
    if (sig === this.paletteSig) return;
    this.paletteSig = sig;
    const data = this.paletteData;
    data.fill(0);
    for (let slot = 0; slot < 256; slot++) {
      const o = slot * 4;
      data[o] = 136;
      data[o + 1] = 136;
      data[o + 2] = 136;
      data[o + 3] = 255;
    }
    data[0] = UNOWNED_RGB[0];
    data[1] = UNOWNED_RGB[1];
    data[2] = UNOWNED_RGB[2];
    for (const p of players) {
      if (p.id < 1 || p.id > 255) continue;
      const { r, g, b } = rgb(p.color);
      const o = p.id * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
    this.paletteTex.needsUpdate = true;
  }

  /** Records `[index, owner, ...]` pairs into the CPU grid and marks their blocks. */
  applyDeltas(owners: Uint16Array, deltas: number[]): void {
    const data = this.ownerData;
    for (let i = 0; i < deltas.length; i += 2) {
      const index = deltas[i];
      if (index < 0 || index >= owners.length) continue;
      const id = deltas[i + 1];
      owners[index] = id;
      data[index * 2] = id & 255;
      data[index * 2 + 1] = (id >> 8) & 255;
      const bx = (index % MAP_W) / DELTA_BLOCK | 0;
      const by = ((index / MAP_W) | 0) / DELTA_BLOCK | 0;
      this.dirtyBlocks.add(by * BLOCKS_X + bx);
    }
  }

  /**
   * Pushes pending CPU changes to the GPU. Must run with a bound renderer, so the
   * draw loop calls it rather than applyDeltas.
   */
  flush(renderer: THREE.WebGLRenderer): void {
    if (this.fullUploadPending) {
      this.fullUploadPending = false;
      this.dirtyBlocks.clear();
      this.ownerTex.needsUpdate = true;
      return;
    }
    if (!this.dirtyBlocks.size) return;
    if (this.dirtyBlocks.size * DELTA_BLOCK * DELTA_BLOCK > DELTA_FULL_TEXELS) {
      this.dirtyBlocks.clear();
      this.ownerTex.needsUpdate = true;
      return;
    }
    for (const block of this.dirtyBlocks) {
      const bx = (block % BLOCKS_X) * DELTA_BLOCK;
      const by = ((block / BLOCKS_X) | 0) * DELTA_BLOCK;
      const bw = Math.min(DELTA_BLOCK, MAP_W - bx);
      const bh = Math.min(DELTA_BLOCK, MAP_H - by);
      for (let row = 0; row < bh; row++) {
        const src = ((by + row) * MAP_W + bx) * 2;
        this.scratchData.set(this.ownerData.subarray(src, src + bw * 2), row * bw * 2);
      }
      this.scratch.image.width = bw;
      this.scratch.image.height = bh;
      this.srcRegion.min.set(0, 0);
      this.srcRegion.max.set(bw, bh);
      this.dstPos.set(bx, by);
      renderer.copyTextureToTexture(this.scratch, this.ownerTex, this.srcRegion, this.dstPos);
    }
    this.dirtyBlocks.clear();
  }
}
