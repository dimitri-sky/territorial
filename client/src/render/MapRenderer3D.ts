import {
  ACESFilmicToneMapping,
  AmbientLight,
  Color,
  DataTexture,
  DirectionalLight,
  Fog,
  Scene,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector3,
  WebGLRenderer,
} from "three";
import { MAP_H, MAP_W, WATER_ID, decodeOwnedRuns } from "@worldclaim/shared";
import type { BoatPublic, PlayerPublic, SpawnPick } from "@worldclaim/shared";
import { BoatFleet3D } from "./BoatFleet3D.ts";
import { Camera3D } from "./Camera3D.ts";
import { Overlay2D } from "./Overlay2D.ts";
import { Sky, type LightingMode } from "./Sky.ts";
import { TerrainMesh } from "./TerrainMesh.ts";
import { TerritoryLayer } from "./TerritoryLayer.ts";
import { Water } from "./Water.ts";
import { WATER_LEVEL, heightAt, proceduralHeight, scalarTexture } from "./world3d.ts";

export class MapRenderer3D {
  readonly canvas: HTMLCanvasElement;
  readonly owners = new Uint16Array(MAP_W * MAP_H);
  readonly camera = new Camera3D();
  dragging = false;
  lastX = 0;
  lastY = 0;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly fog = new Fog(0x8eb4d2, 2100, 5600);
  private readonly clearColor = new Color(0x6ea0c8);
  private land = new Uint8Array(MAP_W * MAP_H);
  private height = new Uint8Array(MAP_W * MAP_H);
  private territory: TerritoryLayer | null = null;
  private terrain: TerrainMesh | null = null;
  private water: Water | null = null;
  private sky: Sky | null = null;
  private boatFleet: BoatFleet3D | null = null;
  private overlay: Overlay2D | null = null;
  private heightTexture: DataTexture | null = null;
  private landTexture: DataTexture | null = null;
  private albedoTexture: Texture | null = null;
  private readonly ambientLight = new AmbientLight(0x9bb2d0, 1.1);
  private readonly sunLight = new DirectionalLight(0xffe3ba, 2.2);
  private lightingMode: LightingMode = "auto";
  private startedAt = performance.now();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext("webgl2", {
      alpha: false,
      antialias: true,
      depth: true,
      powerPreference: "high-performance",
    });
    if (!context) throw new Error("WebGL2 is unavailable");
    this.renderer = new WebGLRenderer({ canvas, context, antialias: true, alpha: false });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.fog = this.fog;
    const savedMode = localStorage.getItem("t2.lighting");
    if (savedMode === "day" || savedMode === "night" || savedMode === "auto") this.lightingMode = savedMode;
  }

  async load(): Promise<void> {
    const [landResponse, heightResponse, albedo, water, boatFleet] = await Promise.all([
      fetch("/assets/world-land.bin"),
      fetch("/assets/world-height.bin").catch(() => null),
      new TextureLoader().loadAsync("/assets/world.png"),
      Water.create(),
      loadBoats(),
    ]);
    if (!landResponse.ok) throw new Error("World land asset is unavailable");
    const landBuffer = await landResponse.arrayBuffer();
    if (landBuffer.byteLength !== MAP_W * MAP_H) throw new Error("World land asset has an unexpected size");

    this.land = new Uint8Array(landBuffer);
    const heightBuffer = heightResponse?.ok ? await heightResponse.arrayBuffer() : null;
    if (heightBuffer?.byteLength === MAP_W * MAP_H) {
      this.height = new Uint8Array(heightBuffer);
    } else {
      console.warn("World elevation is unavailable; using deterministic procedural relief.");
      this.height = new Uint8Array(proceduralHeight(this.land));
    }
    const gpuLand = Uint8Array.from(this.land, (value) => value ? 255 : 0);
    this.landTexture = scalarTexture(gpuLand);
    this.heightTexture = scalarTexture(this.height, MAP_W, MAP_H, true);
    this.albedoTexture = albedo;
    this.territory = new TerritoryLayer(this.renderer, this.owners);
    this.terrain = new TerrainMesh(this.heightTexture, this.landTexture, albedo, this.territory);
    this.water = water;
    this.sky = new Sky();
    this.boatFleet = boatFleet;
    this.overlay = new Overlay2D(this.canvas, this.camera, this.height);

    this.scene.add(this.sky.sky);
    this.scene.add(this.water.mesh);
    this.scene.add(this.terrain.group);
    this.scene.add(this.boatFleet.group);
    this.scene.add(this.ambientLight);
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.resize();
    this.fit();
    this.startedAt = performance.now();
  }

  fit(): void {
    this.camera.fit();
  }

  resize(): void {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.camera.resize(width, height);
    this.overlay?.resize(width, height, dpr);
  }

  applyOwned(owned: number[], players: PlayerPublic[]): void {
    decodeOwnedRuns(owned, this.land, this.owners);
    this.territory?.updatePalette(players);
    this.territory?.fullUpload();
  }

  applyDeltas(deltas: number[], players: PlayerPublic[]): void {
    this.territory?.updatePalette(players);
    if (this.territory) {
      this.territory.applyDeltas(deltas);
      return;
    }
    for (let i = 0; i < deltas.length; i += 2) this.owners[deltas[i]] = deltas[i + 1];
  }

  rebuildOverlay(players: PlayerPublic[]): void {
    this.territory?.updatePalette(players);
    this.territory?.fullUpload();
  }

  screenToMap(sx: number, sy: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const ray = this.camera.rayFor(sx - rect.left, sy - rect.top);
    if (ray.direction.y >= -0.0001) return { x: -1, y: -1 };
    const maxDistance = (ray.origin.y - WATER_LEVEL + 8) / -ray.direction.y;
    const steps = 144;
    let previous = 0;
    const point = new Vector3();
    for (let step = 1; step <= steps; step++) {
      const distance = maxDistance * step / steps;
      ray.at(distance, point);
      if (point.x < 0 || point.z < 0 || point.x >= MAP_W || point.z >= MAP_H) {
        previous = distance;
        continue;
      }
      const surface = this.surfaceHeight(point.x, point.z);
      if (point.y <= surface) {
        let low = previous;
        let high = distance;
        for (let pass = 0; pass < 10; pass++) {
          const middle = (low + high) / 2;
          ray.at(middle, point);
          if (point.y > this.surfaceHeight(point.x, point.z)) low = middle;
          else high = middle;
        }
        ray.at(high, point);
        return { x: point.x, y: point.z };
      }
      previous = distance;
    }
    return { x: -1, y: -1 };
  }

  mapToScreen(x: number, y: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const point = this.camera.project(x, this.surfaceHeight(x, y) + 8, y);
    return { x: rect.left + point.x, y: rect.top + point.y };
  }

  draw(players: PlayerPublic[], boats: BoatPublic[], you: number, picks: SpawnPick[] = []): void {
    if (!this.terrain || !this.water || !this.sky) return;
    const elapsed = (performance.now() - this.startedAt) / 1000;
    this.camera.update();
    const lighting = this.sky.update(elapsed, this.camera.camera, this.lightingMode);
    this.terrain.update(elapsed, lighting.sunDirection, lighting.sunColor, lighting.ambient, lighting.fogColor);
    this.water.update(
      elapsed,
      lighting.sunDirection,
      lighting.sunColor,
      lighting.daylight,
      this.camera.camera.position,
      lighting.fogColor,
    );
    this.boatFleet?.update(boats, players, elapsed, this.camera);
    this.ambientLight.color.setRGB(lighting.ambient.x, lighting.ambient.y, lighting.ambient.z);
    this.ambientLight.intensity = 0.85 + lighting.daylight * 0.55;
    this.sunLight.color.setRGB(lighting.sunColor.x, lighting.sunColor.y, lighting.sunColor.z);
    this.sunLight.intensity = 0.18 + lighting.daylight * 2.35;
    this.sunLight.position.copy(this.camera.target).addScaledVector(lighting.sunDirection, 1400);
    this.sunLight.target.position.copy(this.camera.target);
    this.clearColor.setRGB(lighting.fogColor.x, lighting.fogColor.y, lighting.fogColor.z);
    this.fog.color.copy(this.clearColor);
    this.renderer.toneMappingExposure = 0.72 + lighting.daylight * 0.28;
    this.renderer.setClearColor(this.clearColor, 1);
    this.renderer.render(this.scene, this.camera.camera);
    this.overlay?.draw(players, boats, you, picks);
  }

  hitBoat(mx: number, my: number, boats: BoatPublic[]): BoatPublic | null {
    let best: BoatPublic | null = null;
    let bestDistance = 16 * this.camera.worldUnitsPerPixel();
    for (const boat of boats) {
      const distance = Math.hypot(boat.x - mx, boat.y - my);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = boat;
      }
    }
    return best;
  }

  panByPixels(dx: number, dy: number): void {
    this.camera.panByPixels(dx, dy);
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    const rect = this.canvas.getBoundingClientRect();
    this.camera.zoomAt(sx - rect.left, sy - rect.top, factor);
  }

  orbitByPixels(dx: number, dy: number): void {
    this.camera.orbitByPixels(dx, dy);
  }

  toggleTopDown(): void {
    this.camera.toggleTopDown();
  }

  focusOn(x: number, y: number, zoom = 3.2): void {
    this.camera.focusOn(x, y, zoom);
  }

  lightingLabel(): string {
    return `Light: ${this.lightingMode[0].toUpperCase()}${this.lightingMode.slice(1)}`;
  }

  cycleLightingMode(): string {
    this.lightingMode = this.lightingMode === "auto"
      ? "day"
      : this.lightingMode === "day"
        ? "night"
        : "auto";
    localStorage.setItem("t2.lighting", this.lightingMode);
    return this.lightingLabel();
  }

  dispose(): void {
    this.overlay?.dispose();
    this.boatFleet?.dispose();
    this.terrain?.dispose();
    this.water?.dispose();
    this.sky?.dispose();
    this.territory?.dispose();
    this.heightTexture?.dispose();
    this.landTexture?.dispose();
    this.albedoTexture?.dispose();
    this.renderer.dispose();
  }

  private surfaceHeight(x: number, y: number): number {
    const ix = Math.max(0, Math.min(MAP_W - 1, Math.floor(x)));
    const iy = Math.max(0, Math.min(MAP_H - 1, Math.floor(y)));
    return this.land[iy * MAP_W + ix] ? heightAt(this.height, x, y) : WATER_LEVEL;
  }
}

async function loadBoats(): Promise<BoatFleet3D> {
  const fleet = new BoatFleet3D();
  await fleet.load();
  return fleet;
}

export function supportsWebGL2(): boolean {
  try {
    const probe = document.createElement("canvas");
    return Boolean(probe.getContext("webgl2"));
  } catch {
    return false;
  }
}

export { WATER_ID };
