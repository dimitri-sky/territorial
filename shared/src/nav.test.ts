import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildNavGrid, cellsToWaypoints, findWaterPath, pixelToCell } from "./nav.ts";

function landFromRows(rows: string[]): Uint8Array {
  const h = rows.length;
  const w = rows[0].length;
  const land = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      land[y * w + x] = rows[y][x] === "#" ? 1 : 0;
    }
  }
  return land;
}

describe("nav", () => {
  it("finds a path between two islands with clear water", () => {
    const rows = [
      "###....###",
      "###....###",
      "###....###",
    ];
    const land = landFromRows(rows);
    const grid = buildNavGrid(land, 10, 3, 1);
    const from = pixelToCell(4, 1, grid);
    const to = pixelToCell(5, 1, grid);
    const path = findWaterPath(grid, from, to);
    assert.ok(path);
    assert.equal(path[0], from);
    assert.equal(path[path.length - 1], to);
  });

  it("returns no path across a full land barrier", () => {
    const rows = [
      ".....#####.....",
      ".....#####.....",
      ".....#####.....",
    ];
    const land = landFromRows(rows);
    const grid = buildNavGrid(land, 15, 3, 1);
    const from = pixelToCell(1, 1, grid);
    const to = pixelToCell(13, 1, grid);
    assert.equal(findWaterPath(grid, from, to), null);
  });

  it("routes around a peninsula instead of through it", () => {
    const rows = [
      "................",
      ".############...",
      ".############...",
      "................",
      "................",
    ];
    const land = landFromRows(rows);
    const w = 16;
    const grid = buildNavGrid(land, w, 5, 1);
    const from = pixelToCell(0, 1, grid);
    const to = pixelToCell(14, 1, grid);
    const path = findWaterPath(grid, from, to);
    assert.ok(path);
    for (const cell of path) {
      const x = cell % grid.cw;
      const y = (cell / grid.cw) | 0;
      assert.equal(land[y * w + x], 0, `path entered land at ${x},${y}`);
    }
    assert.ok(
      path.some((c) => {
        const y = (c / grid.cw) | 0;
        return y === 0 || y >= 3;
      }),
      "path should go around the peninsula, not through it",
    );
  });

  it("pixel-center rounding with Math.floor maps back to the clicked pixel", () => {
    for (let mx = 0; mx < 64; mx++) {
      assert.equal(Math.floor(mx + 0.5), mx);
    }
  });

  it("does not cut a land corner on a diagonal", () => {
    const rows = [
      ".#",
      "..",
    ];
    const land = landFromRows(rows);
    const grid = buildNavGrid(land, 2, 2, 1);
    const from = pixelToCell(0, 0, grid);
    const to = pixelToCell(1, 1, grid);
    const path = findWaterPath(grid, from, to);
    assert.ok(path);
    assert.equal(path.length, 3);
    for (const cell of path) {
      const x = cell % grid.cw;
      const y = (cell / grid.cw) | 0;
      assert.equal(land[y * 2 + x], 0);
    }
  });

  it("takes a short diagonal across open water instead of a Manhattan staircase", () => {
    const rows = [
      "........",
      "........",
      "........",
      "........",
      "........",
      "........",
      "........",
      "........",
    ];
    const land = landFromRows(rows);
    const grid = buildNavGrid(land, 8, 8, 1);
    const from = pixelToCell(0, 0, grid);
    const to = pixelToCell(7, 7, grid);
    const path = findWaterPath(grid, from, to);
    assert.ok(path);
    assert.equal(path.length, 8);
    const pts = cellsToWaypoints(grid, path, land, { x: 0, y: 0 }, { x: 7, y: 7 });
    assert.equal(pts.length, 2);
  });
});
