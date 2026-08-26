import { MIN_SPAWN_DISTANCE } from "./constants.ts";

export function spawnDistanceOk(
  x: number,
  y: number,
  others: Array<{ x: number; y: number }>,
  min = MIN_SPAWN_DISTANCE,
): boolean {
  const min2 = min * min;
  for (const s of others) {
    const dx = x - s.x;
    const dy = y - s.y;
    if (dx * dx + dy * dy < min2) return false;
  }
  return true;
}
