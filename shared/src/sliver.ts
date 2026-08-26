import { UNOWNED_ID, WATER_ID } from "./constants.ts";

export const SLIVER_ORPHAN_KEEP = 16;
export const SLIVER_BEACHHEAD_CAP = 64;
export const SLIVER_PINCH_PASSES = 2;

export function landForeign(owners: Uint16Array, land: Uint8Array, i: number, me: number): boolean {
  if (i < 0 || i >= land.length || !land[i]) return false;
  const o = owners[i];
  return o !== me && o !== WATER_ID;
}

export function neighborIndices(index: number, w: number, h: number): number[] {
  const x = index % w;
  const y = (index / w) | 0;
  const out: number[] = [];
  if (x > 0) out.push(index - 1);
  if (x < w - 1) out.push(index + 1);
  if (y > 0) out.push(index - w);
  if (y < h - 1) out.push(index + w);
  return out;
}

export function offsetIndex(index: number, w: number, h: number, dx: number, dy: number, steps: number): number {
  const x = (index % w) + dx * steps;
  const y = ((index / w) | 0) + dy * steps;
  if (x < 0 || y < 0 || x >= w || y >= h) return -1;
  return y * w + x;
}

function ownLand(owners: Uint16Array, land: Uint8Array, i: number, me: number): boolean {
  return i >= 0 && i < land.length && land[i] !== 0 && owners[i] === me;
}

function pinchedAxis(
  owners: Uint16Array,
  land: Uint8Array,
  w: number,
  h: number,
  i: number,
  me: number,
  dx: number,
  dy: number,
): boolean {
  const a1 = offsetIndex(i, w, h, dx, dy, 1);
  const b1 = offsetIndex(i, w, h, -dx, -dy, 1);
  const a2 = offsetIndex(i, w, h, dx, dy, 2);
  const b2 = offsetIndex(i, w, h, -dx, -dy, 2);
  const a3 = offsetIndex(i, w, h, dx, dy, 3);
  const b3 = offsetIndex(i, w, h, -dx, -dy, 3);

  if (landForeign(owners, land, a1, me) && landForeign(owners, land, b1, me)) return true;

  if (landForeign(owners, land, a1, me) && ownLand(owners, land, b1, me) && landForeign(owners, land, b2, me)) {
    return true;
  }
  if (landForeign(owners, land, b1, me) && ownLand(owners, land, a1, me) && landForeign(owners, land, a2, me)) {
    return true;
  }

  if (
    ownLand(owners, land, a1, me) &&
    ownLand(owners, land, b1, me) &&
    landForeign(owners, land, a2, me) &&
    landForeign(owners, land, b2, me)
  ) {
    return true;
  }
  if (
    landForeign(owners, land, a1, me) &&
    ownLand(owners, land, b1, me) &&
    ownLand(owners, land, b2, me) &&
    landForeign(owners, land, b3, me)
  ) {
    return true;
  }
  if (
    landForeign(owners, land, b1, me) &&
    ownLand(owners, land, a1, me) &&
    ownLand(owners, land, a2, me) &&
    landForeign(owners, land, a3, me)
  ) {
    return true;
  }
  return false;
}

export function isPinched(owners: Uint16Array, land: Uint8Array, w: number, h: number, i: number): boolean {
  if (i < 0 || i >= land.length || !land[i]) return false;
  const me = owners[i];
  if (me === UNOWNED_ID || me === WATER_ID) return false;
  return pinchedAxis(owners, land, w, h, i, me, 1, 0) || pinchedAxis(owners, land, w, h, i, me, 0, 1);
}

export function majorityOwner(owners: Uint16Array, land: Uint8Array, w: number, h: number, i: number): number {
  const me = owners[i];
  const counts = new Map<number, number>();
  for (const n of neighborIndices(i, w, h)) {
    if (!land[n]) continue;
    const o = owners[n];
    if (o === me || o === WATER_ID) continue;
    counts.set(o, (counts.get(o) ?? 0) + 1);
  }
  let best = UNOWNED_ID;
  let bestN = 0;
  for (const [o, n] of counts) {
    if (n > bestN) {
      best = o;
      bestN = n;
    }
  }
  return best;
}

export function isIdleOrphan(size: number, maxSize: number, touchesProtected: boolean): boolean {
  return size < SLIVER_ORPHAN_KEEP && size < maxSize && !touchesProtected;
}
