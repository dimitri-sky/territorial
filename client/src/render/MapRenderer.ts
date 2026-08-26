import { TICK_MS } from "@worldclaim/shared";
import type { BoatPublic, PlayerPublic, SpawnPick } from "@worldclaim/shared";
import { MapRenderer2D } from "./MapRenderer2D.ts";
import { MapRenderer3D } from "./MapRenderer3D.ts";

type Impl = MapRenderer2D | MapRenderer3D;

function prefer2D(): boolean {
  return new URLSearchParams(location.search).get("render") === "2d";
}

function webgl2Available(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!c.getContext("webgl2");
  } catch {
    return false;
  }
}

function createImpl(canvas: HTMLCanvasElement): Impl {
  if (!prefer2D() && webgl2Available()) {
    try {
      return new MapRenderer3D(canvas);
    } catch (err) {
      console.warn("WebGL renderer failed, falling back to 2D", err);
    }
  }
  return new MapRenderer2D(canvas);
}

export class MapRenderer {
  private impl: Impl;
  dragging = false;
  lastX = 0;
  lastY = 0;
  orbiting = false;

  constructor(canvas: HTMLCanvasElement) {
    this.impl = createImpl(canvas);
  }

  get canvas(): HTMLCanvasElement {
    return this.impl.canvas;
  }
  get owners(): Uint16Array {
    return this.impl.owners;
  }
  get land(): Uint8Array {
    return this.impl.land;
  }
  get w(): number {
    return this.impl.w;
  }
  get h(): number {
    return this.impl.h;
  }
  get scale(): number {
    return this.impl.scale;
  }
  set scale(v: number) {
    this.impl.scale = v;
  }
  get ox(): number {
    return this.impl.ox;
  }
  set ox(v: number) {
    this.impl.ox = v;
  }
  get oy(): number {
    return this.impl.oy;
  }
  set oy(v: number) {
    this.impl.oy = v;
  }

  load(): Promise<void> {
    return this.impl.load();
  }
  fit(): void {
    this.impl.fit();
  }
  resize(): void {
    this.impl.resize();
  }
  applyOwned(owned: number[], players: PlayerPublic[]): void {
    this.impl.applyOwned(owned, players);
  }
  applyDeltas(deltas: number[], players: PlayerPublic[]): void {
    this.impl.applyDeltas(deltas, players);
  }
  rebuildOverlay(players: PlayerPublic[]): void {
    this.impl.rebuildOverlay(players);
  }
  screenToMap(sx: number, sy: number): { x: number; y: number } {
    return this.impl.screenToMap(sx, sy);
  }
  mapToScreen(x: number, y: number): { x: number; y: number } {
    return this.impl.mapToScreen(x, y);
  }
  draw(players: PlayerPublic[], boats: BoatPublic[], you: number, picks: SpawnPick[] = []): void {
    this.impl.draw(players, boats, you, picks);
  }
  hitBoat(mx: number, my: number, boats: BoatPublic[]): BoatPublic | null {
    return this.impl.hitBoat(mx, my, boats);
  }
  panByPixels(dx: number, dy: number): void {
    this.impl.panByPixels(dx, dy);
  }
  zoomAt(sx: number, sy: number, factor: number): void {
    this.impl.zoomAt(sx, sy, factor);
  }
  focusOn(x: number, y: number, scale: number): void {
    this.impl.focusOn(x, y, scale);
  }
  orbitByPixels(dx: number, dy: number): void {
    this.impl.orbitByPixels(dx, dy);
  }
  snapTopDown(): void {
    this.impl.snapTopDown();
  }
  dispose(): void {
    this.impl.dispose();
  }
}

export { TICK_MS };
