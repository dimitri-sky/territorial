import { hexColor } from "@worldclaim/shared";
import type { BoatPublic, PlayerPublic, SpawnPick } from "@worldclaim/shared";
import { clamp } from "./world3d.ts";

export type Projected = { x: number; y: number; scale: number; visible: boolean };
export type Projector = (mapX: number, mapY: number, out: Projected) => Projected;

function blank(): Projected {
  return { x: 0, y: 0, scale: 1, visible: false };
}

function formatShort(n: number): string {
  const v = Math.floor(n);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 10_000) return `${(v / 1000).toFixed(1)}k`;
  return String(v);
}

/**
 * Labels, boat markers and spawn picks stay 2D on a transparent canvas above the
 * WebGL one. They keep drawing in map coordinates; only the map-to-screen step and
 * the depth-based sizing are new.
 */
export class Overlay2D {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly a = blank();
  private readonly b = blank();

  constructor(host: HTMLCanvasElement) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "map-overlay";
    host.insertAdjacentElement("afterend", this.canvas);
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("overlay canvas");
    this.ctx = ctx;
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.canvas.width = Math.max(1, Math.floor(cssW * dpr));
    this.canvas.height = Math.max(1, Math.floor(cssH * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw(
    players: PlayerPublic[],
    boats: BoatPublic[],
    you: number,
    picks: SpawnPick[],
    project: Projector,
  ): void {
    const ctx = this.ctx;
    const dpr = this.canvas.width / Math.max(1, this.canvas.clientWidth);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawSpawnPicks(picks, players, you, project);
    this.drawLabels(players, you, project);
    this.drawBoats(boats, players, project);
  }

  private drawSpawnPicks(
    picks: SpawnPick[],
    players: PlayerPublic[],
    you: number,
    project: Projector,
  ): void {
    if (!picks.length) return;
    const ctx = this.ctx;
    const byId = new Map(players.map((p) => [p.id, p]));
    for (const pick of picks) {
      const s = project(pick.x + 0.5, pick.y + 0.5, this.a);
      if (!s.visible) continue;
      const p = byId.get(pick.playerId);
      const color = p ? hexColor(p.color) : "#fff";
      const mine = pick.playerId === you;
      const radius = clamp((mine ? 9 : 7) * s.scale, mine ? 9 : 7, 46);
      ctx.beginPath();
      ctx.arc(s.x, s.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = mine ? 2.4 : 1.6;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.28;
      ctx.fill();
      ctx.globalAlpha = 1;
      const font = clamp(4 * s.scale, 11, 30);
      ctx.font = `600 ${font}px IBM Plex Sans, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(0,0,0,0.7)";
      ctx.fillStyle = "#fff";
      const label = p ? (mine ? `${p.name} (you)` : p.name) : "Nation";
      ctx.strokeText(label, s.x, s.y - radius - 4);
      ctx.fillText(label, s.x, s.y - radius - 4);
    }
  }

  private drawLabels(players: PlayerPublic[], you: number, project: Projector): void {
    const ctx = this.ctx;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const p of players) {
      if (!p.alive || p.pixels < 20) continue;
      const s = project(p.cx, p.cy, this.a);
      if (!s.visible) continue;
      const font = clamp(4 * s.scale, 10, 30);
      ctx.font = `600 ${font}px IBM Plex Sans, sans-serif`;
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

  private drawBoats(boats: BoatPublic[], players: PlayerPublic[], project: Projector): void {
    const ctx = this.ctx;
    const byId = new Map(players.map((p) => [p.id, p]));
    for (const b of boats) {
      const s = project(b.x, b.y, this.a);
      if (!s.visible) continue;
      // Heading is projected through a second point so the marker still reads
      // correctly once the camera is orbited or tilted.
      const ahead = project(b.x + Math.cos(b.heading) * 6, b.y + Math.sin(b.heading) * 6, this.b);
      const dx = ahead.visible ? ahead.x - s.x : 0;
      const dy = ahead.visible ? ahead.y - s.y : -1;
      const angle = Math.atan2(dx, -dy);
      const p = byId.get(b.ownerId);
      const size = clamp(2.6 * s.scale, 8, 34);
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(angle);
      ctx.fillStyle = p ? hexColor(p.color) : "#fff";
      ctx.strokeStyle = "#041018";
      ctx.lineWidth = Math.max(0.9, size * 0.1);
      ctx.beginPath();
      ctx.moveTo(0, -size);
      ctx.lineTo(size * 0.75, 0);
      ctx.lineTo(0, size * 0.55);
      ctx.lineTo(-size * 0.75, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      const font = clamp(3.2 * s.scale, 9, 22);
      ctx.font = `600 ${font}px IBM Plex Sans, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = "rgba(0,0,0,0.7)";
      ctx.fillStyle = "#fff";
      const cargo = formatShort(b.cargo);
      ctx.strokeText(cargo, s.x, s.y + size * 0.75);
      ctx.fillText(cargo, s.x, s.y + size * 0.75);
    }
  }
}
