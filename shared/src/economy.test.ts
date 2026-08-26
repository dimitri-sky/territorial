import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyIncome,
  applyInterest,
  clampBalance,
  densityFactor,
  hardCap,
  interestRate,
  isLandTick,
  isPeakIncome,
  completedStepIndex,
  softCap,
  startBoost,
  territorialInterest,
} from "./economy.ts";
import { cycleBalanceAfterSend, commitTroops, defenderLoss, estimateAttackTicks, pixelCost, sendCooldownTicks, sendStepIndex, simulateUnownedAttackTicks } from "./combat.ts";

describe("economy", () => {
  it("soft cap is 100x pixels and hard cap is 150x", () => {
    assert.equal(softCap(1000), 100_000);
    assert.equal(hardCap(1000), 150_000);
  });

  it("peak income is at 100x pixels", () => {
    assert.equal(isPeakIncome(100_000, 1000), true);
    assert.equal(isPeakIncome(99_999, 1000), false);
  });

  it("clamps to hard cap and burns overflow when land shrinks", () => {
    assert.equal(clampBalance(200_000, 1000), 150_000);
    assert.equal(clampBalance(50_000, 200), 30_000);
  });

  it("territorial interest is 1% at 0 occ and 2.60% at full map", () => {
    assert.ok(Math.abs(territorialInterest(0) - 0.01) < 1e-9);
    assert.ok(Math.abs(territorialInterest(100) - 0.026) < 1e-9);
  });

  it("start boost is 7 at t=0 and 1 after 1920 beats", () => {
    assert.equal(startBoost(0), 7);
    assert.equal(startBoost(1920), 1);
    assert.equal(startBoost(5000), 1);
  });

  it("tiny land at t=0 yields ~7% interest", () => {
    const rate = interestRate(50, 517_334, 50, 0);
    assert.ok(rate > 0.069 && rate < 0.072, `got ${rate}`);
  });

  it("density factor is 1 below soft, 0 at hard, 0.5 midway", () => {
    assert.equal(densityFactor(50_000, 1000), 1);
    assert.equal(densityFactor(150_000, 1000), 0);
    assert.ok(Math.abs(densityFactor(125_000, 1000) - 0.5) < 1e-9);
  });

  it("interest compounds home troops only", () => {
    const next = applyInterest(1000, 400, 0.07);
    assert.ok(Math.abs(next - (600 * 1.07 + 400)) < 1e-9);
  });

    it("income adds pixel count then clamps", () => {
    assert.equal(applyIncome(1000, 80), 1080);
    assert.equal(applyIncome(149_950, 1000), 150_000);
  });

  it("Land is the last tick of the 10-step cycle", () => {
    assert.equal(isLandTick(0), false);
    assert.equal(isLandTick(8), false);
    assert.equal(isLandTick(9), true);
    assert.equal(isLandTick(19), true);
    assert.equal(isLandTick(10), false);
  });

  it("bar fill is the beat that just paid, so Land lights after it applies", () => {
    assert.equal(completedStepIndex(0), -1);
    assert.equal(completedStepIndex(9), 8);
    assert.equal(completedStepIndex(10), 9);
    assert.equal(completedStepIndex(11), 0);
  });
});

describe("combat", () => {
  it("commit uses the percentage of home population, capped at 60%", () => {
    assert.equal(commitTroops(1000, 0.2), 200);
    assert.equal(commitTroops(1000, 0.6), 600);
    assert.equal(commitTroops(1000, 1), 600);
  });

  it("later send beats earlier send even when troops are out for Land", () => {
    const start = 10_000;
    const land = 1_000;
    const rate = 0.02;
    for (const pct of [0.2, 0.5, 0.6]) {
      for (const away of [0, 2, 5, 10, sendCooldownTicks(pct)]) {
        const late = cycleBalanceAfterSend(start, land, rate, pct, 9, away);
        const mid = cycleBalanceAfterSend(start, land, rate, pct, 5, away);
        const early = cycleBalanceAfterSend(start, land, rate, pct, 0, away);
        assert.ok(late >= mid - 1e-6, `pct=${pct} away=${away} late ${late} < mid ${mid}`);
        assert.ok(mid >= early - 1e-6, `pct=${pct} away=${away} mid ${mid} < early ${early}`);
      }
    }
  });

  it("sending after the last pip beats sending before it", () => {
    const start = 10_000;
    const land = 1_000;
    const rate = 0.02;
    const pct = 0.5;
    const afterPayday = cycleBalanceAfterSend(start, land, rate, pct, 9, 0);
    const beforePayday = cycleBalanceAfterSend(start, land, rate, pct, 8, 0);
    assert.ok(afterPayday > beforePayday);
  });

  it("open unowned grabs usually finish in a few ticks; estimator matches the flood fill", () => {
    const cases = [
      [80, 16],
      [80, 40],
      [80, 48],
      [1200, 200],
      [1200, 600],
      [5000, 1500],
    ] as const;
    for (const [land, committed] of cases) {
      const sim = simulateUnownedAttackTicks(land, committed);
      const est = estimateAttackTicks(land, committed);
      assert.ok(Math.abs(sim - est) <= 2, `land=${land} send=${committed} sim=${sim} est=${est}`);
      assert.ok(sim >= 1 && sim <= 24);
    }
  });

  it("recommended send is late on a small spawn, earlier only if the grab will still be out", () => {
    assert.equal(sendStepIndex(0.5, 80, 80), 7);
    assert.equal(sendStepIndex(0.2, 80, 80), 7);
    assert.ok(sendStepIndex(0.6, 80, 80) < 9);
    assert.ok(sendStepIndex(0.6, 80, 80) >= 6);
    const small = sendStepIndex(0.2, 80, 80);
    const medium = sendStepIndex(0.5, 2000, 2000);
    assert.ok(medium <= small);
    assert.ok(medium < 9);
  });

  it("defender loses at most half the incoming force", () => {
    assert.equal(defenderLoss(200), 100);
    const remaining = 1000 - defenderLoss(200);
    assert.equal(remaining, 900);
  });

  it("unowned pixels cost 1, owned cost 2x density", () => {
    assert.equal(pixelCost(0, 0, true), 1);
    assert.equal(pixelCost(1000, 100, false), 20);
  });
});
