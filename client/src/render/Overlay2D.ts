import { hexColor } from "@worldclaim/shared";
import type { BoatPublic, PlayerPublic, SpawnPick } from "@worldclaim/shared";

export type ProjectFn = (mapX: number, mapY: number) => { x: number; y: number; visible: boolean };

export class Overlay2D {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "map-overlay";
    parent.append(this.canvas);
    const ctx = this.canvas.getContext("2d", { alpha: true });
    if (!ctx) throw new Error("overlay canvas");
    this.ctx = ctx;
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.canvas.width = Math.floor(cssW * dpr);
    this.canvas.height = Math.floor(cssH * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw(
    players: PlayerPublic[],
    boats: BoatPublic[],
    you: number,
    picks: SpawnPick[],
    project: ProjectFn,
    headingAt: (b: BoatPublic) => number,
    scale: number,
  ): void {
    const ctx = this.ctx;
    const cssW = this.canvas.clientWidth;
    const cssH = this.canvas.clientHeight;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const dpr = this.canvas.width / Math.max(cssW, 1);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawSpawnPicks(ctx, picks, players, you, project, scale);
    this.drawLabels(ctx, players, you, project, scale);
    this.drawBoats(ctx, boats, players, project, headingAt, scale);
  }

  private drawSpawnPicks(
    ctx: CanvasRenderingContext2D,
    picks: SpawnPick[],
    players: PlayerPublic[],
    you: number,
    project: ProjectFn,
    scale: number,
  ): void {
    if (!picks.length) return;
    const byId = new Map(players.map((p) => [p.id, p]));
    for (const pick of picks) {
      const p = byId.get(pick.playerId);
      const color = p ? hexColor(p.color) : "#fff";
      const mine = pick.playerId === you;
      const s = project(pick.x + 0.5, pick.y + 0.5);
      if (!s.visible) continue;
      const r = Math.max((mine ? 9 : 7) * Math.min(scale, 2.4), 5);
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = mine ? 2.4 : 1.6;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.28;
      ctx.fill();
      ctx.globalAlpha = 1;
      const font = Math.max(11, 4);
      ctx.font = `600 ${font}px Inter, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(0,0,0,0.7)";
      ctx.fillStyle = "#fff";
      const label = p ? (mine ? `${p.name} (you)` : p.name) : "Nation";
      ctx.strokeText(label, s.x, s.y - r - 4);
      ctx.fillText(label, s.x, s.y - r - 4);
    }
  }

  private drawLabels(
    ctx: CanvasRenderingContext2D,
    players: PlayerPublic[],
    you: number,
    project: ProjectFn,
    scale: number,
  ): void {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const font = Math.max(10, Math.min(16, 10 * Math.min(scale, 1.6)));
    for (const p of players) {
      if (!p.alive || p.pixels < 20) continue;
      const s = project(p.cx, p.cy);
      if (!s.visible) continue;
      ctx.font = `600 ${font}px Inter, sans-serif`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(0,0,0,0.65)";
      ctx.fillStyle = p.isLeaver ? "#c5c5c5" : "#fff";
      const name = p.id === you ? `${p.name} (you)` : p.name;
      ctx.strokeText(name, s.x, s.y - font * 0.9);
      ctx.fillText(name, s.x, s.y - font * 0.9);
      const bal = formatShort(p.balance);
      ctx.fillStyle = p.balance >= p.pixels * 100 ? "#ff8b8b" : "#fff";
      ctx.strokeText(bal, s.x, s.y + font * 0.55);
      ctx.fillText(bal, s.x, s.y + font * 0.55);
    }
  }

  private drawBoats(
    ctx: CanvasRenderingContext2D,
    boats: BoatPublic[],
    players: PlayerPublic[],
    project: ProjectFn,
    headingAt: (b: BoatPublic) => number,
    scale: number,
  ): void {
    const byId = new Map(players.map((p) => [p.id, p]));
    for (const b of boats) {
      const p = byId.get(b.ownerId);
      const s = project(b.x, b.y);
      if (!s.visible) continue;
      ctx.save();
      ctx.translate(s.x, s.y);
      const heading = headingAt(b);
      ctx.rotate(heading + Math.PI / 2);
      const size = Math.max(8 * Math.min(scale, 2.2), 5);
      ctx.fillStyle = p ? `#${p.color.toString(16).padStart(6, "0")}` : "#fff";
      ctx.strokeStyle = "#041018";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(0, -size);
      ctx.lineTo(size * 0.75, 0);
      ctx.lineTo(0, size * 0.55);
      ctx.lineTo(-size * 0.75, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.rotate(-(heading + Math.PI / 2));
      const font = Math.max(10, 9);
      ctx.font = `600 ${font}px Inter, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = "rgba(0,0,0,0.7)";
      ctx.fillStyle = "#fff";
      const cargo = formatShort(b.cargo);
      ctx.strokeText(cargo, 0, size * 0.7);
      ctx.fillText(cargo, 0, size * 0.7);
      ctx.restore();
    }
  }

  dispose(): void {
    this.canvas.remove();
  }
}

function formatShort(n: number): string {
  const v = Math.floor(n);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 10_000) return `${(v / 1000).toFixed(1)}k`;
  return String(v);
}
