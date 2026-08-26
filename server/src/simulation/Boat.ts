import type { World } from "./World.ts";

export function spawnBoat(world: World, playerId: number, x: number, y: number): string | null {
  return world.spawnBoat(playerId, x, y);
}

export function relocateBoat(world: World, playerId: number, boatId: number, x: number, y: number): boolean {
  return world.relocateBoat(playerId, boatId, x, y);
}
