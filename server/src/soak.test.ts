import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TICK_MS } from "@worldclaim/shared";
import { loadWorldMask } from "./map/loadWorld.ts";
import { runBots } from "./simulation/BotAI.ts";
import { World } from "./simulation/World.ts";

describe("soak", () => {
  it("keeps step() under the 80ms budget for 48 nations", { timeout: 60_000 }, () => {
    const mask = loadWorldMask();
    const world = new World(mask.land, mask.w, mask.h);
    world.start([], 48);
    assert.ok(world.players.length >= 8);
    const samples: number[] = [];
    const n = 400;
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      runBots(world);
      world.step();
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    const p95 = samples[Math.floor(samples.length * 0.95)]!;
    const owned = world.players.reduce((s, p) => s + p.pixels, 0);
    let counted = 0;
    for (const i of world.landIndices) {
      if (world.owners[i]) counted++;
    }
    assert.equal(owned, counted);
    assert.ok(p95 < TICK_MS, `p95 step ${p95.toFixed(2)}ms >= ${TICK_MS}ms`);
  });

  it("reaches a winner with 48 nations", { timeout: 180_000 }, () => {
    const mask = loadWorldMask();
    const world = new World(mask.land, mask.w, mask.h);
    world.start([], 48);
    const cap = 80_000;
    for (let i = 0; i < cap && world.winnerId === null; i++) {
      runBots(world);
      world.step();
    }
    assert.notEqual(world.winnerId, null, `no winner after ${cap} ticks`);
    const owned = world.players.reduce((s, p) => s + p.pixels, 0);
    assert.ok(owned <= world.totalLand);
    assert.ok(world.players.length > 0);
  });
});
