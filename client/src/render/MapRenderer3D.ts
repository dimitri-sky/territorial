import * as THREE from "three";
import { decodeOwnedRuns, MAP_H, MAP_W, UNOWNED_ID, WATER_ID } from "@worldclaim/shared";
import type { BoatPublic, PlayerPublic, SpawnPick } from "@worldclaim/shared";
import { Camera3D } from "./Camera3D.ts";
import { Overlay2D } from "./Overlay2D.ts";
import { WorldSky } from "./Sky.ts";
import { createTerrain, type TerrainUniforms } from "./TerrainMesh.ts";
import { makeDataTexture, TerritoryLayer } from "./TerritoryLayer.ts";
import { createWater } from "./Water.ts";
import {
  coastDistance,
  HEIGHT_SCALE,
  loadImage,
  proceduralHeight,
  RAY_STEPS,
  sampleHeight,
} from "./world3d.ts";

export class MapRenderer3D {
  canvas: HTMLCanvasElement;
  owners: Uint16Array = new Uint16Array(MAP_W * MAP_H);
  land: Uint8Array = new Uint8Array(MAP_W * MAP_H);
  height = new Uint8Array(MAP_W * MAP_H);
  dragging = false;
  lastX = 0;
  lastY = 0;
  w = MAP_W;
  h = MAP_H;
  private gl: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private cam: Camera3D;
  private overlay: Overlay2D;
  private sky: WorldSky;
  private territory: TerritoryLayer;
  private terrainUniforms: TerrainUniforms | null = null;
  private waterUniforms: ReturnType<typeof createWater>["uniforms"] | null = null;
  private heightTex: THREE.DataTexture | null = null;
  private landTex: THREE.DataTexture | null = null;
  private coastTex: THREE.DataTexture | null = null;
  private albedoTex: THREE.Texture | null = null;
  private terrainGeo: THREE.BufferGeometry | null = null;
  private waterGeo: THREE.BufferGeometry | null = null;
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private proj = new THREE.Vector3();
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.gl = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.gl.setClearColor(0x0b1c2c, 1);
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x87aed6);
    this.cam = new Camera3D();
    this.sky = new WorldSky(this.scene);
    this.territory = new TerritoryLayer(this.owners);
    const parent = canvas.parentElement ?? document.body;
    this.overlay = new Overlay2D(parent);
  }

  get scale(): number {
    return this.cam.scale;
  }
  set scale(v: number) {
    this.cam.setScale(v);
  }
  get ox(): number {
    return this.cam.ox;
  }
  set ox(v: number) {
    this.cam.ox = v;
  }
  get oy(): number {
    return this.cam.oy;
  }
  set oy(v: number) {
    this.cam.oy = v;
  }

  async load(): Promise<void> {
    const [landBuf, heightBuf, img] = await Promise.all([
      fetch("/assets/world-land.bin").then((r) => {
        if (!r.ok) throw new Error("world-land.bin missing");
        return r.arrayBuffer();
      }),
      fetch("/assets/world-height.bin")
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .catch(() => null),
      loadImage("/assets/world.png"),
    ]);
    this.land.set(new Uint8Array(landBuf));
    if (heightBuf && heightBuf.byteLength === MAP_W * MAP_H) {
      this.height.set(new Uint8Array(heightBuf));
    } else {
      this.height.set(proceduralHeight(this.land, MAP_W, MAP_H));
    }
    for (let i = 0; i < this.owners.length; i++) {
      this.owners[i] = this.land[i] ? UNOWNED_ID : WATER_ID;
    }
    this.territory.owners = this.owners;
    this.territory.uploadFull();

    const landBytes = new Uint8Array(this.land.length);
    for (let i = 0; i < this.land.length; i++) landBytes[i] = this.land[i] ? 255 : 0;
    this.heightTex = makeDataTexture(this.height, MAP_W, MAP_H, THREE.RedFormat, THREE.LinearFilter);
    this.landTex = makeDataTexture(landBytes, MAP_W, MAP_H, THREE.RedFormat, THREE.NearestFilter);
    this.coastTex = makeDataTexture(coastDistance(this.land, MAP_W, MAP_H), MAP_W, MAP_H, THREE.RedFormat, THREE.LinearFilter);
    this.albedoTex = new THREE.Texture(img);
    this.albedoTex.colorSpace = THREE.SRGBColorSpace;
    this.albedoTex.flipY = false;
    this.albedoTex.generateMipmaps = true;
    this.albedoTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.albedoTex.magFilter = THREE.LinearFilter;
    this.albedoTex.needsUpdate = true;

    const terrain = createTerrain({
      heightTex: this.heightTex,
      albedoTex: this.albedoTex,
      ownerTex: this.territory.texture,
      paletteTex: this.territory.paletteTex,
      landTex: this.landTex,
    });
    this.terrainUniforms = terrain.uniforms;
    this.terrainGeo = terrain.geometry;
    this.scene.add(terrain.mesh);
    this.scene.add(terrain.borderMesh);

    const water = createWater(this.coastTex);
    this.waterUniforms = water.uniforms;
    this.waterGeo = water.mesh.geometry as THREE.BufferGeometry;
    this.scene.add(water.mesh);

    this.resize();
    this.fit();
  }

  fit(): void {
    this.cam.resize(this.canvas.clientWidth || 1, this.canvas.clientHeight || 1);
    this.cam.fit();
  }

  resize(): void {
    const cssW = this.canvas.clientWidth || 1;
    const cssH = this.canvas.clientHeight || 1;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.gl.setPixelRatio(dpr);
    this.gl.setSize(cssW, cssH, false);
    this.cam.resize(cssW, cssH);
    this.overlay.resize(cssW, cssH, dpr);
  }

  applyOwned(owned: number[], players: PlayerPublic[]): void {
    decodeOwnedRuns(owned, this.land, this.owners);
    this.territory.updatePalette(players);
    this.territory.uploadFull();
  }

  applyDeltas(deltas: number[], players: PlayerPublic[]): void {
    this.territory.updatePalette(players);
    this.territory.uploadDeltas(deltas, this.gl);
  }

  rebuildOverlay(players: PlayerPublic[]): void {
    this.territory.updatePalette(players);
    this.territory.uploadFull();
  }

  panByPixels(dx: number, dy: number): void {
    this.cam.panByPixels(dx, dy);
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    const before = this.screenToMap(sx, sy);
    this.cam.setScale(this.cam.scale * factor);
    const after = this.screenToMap(sx, sy);
    this.cam.target.x += before.x - after.x;
    this.cam.target.z += before.y - after.y;
    this.cam.clampTarget();
    this.cam.apply();
  }

  focusOn(x: number, y: number, scale: number): void {
    this.cam.focusOn(x, y, scale);
  }

  orbitByPixels(dx: number, dy: number): void {
    this.cam.orbitByPixels(dx, dy);
  }

  snapTopDown(): void {
    this.cam.snapTopDown();
  }

  screenToMap(sx: number, sy: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.x = ((sx - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    this.ndc.y = -((sy - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.cam.camera);
    const origin = this.raycaster.ray.origin;
    const dir = this.raycaster.ray.direction;
    const hit = this.intersectTerrain(origin, dir);
    if (hit) return hit;
    if (Math.abs(dir.y) > 1e-6) {
      const t = -origin.y / dir.y;
      if (t > 0) return { x: origin.x + dir.x * t, y: origin.z + dir.z * t };
    }
    return { x: this.cam.target.x, y: this.cam.target.z };
  }

  mapToScreen(x: number, y: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const p = this.projectNdc(x, y);
    return {
      x: rect.left + (p.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-p.y * 0.5 + 0.5) * rect.height,
    };
  }

  draw(players: PlayerPublic[], boats: BoatPublic[], you: number, picks: SpawnPick[] = []): void {
    if (this.disposed) return;
    const t = performance.now() / 1000;
    this.sky.update(t, this.cam.camera);
    if (this.terrainUniforms) {
      this.terrainUniforms.sunDir.value.copy(this.sky.sunDir);
      this.terrainUniforms.sunColor.value.copy(this.sky.sunColor);
      this.terrainUniforms.ambientColor.value.copy(this.sky.ambientColor);
      this.terrainUniforms.dayFactor.value = this.sky.dayFactor;
      this.terrainUniforms.cloudOffset.value.copy(this.sky.cloudOffset);
    }
    if (this.waterUniforms) {
      this.waterUniforms.time.value = t;
      this.waterUniforms.sunDir.value.copy(this.sky.sunDir);
      this.waterUniforms.sunColor.value.copy(this.sky.sunColor);
      this.waterUniforms.ambientColor.value.copy(this.sky.ambientColor);
      this.waterUniforms.dayFactor.value = this.sky.dayFactor;
      this.waterUniforms.cloudOffset.value.copy(this.sky.cloudOffset);
    }
    this.gl.render(this.scene, this.cam.camera);
    this.territory.gpuReady = true;
    this.overlay.draw(
      players,
      boats,
      you,
      picks,
      (mx, my) => this.projectCanvas(mx, my),
      (b) => this.boatHeading(b),
      this.cam.scale,
    );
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

  dispose(): void {
    this.disposed = true;
    this.overlay.dispose();
    this.sky.dispose();
    this.territory.dispose();
    this.heightTex?.dispose();
    this.landTex?.dispose();
    this.coastTex?.dispose();
    this.albedoTex?.dispose();
    this.terrainGeo?.dispose();
    this.waterGeo?.dispose();
    this.gl.dispose();
  }

  private projectNdc(mapX: number, mapY: number): THREE.Vector3 {
    const h = sampleHeight(this.height, mapX, mapY);
    this.proj.set(mapX, h + 1.6, mapY).project(this.cam.camera);
    return this.proj;
  }

  private projectCanvas(mapX: number, mapY: number): { x: number; y: number; visible: boolean } {
    const p = this.projectNdc(mapX, mapY);
    const cssW = this.canvas.clientWidth;
    const cssH = this.canvas.clientHeight;
    return {
      x: (p.x * 0.5 + 0.5) * cssW,
      y: (-p.y * 0.5 + 0.5) * cssH,
      visible: p.z > -1 && p.z < 1 && p.x > -1.2 && p.x < 1.2 && p.y > -1.2 && p.y < 1.2,
    };
  }

  private boatHeading(b: BoatPublic): number {
    const a = this.projectCanvas(b.x, b.y);
    const c = this.projectCanvas(b.x + Math.cos(b.heading) * 4, b.y + Math.sin(b.heading) * 4);
    return Math.atan2(c.y - a.y, c.x - a.x);
  }

  private intersectTerrain(origin: THREE.Vector3, dir: THREE.Vector3): { x: number; y: number } | null {
    const hit = rayAabb(origin, dir, 0, -4, 0, MAP_W, HEIGHT_SCALE + 8, MAP_H);
    if (!hit) return null;
    const dt = (hit.t1 - hit.t0) / RAY_STEPS;
    let prevT = hit.t0;
    let prevY = origin.y + dir.y * prevT;
    let prevH = sampleHeight(this.height, origin.x + dir.x * prevT, origin.z + dir.z * prevT);
    if (prevY <= prevH) {
      return { x: origin.x + dir.x * prevT, y: origin.z + dir.z * prevT };
    }
    for (let i = 1; i <= RAY_STEPS; i++) {
      const t = hit.t0 + dt * i;
      const x = origin.x + dir.x * t;
      const y = origin.y + dir.y * t;
      const z = origin.z + dir.z * t;
      const h = sampleHeight(this.height, x, z);
      if (y <= h) {
        let lo = prevT;
        let hi = t;
        for (let k = 0; k < 8; k++) {
          const mid = (lo + hi) * 0.5;
          const my = origin.y + dir.y * mid;
          const mh = sampleHeight(this.height, origin.x + dir.x * mid, origin.z + dir.z * mid);
          if (my <= mh) hi = mid;
          else lo = mid;
        }
        return { x: origin.x + dir.x * hi, y: origin.z + dir.z * hi };
      }
      prevT = t;
      prevY = y;
      prevH = h;
    }
    return null;
  }
}

function rayAabb(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): { t0: number; t1: number } | null {
  let tmin = 0;
  let tmax = 1e8;
  const axes: Array<[number, number, number, number]> = [
    [origin.x, dir.x, minX, maxX],
    [origin.y, dir.y, minY, maxY],
    [origin.z, dir.z, minZ, maxZ],
  ];
  for (const [o, d, mn, mx] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < mn || o > mx) return null;
      continue;
    }
    let t0 = (mn - o) / d;
    let t1 = (mx - o) / d;
    if (t0 > t1) {
      const tmp = t0;
      t0 = t1;
      t1 = tmp;
    }
    tmin = Math.max(tmin, t0);
    tmax = Math.min(tmax, t1);
    if (tmin > tmax) return null;
  }
  return { t0: tmin, t1: tmax };
}
