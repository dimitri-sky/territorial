import type { World } from "./World.ts";

/** Land-attack helpers live on World; this module exists for the planned layout. */
export function cancelAttack(world: World, playerId: number, attackId: number): boolean {
  return world.cancelAttack(playerId, attackId);
}

export function startLandAttack(world: World, playerId: number, targetId: number, percent = -1): boolean {
  return world.startLandAttack(playerId, targetId, percent);
}
