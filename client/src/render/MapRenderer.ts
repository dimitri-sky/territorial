import type { BoatPublic, PlayerPublic, SpawnPick } from "@worldclaim/shared";
import { MapRenderer2D } from "./MapRenderer2D.ts";
import { MapRenderer3D } from "./MapRenderer3D.ts";

/**
 * What InGame is allowed to rely on. The 2D and 3D renderers both satisfy it, which
 * is what lets the whole world become 3D without touching main.ts.
 */
interface RendererImpl {
  readonly canvas: HTMLCanvasElement;
  readonly owners: Uint16Array;
  readonly scale: number;
  dragging: boolean;
  orbiting: boolean;
  lastX: number;
  lastY: number;
  load(): Promise<void>;
  reset(): void;
  fit(): void;
  resize(): void;
  applyOwned(owned: number[], players: PlayerPublic[]): void;
  applyDeltas(deltas: number[], players: PlayerPublic[]): void;
  rebuildOverlay(players: PlayerPublic[]): void;
  screenToMap(sx: number, sy: number): { x: number; y: number };
  mapToScreen(x: number, y: number): { x: number; y: number };
  draw(players: PlayerPublic[], boats: BoatPublic[], you: number, picks?: SpawnPick[]): void;
  hitBoat(mx: number, my: number, boats: BoatPublic[]): BoatPublic | null;
  panByPixels(dx: number, dy: number): void;
  orbitByPixels(dx: number, dy: number): void;
  zoomAt(sx: number, sy: number, factor: number): void;
  focusOn(x: number, y: number, scale: number): void;
  snapTopDown(): void;
}

/**
 * A WebGL context and a half-million-vertex terrain outlive any single match, so the
 * implementation is bound to the canvas rather than rebuilt for every new InGame.
 */
const byCanvas = new WeakMap<HTMLCanvasElement, RendererImpl>();

function wants2D(): boolean {
  return new URLSearchParams(window.location.search).get("render") === "2d";
}

/** Probed on a throwaway canvas: the first getContext call fixes the real one's mode. */
function hasWebGL2(): boolean {
  try {
    return Boolean(document.createElement("canvas").getContext("webgl2"));
  } catch {
    return false;
  }
}

/**
 * A canvas is locked to the first context type it hands out, so a canvas the 3D
 * renderer already touched can never return a 2D context. Falling back therefore
 * needs a clean element, plus removal of the label overlay the 3D attempt may have
 * inserted as a sibling before it failed.
 */
function replaceCanvas(canvas: HTMLCanvasElement): HTMLCanvasElement {
  canvas.parentElement?.querySelector("canvas.map-overlay")?.remove();
  const fresh = document.createElement("canvas");
  fresh.className = canvas.className;
  canvas.replaceWith(fresh);
  return fresh;
}

function pickImpl(canvas: HTMLCanvasElement): RendererImpl {
  const cached = byCanvas.get(canvas);
  if (cached) return cached;
  let impl: RendererImpl;
  if (wants2D() || !hasWebGL2()) {
    impl = new MapRenderer2D(canvas);
  } else {
    try {
      impl = new MapRenderer3D(canvas);
    } catch (err) {
      console.warn("3D renderer unavailable, falling back to the flat map.", err);
      impl = new MapRenderer2D(replaceCanvas(canvas));
    }
  }
  // Keyed under the canvas the caller holds as well as the one in use, so a later
  // match reusing the original element still finds the renderer it already built.
  byCanvas.set(canvas, impl);
  byCanvas.set(impl.canvas, impl);
  return impl;
}

/**
 * Facade over the renderer implementations. The public surface is the one InGame and
 * main.ts already used, plus the camera verbs that replaced direct `ox`/`oy`/`scale`
 * mutation.
 */
export class MapRenderer {
  private readonly impl: RendererImpl;

  constructor(canvas: HTMLCanvasElement) {
    this.impl = pickImpl(canvas);
    this.impl.reset();
  }

  get canvas(): HTMLCanvasElement {
    return this.impl.canvas;
  }

  get owners(): Uint16Array {
    return this.impl.owners;
  }

  get scale(): number {
    return this.impl.scale;
  }

  get dragging(): boolean {
    return this.impl.dragging;
  }

  set dragging(v: boolean) {
    this.impl.dragging = v;
  }

  get orbiting(): boolean {
    return this.impl.orbiting;
  }

  set orbiting(v: boolean) {
    this.impl.orbiting = v;
  }

  get lastX(): number {
    return this.impl.lastX;
  }

  set lastX(v: number) {
    this.impl.lastX = v;
  }

  get lastY(): number {
    return this.impl.lastY;
  }

  set lastY(v: number) {
    this.impl.lastY = v;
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

  orbitByPixels(dx: number, dy: number): void {
    this.impl.orbitByPixels(dx, dy);
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    this.impl.zoomAt(sx, sy, factor);
  }

  focusOn(x: number, y: number, scale: number): void {
    this.impl.focusOn(x, y, scale);
  }

  snapTopDown(): void {
    this.impl.snapTopDown();
  }
}
