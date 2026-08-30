import { MAP_H, MAP_W, TICK_MS, UNOWNED_ID, WATER_ID, decodeOwnedRuns, hexColor, rgb } from "@worldclaim/shared";
import type { BoatPublic, PlayerPublic, SpawnPick } from "@worldclaim/shared";
import { MapRenderer3D, supportsWebGL2 } from "./MapRenderer3D.ts";

export class MapRenderer2D {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  overlay = new ImageData(MAP_W, MAP_H);
  land = new Uint8Array(MAP_W * MAP_H);
  owners: Uint16Array = new Uint16Array(MAP_W * MAP_H);
  base: HTMLImageElement | null = null;
  scale = 0.7;
  ox = 0;
  oy = 0;
  dragging = false;
  lastX = 0;
  lastY = 0;
  w = MAP_W;
  h = MAP_H;
  overlayDirty = true;
  private overlayCanvas: HTMLCanvasElement | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("canvas");
    this.ctx = ctx;
  }

  async load(): Promise<void> {
    const [bin, img] = await Promise.all([
      fetch("/assets/world-land.bin").then((r) => r.arrayBuffer()),
      new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = "/assets/world.png";
      }),
    ]);
    this.land = new Uint8Array(bin);
    this.base = img;
    this.fit();
    this.rebuildOverlay([]);
  }

  fit(): void {
    const { width, height } = this.canvas;
    this.scale = Math.min(width / this.w, height / this.h) * 0.98;
    this.ox = (width - this.w * this.scale) / 2;
    this.oy = (height - this.h * this.scale) / 2;
  }

  resize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.floor(this.canvas.clientWidth * dpr);
    this.canvas.height = Math.floor(this.canvas.clientHeight * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.fit();
  }

  applyOwned(owned: number[], players: PlayerPublic[]): void {
    decodeOwnedRuns(owned, this.land, this.owners);
    this.rebuildOverlay(players);
  }

  applyDeltas(deltas: number[], players: PlayerPublic[]): void {
    const data = this.overlay.data;
    const byId = new Map(players.map((p) => [p.id, p]));
    const repaint = new Set<number>();
    for (let i = 0; i < deltas.length; i += 2) {
      const index = deltas[i];
      this.owners[index] = deltas[i + 1];
      repaint.add(index);
      for (const n of this.neighborIndices(index)) repaint.add(n);
    }
    for (const index of repaint) this.paintPixel(data, index, this.owners[index], byId);
    this.overlayDirty = true;
  }

  rebuildOverlay(players: PlayerPublic[]): void {
    const data = this.overlay.data;
    const byId = new Map(players.map((p) => [p.id, p]));
    for (let i = 0; i < this.land.length; i++) {
      this.paintPixel(data, i, this.owners[i], byId);
    }
    this.overlayDirty = true;
  }

  neighborIndices(index: number): number[] {
    const x = index % this.w;
    const y = (index / this.w) | 0;
    const out: number[] = [];
    if (x > 0) out.push(index - 1);
    if (x < this.w - 1) out.push(index + 1);
    if (y > 0) out.push(index - this.w);
    if (y < this.h - 1) out.push(index + this.w);
    return out;
  }

  isBorderPixel(index: number, owner: number): boolean {
    for (const n of this.neighborIndices(index)) {
      if (!this.land[n] || this.owners[n] !== owner) return true;
    }
    const x = index % this.w;
    const y = (index / this.w) | 0;
    return x === 0 || y === 0 || x === this.w - 1 || y === this.h - 1;
  }

  paintPixel(
    data: Uint8ClampedArray,
    index: number,
    owner: number,
    byId: Map<number, PlayerPublic>,
  ): void {
    const o = index * 4;
    if (!this.land[index] || owner === WATER_ID) {
      data[o + 3] = 0;
      return;
    }
    if (owner === UNOWNED_ID || owner === 0) {
      data[o] = 168;
      data[o + 1] = 158;
      data[o + 2] = 138;
      data[o + 3] = 70;
      return;
    }
    const p = byId.get(owner);
    const { r, g, b } = rgb(p?.color ?? 0x888888);
    const border = this.isBorderPixel(index, owner);
    if (border) {
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 245;
    } else {
      data[o] = r + (255 - r) * 0.48;
      data[o + 1] = g + (255 - g) * 0.48;
      data[o + 2] = b + (255 - b) * 0.48;
      data[o + 3] = 155;
    }
  }

  screenToMap(sx: number, sy: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const x = (sx - rect.left - this.ox) / this.scale;
    const y = (sy - rect.top - this.oy) / this.scale;
    return { x, y };
  }

  mapToScreen(x: number, y: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: rect.left + this.ox + x * this.scale,
      y: rect.top + this.oy + y * this.scale,
    };
  }

  draw(players: PlayerPublic[], boats: BoatPublic[], you: number, picks: SpawnPick[] = []): void {
    const ctx = this.ctx;
    const cssW = this.canvas.clientWidth;
    const cssH = this.canvas.clientHeight;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const dpr = this.canvas.width / cssW;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0b1c2c";
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.save();
    ctx.translate(this.ox, this.oy);
    ctx.scale(this.scale, this.scale);
    ctx.imageSmoothingEnabled = this.scale < 1.4;
    if (this.base) ctx.drawImage(this.base, 0, 0, this.w, this.h);
    ctx.restore();
    this.blitOverlay();
    ctx.save();
    ctx.translate(this.ox, this.oy);
    ctx.scale(this.scale, this.scale);
    this.drawSpawnPicks(ctx, picks, players, you);
    this.drawLabels(ctx, players, you);
    this.drawBoats(ctx, boats, players);
    ctx.restore();
  }

  blitOverlay(): void {
    if (!this.overlayCanvas) {
      this.overlayCanvas = document.createElement("canvas");
      this.overlayCanvas.width = this.w;
      this.overlayCanvas.height = this.h;
    }
    if (this.overlayDirty) {
      const octx = this.overlayCanvas.getContext("2d")!;
      octx.putImageData(this.overlay, 0, 0);
      this.overlayDirty = false;
    }
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(this.ox, this.oy);
    ctx.scale(this.scale, this.scale);
    ctx.imageSmoothingEnabled = this.scale < 1.2;
    ctx.drawImage(this.overlayCanvas, 0, 0);
    ctx.restore();
  }

  drawSpawnPicks(ctx: CanvasRenderingContext2D, picks: SpawnPick[], players: PlayerPublic[], you: number): void {
    if (!picks.length) return;
    const byId = new Map(players.map((p) => [p.id, p]));
    for (const pick of picks) {
      const p = byId.get(pick.playerId);
      const color = p ? hexColor(p.color) : "#fff";
      const mine = pick.playerId === you;
      ctx.beginPath();
      ctx.arc(pick.x + 0.5, pick.y + 0.5, mine ? 9 : 7, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = (mine ? 2.4 : 1.6) / this.scale;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.28;
      ctx.fill();
      ctx.globalAlpha = 1;
      const font = Math.max(11 / this.scale, 4);
      ctx.font = `600 ${font}px IBM Plex Sans, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.lineWidth = 3 / this.scale;
      ctx.strokeStyle = "rgba(0,0,0,0.7)";
      ctx.fillStyle = "#fff";
      const label = p ? (mine ? `${p.name} (you)` : p.name) : "Nation";
      ctx.strokeText(label, pick.x + 0.5, pick.y - 8);
      ctx.fillText(label, pick.x + 0.5, pick.y - 8);
    }
  }

  drawLabels(ctx: CanvasRenderingContext2D, players: PlayerPublic[], you: number): void {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const p of players) {
      if (!p.alive || p.pixels < 20) continue;
      const font = Math.max(10 / this.scale, 4);
      ctx.font = `600 ${font}px IBM Plex Sans, sans-serif`;
      ctx.lineWidth = 3 / this.scale;
      ctx.strokeStyle = "rgba(0,0,0,0.65)";
      ctx.fillStyle = p.isLeaver ? "#c5c5c5" : "#fff";
      const name = p.id === you ? `${p.name} (you)` : p.name;
      ctx.strokeText(name, p.cx, p.cy - font * 0.9);
      ctx.fillText(name, p.cx, p.cy - font * 0.9);
      const bal = formatShort(p.balance);
      ctx.fillStyle = p.balance >= p.pixels * 100 ? "#ff8b8b" : "#fff";
      ctx.strokeText(bal, p.cx, p.cy + font * 0.55);
      ctx.fillText(bal, p.cx, p.cy + font * 0.55);
    }
  }

  drawBoats(ctx: CanvasRenderingContext2D, boats: BoatPublic[], players: PlayerPublic[]): void {
    const byId = new Map(players.map((p) => [p.id, p]));
    for (const b of boats) {
      const p = byId.get(b.ownerId);
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.heading + Math.PI / 2);
      const s = Math.max(8 / this.scale, 2.6);
      ctx.fillStyle = p ? `#${p.color.toString(16).padStart(6, "0")}` : "#fff";
      ctx.strokeStyle = "#041018";
      ctx.lineWidth = Math.max(0.8 / this.scale, 0.35);
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(s * 0.75, 0);
      ctx.lineTo(0, s * 0.55);
      ctx.lineTo(-s * 0.75, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.rotate(-(b.heading + Math.PI / 2));
      const font = Math.max(9 / this.scale, 3.2);
      ctx.font = `600 ${font}px IBM Plex Sans, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.lineWidth = 2.4 / this.scale;
      ctx.strokeStyle = "rgba(0,0,0,0.7)";
      ctx.fillStyle = "#fff";
      const cargo = formatShort(b.cargo);
      ctx.strokeText(cargo, 0, s * 0.7);
      ctx.fillText(cargo, 0, s * 0.7);
      ctx.restore();
    }
  }

  hitBoat(mx: number, my: number, boats: BoatPublic[]): BoatPublic | null {
    let best: BoatPublic | null = null;
    let bestD = 16 / this.scale;
    for (const b of boats) {
      const d = Math.hypot(b.x - mx, b.y - my);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  panByPixels(dx: number, dy: number): void {
    this.ox += dx;
    this.oy += dy;
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    const { x, y } = this.screenToMap(sx, sy);
    const next = Math.min(12, Math.max(0.25, this.scale * factor));
    const rect = this.canvas.getBoundingClientRect();
    this.scale = next;
    this.ox = sx - rect.left - x * next;
    this.oy = sy - rect.top - y * next;
  }

  orbitByPixels(_dx: number, _dy: number): void {
    // The classic renderer is always top-down.
  }

  toggleTopDown(): void {
    // The classic renderer is already top-down.
  }

  focusOn(x: number, y: number, zoom = 3.2): void {
    this.scale = zoom;
    this.ox = this.canvas.clientWidth / 2 - x * zoom;
    this.oy = this.canvas.clientHeight / 2 - y * zoom;
  }

  lightingLabel(): string {
    return "Light: Classic";
  }

  cycleLightingMode(): string {
    return this.lightingLabel();
  }

  dispose(): void {
    // Canvas 2D resources are owned by the browser.
  }
}

function formatShort(n: number): string {
  const v = Math.floor(n);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 10_000) return `${(v / 1000).toFixed(1)}k`;
  return String(v);
}

type RendererBackend = MapRenderer2D | MapRenderer3D;

export class MapRenderer {
  private readonly backend: RendererBackend;

  constructor(canvas: HTMLCanvasElement) {
    const force2D = new URLSearchParams(location.search).get("render") === "2d";
    if (!force2D && supportsWebGL2()) {
      try {
        this.backend = new MapRenderer3D(canvas);
        return;
      } catch (error) {
        console.warn("3D renderer initialization failed; using the classic renderer.", error);
        const replacement = canvas.cloneNode(false) as HTMLCanvasElement;
        replacement.className = canvas.className;
        canvas.replaceWith(replacement);
        this.backend = new MapRenderer2D(replacement);
        return;
      }
    }
    this.backend = new MapRenderer2D(canvas);
  }

  get canvas(): HTMLCanvasElement {
    return this.backend.canvas;
  }

  get owners(): Uint16Array {
    return this.backend.owners;
  }

  get dragging(): boolean {
    return this.backend.dragging;
  }

  set dragging(value: boolean) {
    this.backend.dragging = value;
  }

  get lastX(): number {
    return this.backend.lastX;
  }

  set lastX(value: number) {
    this.backend.lastX = value;
  }

  get lastY(): number {
    return this.backend.lastY;
  }

  set lastY(value: number) {
    this.backend.lastY = value;
  }

  load(): Promise<void> {
    return this.backend.load();
  }

  fit(): void {
    this.backend.fit();
  }

  resize(): void {
    this.backend.resize();
  }

  applyOwned(owned: number[], players: PlayerPublic[]): void {
    this.backend.applyOwned(owned, players);
  }

  applyDeltas(deltas: number[], players: PlayerPublic[]): void {
    this.backend.applyDeltas(deltas, players);
  }

  rebuildOverlay(players: PlayerPublic[]): void {
    this.backend.rebuildOverlay(players);
  }

  screenToMap(sx: number, sy: number): { x: number; y: number } {
    return this.backend.screenToMap(sx, sy);
  }

  mapToScreen(x: number, y: number): { x: number; y: number } {
    return this.backend.mapToScreen(x, y);
  }

  draw(players: PlayerPublic[], boats: BoatPublic[], you: number, picks: SpawnPick[] = []): void {
    this.backend.draw(players, boats, you, picks);
  }

  hitBoat(mx: number, my: number, boats: BoatPublic[]): BoatPublic | null {
    return this.backend.hitBoat(mx, my, boats);
  }

  panByPixels(dx: number, dy: number): void {
    this.backend.panByPixels(dx, dy);
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    this.backend.zoomAt(sx, sy, factor);
  }

  orbitByPixels(dx: number, dy: number): void {
    this.backend.orbitByPixels(dx, dy);
  }

  toggleTopDown(): void {
    this.backend.toggleTopDown();
  }

  focusOn(x: number, y: number, zoom = 3.2): void {
    this.backend.focusOn(x, y, zoom);
  }

  lightingLabel(): string {
    return this.backend.lightingLabel();
  }

  cycleLightingMode(): string {
    return this.backend.cycleLightingMode();
  }

  dispose(): void {
    this.backend.dispose();
  }
}

export { TICK_MS };
