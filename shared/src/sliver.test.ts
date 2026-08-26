import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UNOWNED_ID, WATER_ID } from "./constants.ts";
import { isIdleOrphan, isPinched, majorityOwner } from "./sliver.ts";

function gridFrom(rows: string[]): { land: Uint8Array; owners: Uint16Array; w: number; h: number } {
  const h = rows.length;
  const w = rows[0].length;
  const land = new Uint8Array(w * h);
  const owners = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ch = rows[y][x];
      const i = y * w + x;
      if (ch === ".") {
        owners[i] = WATER_ID;
        continue;
      }
      land[i] = 1;
      if (ch === "A") owners[i] = 1;
      else if (ch === "B") owners[i] = 2;
      else owners[i] = UNOWNED_ID;
    }
  }
  return { land, owners, w, h };
}

function at(g: { w: number }, x: number, y: number): number {
  return y * g.w + x;
}

describe("sliver", () => {
  it("pinches a 1 px inland corridor and not a coastal pixel with water on one side", () => {
    const inland = gridFrom([
      "BBBBB",
      "BBABB",
      "BBBBB",
    ]);
    assert.equal(isPinched(inland.owners, inland.land, inland.w, inland.h, at(inland, 2, 1)), true);

    const coast = gridFrom([
      "......",
      ".BBBB.",
      ".BBBB.",
      ".BBBB.",
      ".BBBB.",
      "......",
    ]);
    assert.equal(isPinched(coast.owners, coast.land, coast.w, coast.h, at(coast, 1, 1)), false);
    assert.equal(isPinched(coast.owners, coast.land, coast.w, coast.h, at(coast, 2, 2)), false);
  });

  it("pinches 2 px and 3 px inland strips but not a 4 px blob", () => {
    const two = gridFrom([
      "BBBBBBB",
      "BAAAAAB",
      "BAAAAAB",
      "BBBBBBB",
    ]);
    assert.equal(isPinched(two.owners, two.land, two.w, two.h, at(two, 2, 1)), true);
    assert.equal(isPinched(two.owners, two.land, two.w, two.h, at(two, 2, 2)), true);

    const three = gridFrom([
      "BBBBBBB",
      "BAAAAAB",
      "BAAAAAB",
      "BAAAAAB",
      "BBBBBBB",
    ]);
    assert.equal(isPinched(three.owners, three.land, three.w, three.h, at(three, 2, 1)), true);
    assert.equal(isPinched(three.owners, three.land, three.w, three.h, at(three, 2, 2)), true);
    assert.equal(isPinched(three.owners, three.land, three.w, three.h, at(three, 2, 3)), true);

    const four = gridFrom([
      "BBBBBBB",
      "BAAAAAB",
      "BAAAAAB",
      "BAAAAAB",
      "BAAAAAB",
      "BBBBBBB",
    ]);
    assert.equal(isPinched(four.owners, four.land, four.w, four.h, at(four, 2, 1)), false);
    assert.equal(isPinched(four.owners, four.land, four.w, four.h, at(four, 2, 2)), false);
    assert.equal(isPinched(four.owners, four.land, four.w, four.h, at(four, 2, 3)), false);
  });

  it("keeps a 3 px blob next to an active front and treats an idle 3 px blob as an orphan", () => {
    assert.equal(isIdleOrphan(3, 40, true), false);
    assert.equal(isIdleOrphan(3, 40, false), true);
    assert.equal(isIdleOrphan(16, 40, false), false);
    assert.equal(isIdleOrphan(3, 3, false), false);
  });

  it("majority of four neighbors is the surrounding owner", () => {
    const g = gridFrom([
      "BBBBB",
      "BBABB",
      "BBBBB",
    ]);
    assert.equal(majorityOwner(g.owners, g.land, g.w, g.h, at(g, 2, 1)), 2);
  });
});
