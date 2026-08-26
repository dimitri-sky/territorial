import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ratingDelta } from "@worldclaim/shared";
import { registerAccount } from "./accounts.ts";
import { dbConfigured, dbSelect } from "./db.ts";
import { loadEnv } from "./env.ts";
import { placeHumans, recordMatch } from "./rank.ts";
import type { PlayerState, World } from "./simulation/World.ts";

loadEnv();

function fake(partial: Partial<PlayerState> & Pick<PlayerState, "id" | "alive" | "pixels">): PlayerState {
  return {
    name: "P",
    color: 0,
    balance: 0,
    away: 0,
    sumX: 0,
    sumY: 0,
    interest: 0,
    isBot: false,
    isLeaver: false,
    isHuman: true,
    attackPercent: 0.5,
    clientKey: null,
    coastCount: 0,
    peakPixels: partial.pixels,
    eliminatedAtTick: 0,
    accountId: "a",
    rank: "Silver 5",
    ...partial,
  };
}

describe("placeHumans", () => {
  it("ranks survivors by land then the last eliminated", () => {
    const a = fake({ id: 1, alive: true, pixels: 100 });
    const b = fake({ id: 2, alive: true, pixels: 50 });
    const c = fake({ id: 3, alive: false, pixels: 0, eliminatedAtTick: 40 });
    const d = fake({ id: 4, alive: false, pixels: 0, eliminatedAtTick: 10 });
    const order = placeHumans([d, a, c, b]);
    assert.deepEqual(order.map((p) => p.id), [1, 2, 3, 4]);
  });

  it("uses the shared rating formula", () => {
    assert.equal(ratingDelta(1, 2, 0), 24);
    assert.equal(ratingDelta(2, 2, 0), -24);
  });
});

describe("recordMatch live", () => {
  it("writes match_results and rating deltas for two ranked humans", { timeout: 30_000 }, async () => {
    assert.ok(dbConfigured(), "SUPABASE_URL / SUPABASE_SECRET_KEY must be set for the rank loop");
    const suffix = Math.random().toString(36).slice(2, 8);
    const aRes = await registerAccount(`w${suffix}`, "smokepass", 0xe74c3c);
    const bRes = await registerAccount(`l${suffix}`, "smokepass", 0x3498db);
    assert.equal(aRes.ok, true, aRes.ok ? "" : aRes.message);
    assert.equal(bRes.ok, true, bRes.ok ? "" : bRes.message);
    if (!aRes.ok || !bRes.ok) return;
    const winner = fake({
      id: 1,
      alive: true,
      pixels: 800,
      peakPixels: 800,
      accountId: aRes.account.id,
    });
    const loser = fake({
      id: 2,
      alive: false,
      pixels: 0,
      peakPixels: 200,
      eliminatedAtTick: 12,
      accountId: bRes.account.id,
    });
    const world = {
      players: [winner, loser],
      winnerId: 1,
      winReason: "conquest" as const,
      totalLand: 1000,
      player(id: number) {
        return id === 1 ? winner : loser;
      },
    };
    await recordMatch(world as unknown as World);
    const rows = await dbSelect<Array<{ account_id: string; placement: number; rating_before: number; rating_after: number }>>(
      "match_results",
      `account_id=in.(${aRes.account.id},${bRes.account.id})&select=account_id,placement,rating_before,rating_after`,
    );
    assert.ok(rows && rows.length === 2, "expected two match_results rows");
    const winRow = rows!.find((r) => r.account_id === aRes.account.id)!;
    const loseRow = rows!.find((r) => r.account_id === bRes.account.id)!;
    assert.equal(winRow.placement, 1);
    assert.equal(loseRow.placement, 2);
    assert.equal(winRow.rating_before, 1000);
    assert.equal(loseRow.rating_before, 1000);
    assert.equal(winRow.rating_after, 1000 + ratingDelta(1, 2, 0.8));
    assert.equal(loseRow.rating_after, 1000 + ratingDelta(2, 2, 0.2));
    const accounts = await dbSelect<Array<{ id: string; rating: number; matches: number; wins: number }>>(
      "accounts",
      `id=in.(${aRes.account.id},${bRes.account.id})&select=id,rating,matches,wins`,
    );
    const accWin = accounts!.find((r) => r.id === aRes.account.id)!;
    const accLose = accounts!.find((r) => r.id === bRes.account.id)!;
    assert.equal(accWin.rating, winRow.rating_after);
    assert.equal(accWin.wins, 1);
    assert.equal(accWin.matches, 1);
    assert.equal(accLose.rating, loseRow.rating_after);
    assert.equal(accLose.wins, 0);
    assert.equal(accLose.matches, 1);
  });
});
