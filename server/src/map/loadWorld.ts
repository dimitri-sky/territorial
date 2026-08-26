import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAP_H, MAP_W, WATER_ID } from "@worldclaim/shared";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export function loadWorldMask(): { land: Uint8Array; w: number; h: number } {
  const candidates = [
    join(ROOT, "assets", "world-land.bin"),
    join(ROOT, "client", "public", "assets", "world-land.bin"),
  ];
  for (const path of candidates) {
    try {
      const buf = readFileSync(path);
      if (buf.length !== MAP_W * MAP_H) {
        throw new Error(`Unexpected map size ${buf.length}, expected ${MAP_W * MAP_H}`);
      }
      return { land: new Uint8Array(buf), w: MAP_W, h: MAP_H };
    } catch {
      /* try next */
    }
  }
  throw new Error("World map missing. Run `npm run build:map` first.");
}

export function isWaterOwner(id: number): boolean {
  return id === WATER_ID;
}
