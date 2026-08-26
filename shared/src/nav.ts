export const NAV_CELL = 8;

const SQRT2 = Math.SQRT2;

export interface NavGrid {
  w: number;
  h: number;
  cell: number;
  cw: number;
  ch: number;
  water: Uint8Array;
}

export function pixelToCell(x: number, y: number, grid: NavGrid): number {
  const cx = Math.max(0, Math.min(grid.cw - 1, Math.floor(x / grid.cell)));
  const cy = Math.max(0, Math.min(grid.ch - 1, Math.floor(y / grid.cell)));
  return cy * grid.cw + cx;
}

export function cellOrigin(cellIdx: number, grid: NavGrid): { x: number; y: number } {
  const cx = cellIdx % grid.cw;
  const cy = (cellIdx / grid.cw) | 0;
  return { x: cx * grid.cell, y: cy * grid.cell };
}

export function buildNavGrid(land: Uint8Array, w: number, h: number, cell = NAV_CELL): NavGrid {
  const cw = Math.ceil(w / cell);
  const ch = Math.ceil(h / cell);
  const water = new Uint8Array(cw * ch);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (land[y * w + x]) continue;
      water[((y / cell) | 0) * cw + ((x / cell) | 0)] = 1;
    }
  }
  return { w, h, cell, cw, ch, water };
}

function octile(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return dx > dy ? dx + (SQRT2 - 1) * dy : dy + (SQRT2 - 1) * dx;
}

/** 8-connected A* over water cells. Diagonals cannot cut land corners. */
export function findWaterPath(grid: NavGrid, fromCell: number, toCell: number): number[] | null {
  if (fromCell === toCell) {
    return grid.water[fromCell] ? [fromCell] : null;
  }
  if (!grid.water[fromCell] || !grid.water[toCell]) return null;
  const { cw, ch, water } = grid;
  const total = cw * ch;
  const tx = toCell % cw;
  const ty = (toCell / cw) | 0;
  const prev = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const gScore = new Float64Array(total).fill(Infinity);
  gScore[fromCell] = 0;

  const heapC: number[] = [];
  const heapF: number[] = [];
  const push = (c: number, f: number) => {
    heapC.push(c);
    heapF.push(f);
    let i = heapC.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= heapF[i]) break;
      const tc = heapC[p];
      const tf = heapF[p];
      heapC[p] = heapC[i];
      heapF[p] = heapF[i];
      heapC[i] = tc;
      heapF[i] = tf;
      i = p;
    }
  };
  const pop = (): number => {
    const out = heapC[0];
    const lastC = heapC.pop()!;
    const lastF = heapF.pop()!;
    if (!heapC.length) return out;
    heapC[0] = lastC;
    heapF[0] = lastF;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let s = i;
      if (l < heapC.length && heapF[l] < heapF[s]) s = l;
      if (r < heapC.length && heapF[r] < heapF[s]) s = r;
      if (s === i) break;
      const tc = heapC[s];
      const tf = heapF[s];
      heapC[s] = heapC[i];
      heapF[s] = heapF[i];
      heapC[i] = tc;
      heapF[i] = tf;
      i = s;
    }
    return out;
  };

  const fx = fromCell % cw;
  const fy = (fromCell / cw) | 0;
  push(fromCell, octile(fx, fy, tx, ty));

  while (heapC.length) {
    const cur = pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    if (cur === toCell) break;
    const cx = cur % cw;
    const cy = (cur / cw) | 0;
    const tryN = (nx: number, ny: number, cost: number, diagonal: boolean) => {
      if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) return;
      const n = ny * cw + nx;
      if (!water[n] || closed[n]) return;
      if (diagonal && (!water[cy * cw + nx] || !water[ny * cw + cx])) return;
      const ng = gScore[cur] + cost;
      if (ng >= gScore[n]) return;
      gScore[n] = ng;
      prev[n] = cur;
      push(n, ng + octile(nx, ny, tx, ty));
    };
    tryN(cx - 1, cy, 1, false);
    tryN(cx + 1, cy, 1, false);
    tryN(cx, cy - 1, 1, false);
    tryN(cx, cy + 1, 1, false);
    tryN(cx - 1, cy - 1, SQRT2, true);
    tryN(cx + 1, cy - 1, SQRT2, true);
    tryN(cx - 1, cy + 1, SQRT2, true);
    tryN(cx + 1, cy + 1, SQRT2, true);
  }
  if (prev[toCell] < 0 && fromCell !== toCell) return null;
  const path: number[] = [];
  for (let c = toCell; c >= 0; c = prev[c]) {
    path.push(c);
    if (c === fromCell) break;
  }
  path.reverse();
  if (path[0] !== fromCell) return null;
  return path;
}

export function waterPixelInCell(
  grid: NavGrid,
  cellIdx: number,
  land: Uint8Array,
  preferX: number,
  preferY: number,
): { x: number; y: number } | null {
  const { x: ox, y: oy } = cellOrigin(cellIdx, grid);
  const x1 = Math.min(grid.w, ox + grid.cell);
  const y1 = Math.min(grid.h, oy + grid.cell);
  let best: { x: number; y: number } | null = null;
  let bestD = Infinity;
  for (let y = oy; y < y1; y++) {
    for (let x = ox; x < x1; x++) {
      if (land[y * grid.w + x]) continue;
      const d = (x - preferX) * (x - preferX) + (y - preferY) * (y - preferY);
      if (d < bestD) {
        bestD = d;
        best = { x, y };
      }
    }
  }
  return best;
}

export function waterLineClear(
  land: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = Math.floor(x0 + dx * t);
    const py = Math.floor(y0 + dy * t);
    if (px < 0 || py < 0 || px >= w || py >= h) return false;
    if (land[py * w + px]) return false;
  }
  return true;
}

function stringPull(
  pts: { x: number; y: number }[],
  land: Uint8Array,
  w: number,
  h: number,
): { x: number; y: number }[] {
  if (pts.length <= 2) return pts;
  const out: { x: number; y: number }[] = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let best = i + 1;
    for (let j = pts.length - 1; j > i + 1; j--) {
      if (waterLineClear(land, w, h, pts[i].x, pts[i].y, pts[j].x, pts[j].y)) {
        best = j;
        break;
      }
    }
    out.push(pts[best]);
    i = best;
  }
  return out;
}

export function cellsToWaypoints(
  grid: NavGrid,
  cells: number[],
  land: Uint8Array,
  start: { x: number; y: number },
  end: { x: number; y: number },
): { x: number; y: number }[] {
  if (!cells.length) return [start, end];
  const pts: { x: number; y: number }[] = [start];
  for (let i = 1; i < cells.length - 1; i++) {
    const prev = pts[pts.length - 1];
    const p = waterPixelInCell(grid, cells[i], land, prev.x, prev.y);
    if (p && (p.x !== prev.x || p.y !== prev.y)) pts.push(p);
  }
  if (pts[pts.length - 1].x !== end.x || pts[pts.length - 1].y !== end.y) pts.push(end);
  return stringPull(pts, land, grid.w, grid.h);
}
