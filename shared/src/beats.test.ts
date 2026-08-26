import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BEAT_MS, TICK_MS, TICKS_PER_BEAT } from "./constants.ts";
import { boatAttritionPerTick, boatSpeedPerTick, captureCreditPerTick, captureSpeedPerSecond } from "./combat.ts";
import { beatIndex, beatsCompleted, isBeatTick } from "./economy.ts";
import { decodeOwnedRuns, encodeOwnedRuns } from "./owned.ts";
import { spawnDistanceOk } from "./spawn.ts";
import { MIN_SPAWN_DISTANCE, UNOWNED_ID, WATER_ID } from "./constants.ts";

describe("beats", () => {
  it("maps 7 simulation ticks to one 560ms beat", () => {
    assert.equal(TICK_MS * TICKS_PER_BEAT, 560);
    assert.equal(BEAT_MS, 560);
    assert.equal(isBeatTick(0), true);
    assert.equal(isBeatTick(1), false);
    assert.equal(isBeatTick(6), false);
    assert.equal(isBeatTick(7), true);
    assert.equal(beatIndex(0), 0);
    assert.equal(beatIndex(6), 0);
    assert.equal(beatIndex(7), 1);
    assert.equal(beatsCompleted(0), 0);
    assert.equal(beatsCompleted(1), 1);
    assert.equal(beatsCompleted(7), 1);
    assert.equal(beatsCompleted(8), 2);
  });
});

describe("capture credit", () => {
  it("sums to documented pixels-per-second over a second", () => {
    const speed = captureSpeedPerSecond(80);
    const perTick = captureCreditPerTick(80);
    const ticks = 1000 / TICK_MS;
    assert.ok(Math.abs(perTick * ticks - speed) < 1e-9);
  });
});

describe("boats", () => {
  it("keeps wall-clock speed and attrition vs the 560ms era", () => {
    const ticksPerBeat = TICKS_PER_BEAT;
    const distPerBeat = boatSpeedPerTick() * ticksPerBeat;
    assert.ok(Math.abs(distPerBeat - 8) < 1e-9);
    const survive = (1 - boatAttritionPerTick()) ** ticksPerBeat;
    assert.ok(Math.abs(survive - (1 - 0.035)) < 1e-9);
  });
});

describe("spawn distance", () => {
  it("rejects picks closer than MIN_SPAWN_DISTANCE", () => {
    assert.equal(spawnDistanceOk(10, 10, [], MIN_SPAWN_DISTANCE), true);
    assert.equal(spawnDistanceOk(10, 10, [{ x: 10, y: 10 }]), false);
    assert.equal(spawnDistanceOk(10, 10, [{ x: 10 + MIN_SPAWN_DISTANCE - 1, y: 10 }]), false);
    assert.equal(spawnDistanceOk(10, 10, [{ x: 10 + MIN_SPAWN_DISTANCE, y: 10 }]), true);
  });
});

describe("owned runs", () => {
  it("round-trips sparse ownership", () => {
    const w = 8;
    const h = 4;
    const land = new Uint8Array(w * h);
    const owners = new Uint16Array(w * h);
    const landIndices: number[] = [];
    for (let i = 0; i < land.length; i++) {
      if (i % 2 === 0) {
        land[i] = 1;
        landIndices.push(i);
        owners[i] = i < 8 ? 3 : UNOWNED_ID;
      } else {
        owners[i] = WATER_ID;
      }
    }
    const encoded = encodeOwnedRuns(landIndices, owners);
    const decoded = new Uint16Array(w * h);
    decodeOwnedRuns(encoded, land, decoded);
    for (let i = 0; i < owners.length; i++) {
      assert.equal(decoded[i], owners[i]);
    }
  });
});
