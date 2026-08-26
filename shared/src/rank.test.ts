import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rankFromRating, rankLabel, ratingDelta } from "./rank.ts";

describe("rank", () => {
  it("maps 150-point bands from Silver 5 to Diamond 1", () => {
    assert.deepEqual(rankFromRating(0), { tier: "Silver", division: 5, label: "Silver 5", step: 0 });
    assert.equal(rankFromRating(149).label, "Silver 5");
    assert.equal(rankFromRating(150).label, "Silver 4");
    assert.equal(rankFromRating(600).label, "Silver 1");
    assert.equal(rankFromRating(750).label, "Gold 5");
    assert.equal(rankFromRating(1000).label, "Gold 4");
    assert.equal(rankFromRating(1500).label, "Platinum 5");
    assert.equal(rankFromRating(2250).label, "Diamond 5");
    assert.equal(rankFromRating(2850).label, "Diamond 1");
    assert.equal(rankFromRating(9999).label, "Diamond 1");
  });

  it("treats missing rating as Unranked", () => {
    assert.equal(rankLabel(null), "Unranked");
    assert.equal(rankLabel(undefined), "Unranked");
    assert.equal(rankLabel(1000), "Gold 4");
  });

  it("awards +24 to first and -24 to last, plus land bonus", () => {
    assert.equal(ratingDelta(1, 2, 0), 24);
    assert.equal(ratingDelta(2, 2, 0), -24);
    assert.equal(ratingDelta(1, 5, 0), 24);
    assert.equal(ratingDelta(5, 5, 0), -24);
    assert.equal(ratingDelta(1, 4, 0.5), 24 + 10);
  });

  it("does not change rating with a single ranked player", () => {
    assert.equal(ratingDelta(1, 1, 1), 0);
  });
});
