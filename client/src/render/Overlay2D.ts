import { MathUtils } from "three";
import { hexColor } from "@worldclaim/shared";
import type { BoatPublic, PlayerPublic, SpawnPick } from "@worldclaim/shared";
import { Camera3D } from "./Camera3D.ts";
import { heightAt, WATER_LEVEL } from "./world3d.ts";

export class Overlay2D {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private dpr = 1;

  constructor(
    baseCanvas: HTMLCanvasElement,
    private readonly camera: Camera3D,
    private readonly height: Uint8Array,
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "map map-overlay";
    this.canvas.setAttribute("aria-hidden", "true");
    baseCanvas.insertAdjacentElement("afterend", this.canvas);
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("2D overlay unavailable");
    this.ctx = ctx;
  }

  resize(width: number, height: number, dpr: number): void {
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.floor(width * dpr));
    this.canvas.height = Math.max(1, Math.floor(height * dpr));
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
  }

  draw(players: PlayerPublic[], boats: BoatPublic[], you: number, picks: SpawnPick[]): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawSpawnPicks(picks, players, you, width, height);
    this.drawLabels(players, you, width, height);
    this.drawBoats(boats, players, width, height);
  }

  dispose(): void {
    this.canvas.remove();
  }

  private drawSpawnPicks(
    picks: SpawnPick[],
    players: PlayerPublic[],
    you: number,
    width: number,
    height: number,
  ): void {
    const byId = new Map(players.map((player) => [player.id, player]));
    for (const pick of picks) {
      const elevation = heightAt(this.height, pick.x, pick.y) + 5;
      const point = this.camera.project(pick.x + 0.5, elevation, pick.y + 0.5);
      if (!onScreen(point, width, height)) continue;
      const edge = this.camera.project(pick.x + 9.5, elevation, pick.y + 0.5);
      const radius = MathUtils.clamp(Math.abs(edge.x - point.x), 7, pick.playerId === you ? 18 : 14);
      const player = byId.get(pick.playerId);
      const color = player ? hexColor(player.color) : "#fff";
      this.ctx.beginPath();
      this.ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
      this.ctx.fillStyle = color;
      this.ctx.globalAlpha = 0.28;
      this.ctx.fill();
      this.ctx.globalAlpha = 1;
      this.ctx.strokeStyle = color;
      this.ctx.lineWidth = pick.playerId === you ? 2.4 : 1.6;
      this.ctx.stroke();
      this.drawText(
        player ? (pick.playerId === you ? `${player.name} (you)` : player.name) : "Nation",
        point.x,
        point.y - radius - 5,
        12,
        "#fff",
      );
    }
  }

  private drawLabels(players: PlayerPublic[], you: number, width: number, height: number): void {
    const zoom = MathUtils.clamp(1.3 / Math.sqrt(this.camera.worldUnitsPerPixel()), 0.74, 1.35);
    for (const player of players) {
      if (!player.alive || player.pixels < 20) continue;
      const elevation = heightAt(this.height, player.cx, player.cy) + 8;
      const point = this.camera.project(player.cx, elevation, player.cy);
      if (!onScreen(point, width, height)) continue;
      const font = 11 * zoom;
      const name = player.id === you ? `${player.name} (you)` : player.name;
      this.drawText(name, point.x, point.y - font * 0.55, font, player.isLeaver ? "#c5c5c5" : "#fff");
      const balanceColor = player.balance >= player.pixels * 100 ? "#ff8b8b" : "#fff";
      this.drawText(formatShort(player.balance), point.x, point.y + font * 0.72, font, balanceColor);
    }
  }

  private drawBoats(boats: BoatPublic[], _players: PlayerPublic[], width: number, height: number): void {
    for (const boat of boats) {
      const point = this.camera.project(boat.x, WATER_LEVEL + 14, boat.y);
      if (!onScreen(point, width, height)) continue;
      this.drawText(formatShort(boat.cargo), point.x, point.y + 9, 10, "#fff");
    }
  }

  private drawText(text: string, x: number, y: number, fontSize: number, color: string): void {
    this.ctx.font = `600 ${fontSize}px Inter, system-ui, sans-serif`;
    this.ctx.textAlign = "center";
    this.ctx.textBaseline = "middle";
    this.ctx.lineJoin = "round";
    this.ctx.lineWidth = 3;
    this.ctx.strokeStyle = "rgba(0,0,0,0.72)";
    this.ctx.fillStyle = color;
    this.ctx.strokeText(text, x, y);
    this.ctx.fillText(text, x, y);
  }
}

function onScreen(
  point: { x: number; y: number; visible: boolean },
  width: number,
  height: number,
): boolean {
  return point.visible && point.x > -120 && point.y > -60 && point.x < width + 120 && point.y < height + 60;
}

function formatShort(n: number): string {
  const value = Math.floor(n);
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 10_000) return `${(value / 1000).toFixed(1)}k`;
  return String(value);
}
