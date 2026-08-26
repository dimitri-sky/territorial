import { UNOWNED_ID, beatIndex } from "@worldclaim/shared";
import type { World } from "./World.ts";

export function runBots(world: World): void {
  if (!world.running || world.winnerId !== null) return;
  const beat = beatIndex(world.tick);
  for (const p of world.players) {
    if (!p.isBot || !p.alive) continue;
    if (beat % 10 !== p.id % 10) continue;
    const active = world.attacks.filter((a) => a.attackerId === p.id).length
      + world.boats.filter((b) => b.ownerId === p.id).length;
    const cap = p.isLeaver ? 3 : 2;
    if (active >= cap) continue;

    const neighbors = world.adjacentOwners(p.id);
    if (neighbors.includes(UNOWNED_ID)) {
      const pct = beat < 90 ? (p.isLeaver ? 0.35 : 0.5) : 0.22;
      world.startLandAttack(p.id, UNOWNED_ID, pct);
      continue;
    }

    let best = -1;
    let bestBal = Infinity;
    for (const id of neighbors) {
      const other = world.player(id);
      if (!other?.alive) continue;
      if (world.hasTruce(p.id, id)) continue;
      if (other.balance < bestBal) {
        bestBal = other.balance;
        best = id;
      }
    }
    if (best > 0) {
      const over = Math.random() < (p.isLeaver ? 0.35 : 0.12);
      const pct = over ? 0.65 : p.isLeaver ? 0.14 : 0.12;
      world.startLandAttack(p.id, best, pct);
      continue;
    }

    if (p.coastCount > 0 && Math.random() < 0.35) {
      botBoat(world, p.id);
    }
  }
}

function botBoat(world: World, playerId: number): void {
  const p = world.player(playerId);
  if (!p) return;
  let tx = 0;
  let ty = 0;
  let found = false;
  for (const other of world.players) {
    if (other.id === playerId || !other.alive || other.pixels <= 0) continue;
    if (world.hasTruce(playerId, other.id)) continue;
    const cx = other.sumX / Math.max(1, other.pixels);
    const cy = other.sumY / Math.max(1, other.pixels);
    const coast = world.nearestOwnCoast(other.id, cx, cy);
    if (!coast) continue;
    tx = coast.x;
    ty = coast.y;
    found = true;
    if (other.balance < p.balance) break;
  }
  if (!found) {
    const land = world.landIndices[(Math.random() * world.landIndices.length) | 0];
    if (world.owners[land] !== playerId && world.isCoastal(land)) {
      tx = land % world.w;
      ty = (land / world.w) | 0;
      found = true;
    }
  }
  if (found) world.spawnBoat(playerId, tx, ty);
}
