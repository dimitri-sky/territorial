import * as THREE from "three";
import { MAP_H, MAP_W, UNOWNED_ID, WATER_ID, decodeOwnedRuns } from "@worldclaim/shared";
import type { BoatPublic, PlayerPublic, SpawnPick } from "@worldclaim/shared";
import { Camera3D } from "./Camera3D.ts";
import { Overlay2D, type Projected } from "./Overlay2D.ts";
import { Sky, createWorldUniforms, type WorldUniforms } from "./Sky.ts";
import { TerrainMesh } from "./TerrainMesh.ts";
import { TerritoryLayer } from "./TerritoryLayer.ts";
import { Water } from "./Water.ts";
import {
  HEIGHT_SCALE,
  RAY_STEPS,
  SHORE_MAX,
  chamferDistance,
  loadImage,
  proceduralHeight,
  sampleHeight,
} from "./world3d.ts";

const OFF_MAP = { x: -1, y: -1 };

/**
 * The three.js renderer. Tiles map one-to-one onto world units on the XZ plane, so
 * every coordinate the server sends is already a world coordinate and `owners`
 * stays the CPU source of truth that InGame reads directly.
 */
export class MapRenderer3D {
  readonly canvas: HTMLCanvasElement;
  readonly owners = new Uint16Array(MAP_W * MAP_H);
  readonly land = new Uint8Array(MAP_W * MAP_H);
  readonly height = new Uint8Array(MAP_W * MAP_H);
  dragging = false;
  orbiting = false;
  lastX = 0;
  lastY = 0;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly cam = new Camera3D();
  private readonly shared: WorldUniforms = createWorldUniforms();
  private readonly territory = new TerritoryLayer();
  private readonly terrainTex: THREE.DataTexture;
  private readonly terrainData: Uint8Array;
  private readonly albedoTex = new THREE.Texture();
  private readonly terrain: TerrainMesh;
  private readonly water: Water;
  private readonly sky: Sky;
  private readonly overlay: Overlay2D;
  private readonly rayDir = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly hit = { x: 0, y: 0 };
  private readonly screen = { x: 0, y: 0 };
  private readonly projected: Projected = { x: 0, y: 0, scale: 1, visible: false };
  private readonly start = performance.now();
  private loaded = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    // Everything is authored in gamma space, exactly like the old 2D overlay, so
    // player colours stay pixel-identical to the flat renderer.
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0x0b1c2c, 1);

    this.terrainData = new Uint8Array(MAP_W * MAP_H * 4);
    this.terrainTex = new THREE.DataTexture(this.terrainData, MAP_W, MAP_H, THREE.RGBAFormat);
    this.terrainTex.minFilter = THREE.LinearFilter;
    this.terrainTex.magFilter = THREE.LinearFilter;
    this.terrainTex.generateMipmaps = false;
    this.terrainTex.flipY = false;
    this.terrainTex.wrapS = THREE.ClampToEdgeWrapping;
    this.terrainTex.wrapT = THREE.ClampToEdgeWrapping;
    this.terrainTex.needsUpdate = true;

    this.albedoTex.flipY = false;
    this.albedoTex.wrapS = THREE.ClampToEdgeWrapping;
    this.albedoTex.wrapT = THREE.ClampToEdgeWrapping;
    this.albedoTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.albedoTex.magFilter = THREE.LinearFilter;
    this.albedoTex.generateMipmaps = true;
    this.albedoTex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();

    this.sky = new Sky(this.shared);
    this.terrain = new TerrainMesh(
      this.terrainTex,
      this.albedoTex,
      this.territory.ownerTex,
      this.territory.paletteTex,
      this.shared,
    );
    this.water = new Water(this.terrainTex, this.territory.ownerTex, this.shared);
    this.overlay = new Overlay2D(canvas);

    this.scene.add(this.sky.skyMesh, this.terrain.mesh, this.water.mesh);
    this.scene.add(this.terrain.borderMesh, this.sky.cloudMesh);
  }

  async load(): Promise<void> {
    if (this.loaded) {
      this.reset();
      return;
    }
    const [landBin, heightBin, albedo] = await Promise.all([
      fetch("/assets/world-land.bin").then((r) => r.arrayBuffer()),
      fetch("/assets/world-height.bin")
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .catch(() => null),
      loadImage("/assets/world.png"),
    ]);

    this.land.set(new Uint8Array(landBin).subarray(0, this.land.length));
    if (heightBin && heightBin.byteLength >= this.height.length) {
      this.height.set(new Uint8Array(heightBin).subarray(0, this.height.length));
    } else {
      console.warn("world-height.bin missing; synthesizing relief from the land mask.");
      this.height.set(proceduralHeight(this.land, MAP_W, MAP_H));
    }

    this.packTerrainTexture();
    this.albedoTex.image = albedo;
    this.albedoTex.needsUpdate = true;
    this.loaded = true;
    this.reset();
  }

  /** Clears ownership back to the pristine land mask, as decodeOwnedRuns would. */
  reset(): void {
    for (let i = 0; i < this.owners.length; i++) {
      this.owners[i] = this.land[i] ? UNOWNED_ID : WATER_ID;
    }
    this.territory.packAll(this.owners);
    this.fit();
  }

  /**
   * R is elevation, G is distance to the nearest land and B distance to the nearest
   * water, both normalised over SHORE_MAX tiles. The ocean reads G for its shelf
   * gradient and foam; the terrain reads B to sand its beaches.
   */
  private packTerrainTexture(): void {
    const toLand = chamferDistance(this.land, MAP_W, MAP_H, true);
    const toWater = chamferDistance(this.land, MAP_W, MAP_H, false);
    const data = this.terrainData;
    for (let i = 0; i < this.land.length; i++) {
      const o = i * 4;
      data[o] = this.height[i];
      data[o + 1] = Math.min(255, Math.round((toLand[i] / SHORE_MAX) * 255));
      data[o + 2] = Math.min(255, Math.round((toWater[i] / SHORE_MAX) * 255));
      data[o + 3] = 255;
    }
    this.terrainTex.needsUpdate = true;
  }

  fit(): void {
    this.cam.fit();
    this.syncTargetHeight();
  }

  resize(): void {
    const dpr = Math.min(1.75, window.devicePixelRatio || 1);
    const cssW = Math.max(1, this.canvas.clientWidth);
    const cssH = Math.max(1, this.canvas.clientHeight);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(cssW, cssH, false);
    this.cam.resize(cssW, cssH);
    this.overlay.resize(cssW, cssH, dpr);
  }

  applyOwned(owned: number[], players: PlayerPublic[]): void {
    decodeOwnedRuns(owned, this.land, this.owners);
    this.territory.packAll(this.owners);
    this.territory.syncPalette(players);
  }

  applyDeltas(deltas: number[], players: PlayerPublic[]): void {
    this.territory.applyDeltas(this.owners, deltas);
    this.territory.syncPalette(players);
  }

  rebuildOverlay(players: PlayerPublic[]): void {
    this.territory.packAll(this.owners);
    this.territory.syncPalette(players);
  }

  get scale(): number {
    return this.cam.scale;
  }

  private syncTargetHeight(): void {
    const t = this.cam.target;
    t.y = sampleHeight(this.height, MAP_W, MAP_H, t.x, t.z);
    this.cam.apply();
  }

  panByPixels(dx: number, dy: number): void {
    this.cam.panByPixels(dx, dy);
    this.syncTargetHeight();
  }

  orbitByPixels(dx: number, dy: number): void {
    this.cam.orbitByPixels(dx, dy);
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    const before = this.screenToMap(sx, sy);
    this.cam.setScale(this.cam.scale * factor);
    const after = this.screenToMap(sx, sy);
    if (before.x > -0.5 && after.x > -0.5) {
      this.cam.target.x += before.x - after.x;
      this.cam.target.z += before.y - after.y;
    }
    this.syncTargetHeight();
  }

  focusOn(x: number, y: number, scale: number): void {
    this.cam.focusOn(x, y, scale);
    this.syncTargetHeight();
  }

  snapTopDown(): void {
    this.cam.snapTopDown();
  }

  /**
   * Marches the view ray against the CPU height array. With tilt plus tall terrain a
   * flat sea-level plane hit can miss the intended tile by a wide margin, and this is
   * the coordinate every click turns into a command.
   */
  screenToMap(sx: number, sy: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const dir = this.cam.ray(sx - rect.left, sy - rect.top, this.rayDir);
    if (dir.y > -1e-5) return OFF_MAP;
    const o = this.cam.camera.position;
    const ceiling = HEIGHT_SCALE + 2;
    const t0 = o.y > ceiling ? (o.y - ceiling) / -dir.y : 0;
    const t1 = o.y / -dir.y;
    if (t1 <= t0) return OFF_MAP;

    let prev = t0;
    for (let i = 1; i <= RAY_STEPS; i++) {
      const t = t0 + ((t1 - t0) * i) / RAY_STEPS;
      const y = o.y + dir.y * t;
      const ground = sampleHeight(this.height, MAP_W, MAP_H, o.x + dir.x * t, o.z + dir.z * t);
      if (y <= ground) {
        let lo = prev;
        let hi = t;
        for (let k = 0; k < 14; k++) {
          const m = (lo + hi) * 0.5;
          const my = o.y + dir.y * m;
          const mg = sampleHeight(this.height, MAP_W, MAP_H, o.x + dir.x * m, o.z + dir.z * m);
          if (my <= mg) hi = m;
          else lo = m;
        }
        this.hit.x = o.x + dir.x * hi;
        this.hit.y = o.z + dir.z * hi;
        return this.hit;
      }
      prev = t;
    }
    this.hit.x = o.x + dir.x * t1;
    this.hit.y = o.z + dir.z * t1;
    return this.hit;
  }

  mapToScreen(x: number, y: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const p = this.project(x, y, this.projected);
    this.screen.x = rect.left + p.x;
    this.screen.y = rect.top + p.y;
    return this.screen;
  }

  /** Map coordinate to canvas CSS pixels, plus the pixels-per-tile at that depth. */
  private readonly project = (mapX: number, mapY: number, out: Projected): Projected => {
    const camera = this.cam.camera;
    const v = this.point.set(mapX, sampleHeight(this.height, MAP_W, MAP_H, mapX, mapY), mapY);
    v.applyMatrix4(camera.matrixWorldInverse);
    const depth = -v.z;
    if (depth <= camera.near) {
      out.x = 0;
      out.y = 0;
      out.scale = 1;
      out.visible = false;
      return out;
    }
    v.applyMatrix4(camera.projectionMatrix);
    out.x = (v.x * 0.5 + 0.5) * this.cam.width;
    out.y = (0.5 - v.y * 0.5) * this.cam.height;
    out.scale = this.cam.pixelsPerUnitAt(depth);
    out.visible = v.x > -1.4 && v.x < 1.4 && v.y > -1.4 && v.y < 1.4;
    return out;
  };

  draw(players: PlayerPublic[], boats: BoatPublic[], you: number, picks: SpawnPick[] = []): void {
    const elapsed = (performance.now() - this.start) / 1000;
    this.territory.flush(this.renderer);
    // Haze is keyed to the camera distance, so it reads as depth at every zoom
    // instead of bleaching the whole map once you pull back to the strategic view.
    this.shared.uFog.value = 0.25 / Math.max(1, this.cam.distance());
    this.sky.update(elapsed, this.cam.camera);
    this.terrain.update(this.sky.night);
    this.renderer.render(this.scene, this.cam.camera);
    this.overlay.draw(players, boats, you, picks, this.project);
  }

  hitBoat(mx: number, my: number, boats: BoatPublic[]): BoatPublic | null {
    let best: BoatPublic | null = null;
    let bestD = 16 / this.cam.scale;
    for (const b of boats) {
      const d = Math.hypot(b.x - mx, b.y - my);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }
}
