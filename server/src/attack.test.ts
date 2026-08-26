import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ATTACK_COOLDOWN_TICKS, UNOWNED_ID } from "@worldclaim/shared";
import { World, type PlayerState } from "./simulation/World.ts";

function landGrid(w: number, h: number): Uint8Array {
  return new Uint8Array(w * h).fill(1);
}

function addHuman(world: World, id: number, x: number, y: number, balance = 200): PlayerState {
  const p: PlayerState = {
    id,
    name: `P${id}`,
    color: 0xe74c3c,
    balance,
    away: 0,
    pixels: 0,
    sumX: 0,
    sumY: 0,
    interest: 0,
    isBot: false,
    isLeaver: false,
    isHuman: true,
    alive: true,
    attackPercent: 0.5,
    clientKey: null,
    coastCount: 0,
    peakPixels: 0,
    eliminatedAtTick: 0,
    accountId: null,
    rank: "Unranked",
  };
  world.players.push(p);
  world.setOwner(world.idx(x, y), id);
  return p;
}

function captureLayer(world: World): void {
  for (const a of world.attacks) a.layerCredit = 1;
  world.advanceAttacks();
}

describe("land attacks", () => {
  it("captures every shared unclaimed border from one click", () => {
    const world = new World(landGrid(3, 1), 3, 1);
    addHuman(world, 1, 1, 0);
    assert.equal(world.startAttack(1, UNOWNED_ID, 0, 0), null);
    captureLayer(world);
    assert.equal(world.ownerAt(0, 0), 1);
    assert.equal(world.ownerAt(2, 0), 1);
  });

  it("reinforces an existing unclaimed attack instead of starting a second", () => {
    const world = new World(landGrid(3, 1), 3, 1);
    addHuman(world, 1, 1, 0);
    assert.equal(world.startAttack(1, UNOWNED_ID, 0, 0), null);
    const first = world.attacks[0];
    const remaining = first.remaining;
    assert.equal(world.startAttack(1, UNOWNED_ID, 2, 0), null);
    assert.equal(world.attacks.length, 1);
    assert.equal(world.attacks[0].id, first.id);
    assert.ok(world.attacks[0].remaining > remaining);
  });

  it("rejects a second attack on the same player and a counter-attack while incoming", () => {
    const world = new World(landGrid(2, 1), 2, 1);
    addHuman(world, 1, 0, 0);
    addHuman(world, 2, 1, 0);
    assert.equal(world.startAttack(1, 2, 1, 0), null);
    assert.equal(world.startAttack(1, 2, 1, 0), "Already attacking");
    assert.equal(world.startAttack(2, 1, 0, 0), "They're attacking you");
    assert.equal(world.attacks.length, 1);
    assert.equal(world.attacks[0].attackerId, 1);
  });

  it("blocks re-attacking the same player for a 1s cooldown after the attack ends", () => {
    const world = new World(landGrid(2, 1), 2, 1);
    addHuman(world, 1, 0, 0);
    addHuman(world, 2, 1, 0);
    assert.equal(world.startAttack(1, 2, 1, 0), null);
    const id = world.attacks[0].id;
    assert.equal(world.cancelAttack(1, id), true);
    assert.equal(world.startAttack(1, 2, 1, 0), "Too soon");
    assert.equal(world.startAttack(2, 1, 0, 0), null);
    world.attacks = [];
    world.tick += ATTACK_COOLDOWN_TICKS;
    assert.equal(world.startAttack(1, 2, 1, 0), null);
  });

  it("rejects a land attack with no home troops", () => {
    const world = new World(landGrid(3, 1), 3, 1);
    addHuman(world, 1, 1, 0, 0);
    assert.equal(world.startAttack(1, UNOWNED_ID, 0, 0), "Not enough troops");
  });
});
