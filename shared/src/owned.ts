import { UNOWNED_ID, WATER_ID } from "./constants.ts";

/** `[startIndex, runLength, owner, ...]` over land-only pixels in row-major order. */
export function encodeOwnedRuns(landIndices: number[], owners: Uint16Array): number[] {
  const out: number[] = [];
  let i = 0;
  while (i < landIndices.length) {
    const start = landIndices[i];
    const owner = owners[start];
    if (!owner || owner === WATER_ID) {
      i++;
      continue;
    }
    let len = 1;
    i++;
    while (i < landIndices.length && owners[landIndices[i]] === owner) {
      len++;
      i++;
    }
    out.push(start, len, owner);
  }
  return out;
}

export function decodeOwnedRuns(owned: number[], land: Uint8Array, owners: Uint16Array): void {
  for (let i = 0; i < owners.length; i++) {
    owners[i] = land[i] ? UNOWNED_ID : WATER_ID;
  }
  for (let r = 0; r + 2 < owned.length; r += 3) {
    const start = owned[r];
    const len = owned[r + 1];
    const owner = owned[r + 2];
    let painted = 0;
    for (let i = start; i < owners.length && painted < len; i++) {
      if (!land[i]) continue;
      owners[i] = owner;
      painted++;
    }
  }
}
