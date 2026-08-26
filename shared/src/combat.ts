import { BEAT_MS, BOAT_ATTRITION_PER_BEAT, BOAT_SPEED_PPS, MAX_ATTACK_PCT, SPEED_TABLE, TICK_MS, TICKS_PER_CYCLE } from "./constants.ts";
import { applyInterest, homeTroops, isLandTick } from "./economy.ts";

export function clampSendPct(percent: number): number {
  return Math.max(0, Math.min(MAX_ATTACK_PCT, percent));
}

/**
 * Population after one 10-tick cycle if you send `pct` of home after
 * beat `sendAt` has already paid out (0–9). Stay home through the last
 * pip, then dump — sending on that pip before it pays misses the biggest
 * growth. `awayTicks` 0 = still out after sending.
 */
export function cycleBalanceAfterSend(
  start: number,
  land: number,
  rate: number,
  pct: number,
  sendAt: number,
  awayTicks: number,
): number {
  const s = clampSendPct(pct);
  let balance = start;
  let away = 0;
  let leftAt = -1;
  for (let t = 0; t < TICKS_PER_CYCLE; t++) {
    balance = applyInterest(balance, away, rate);
    if (isLandTick(t)) balance += land;
    if (t === sendAt) {
      away += homeTroops(balance, away) * s;
      leftAt = t;
    }
    if (awayTicks > 0 && leftAt >= 0 && t - leftAt + 1 >= awayTicks) away = 0;
  }
  return balance;
}

/**
 * Typical ticks a land grab stays out on open unowned terrain.
 * Open blob front, cost 1. Boats and defended land differ — this is a recommendation.
 */
export function estimateAttackTicks(pixels: number, committed: number): number {
  if (committed < 1) return 1;
  const land = Math.max(1, pixels);
  const radius = Math.sqrt(land / Math.PI);
  const front = Math.max(8, Math.round(2 * Math.PI * radius));
  const perTick = Math.max(1, layersThisTick(land) * front);
  return Math.max(1, Math.ceil(committed / perTick));
}

/**
 * Recommended send beat. Attack as late as possible so home pop keeps compounding,
 * but try to finish before Land (beat 9) so the army is home for the biggest pip.
 * If the grab is likely still out through Land, dump on 8 — won't make it back anyway.
 */
export function sendStepIndex(pct: number, home = 0, pixels = 0): number {
  const landPip = TICKS_PER_CYCLE - 1;
  const lastGrowth = landPip - 1;
  const pop = home > 0 ? home : 80;
  const size = pixels > 0 ? pixels : 80;
  const duration = estimateAttackTicks(size, commitTroops(pop, pct));
  if (duration >= lastGrowth) return lastGrowth;
  return lastGrowth - duration;
}

/** Mini unowned-blob grab used to check the estimator against a real flood fill. */
export function simulateUnownedAttackTicks(landPixels: number, committed: number): number {
  const radius = Math.max(1, Math.round(Math.sqrt(landPixels / Math.PI)));
  const pad = 48;
  const w = radius * 2 + pad * 2 + 2;
  const h = w;
  const owners = new Int16Array(w * h);
  const cx = (w / 2) | 0;
  const cy = (h / 2) | 0;
  let pixels = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= radius * radius) {
        owners[y * w + x] = 1;
        pixels++;
      }
    }
  }
  const dirs = [-1, 1, -w, w];
  const inBounds = (i: number, d: number) => {
    const x = i % w;
    if (d === -1 && x === 0) return false;
    if (d === 1 && x === w - 1) return false;
    const n = i + d;
    return n >= 0 && n < w * h;
  };
  let frontier: number[] = [];
  const seen0 = new Set<number>();
  for (let i = 0; i < owners.length; i++) {
    if (owners[i] !== 1) continue;
    for (const d of dirs) {
      if (!inBounds(i, d)) continue;
      const n = i + d;
      if (owners[n] === 0 && !seen0.has(n)) {
        seen0.add(n);
        frontier.push(n);
      }
    }
  }
  let remaining = committed;
  const layers = layersThisTick(Math.max(1, pixels));
  for (let tick = 1; tick <= 24; tick++) {
    let starved = false;
    for (let layer = 0; layer < layers && !starved; layer++) {
      if (frontier.length === 0 || remaining < 1) break;
      const next: number[] = [];
      const seen = new Set<number>();
      let captured = 0;
      for (const index of frontier) {
        if (owners[index] !== 0) continue;
        if (remaining < 1) {
          starved = true;
          break;
        }
        remaining -= 1;
        owners[index] = 1;
        captured++;
        for (const d of dirs) {
          if (!inBounds(index, d)) continue;
          const n = index + d;
          if (owners[n] === 0 && !seen.has(n)) {
            seen.add(n);
            next.push(n);
          }
        }
      }
      if (!starved) frontier = next;
      if (captured === 0 && !starved) break;
    }
    if (starved || remaining < 1 || frontier.length === 0) return tick;
  }
  return 24;
}

export function sendCooldownTicks(pct: number): number {
  return Math.max(2, Math.round(2 + (clampSendPct(pct) / MAX_ATTACK_PCT) * 8));
}

export function commitTroops(home: number, percent: number): number {
  return home * clampSendPct(percent);
}

/** Defender loses at most half the incoming attack force. */
export function defenderLoss(incoming: number): number {
  return incoming / 2;
}

export function captureSpeedPerSecond(pixels: number): number {
  const table = SPEED_TABLE;
  if (pixels <= table[0][0]) return table[0][1];
  const last = table[table.length - 1];
  if (pixels >= last[0]) return last[1];
  for (let i = 1; i < table.length; i++) {
    const [p1, s1] = table[i - 1];
    const [p2, s2] = table[i];
    if (pixels <= p2) {
      const t = (pixels - p1) / (p2 - p1);
      return s1 + (s2 - s1) * t;
    }
  }
  return last[1];
}

/** Layers of front per economy beat — used by the send-beat advisor. */
export function layersThisTick(pixels: number): number {
  const depth = captureSpeedPerSecond(pixels) * (BEAT_MS / 1000);
  return Math.max(1, Math.round(depth));
}

/** Fractional capture depth added each simulation tick. */
export function captureCreditPerTick(pixels: number): number {
  return captureSpeedPerSecond(pixels) * (TICK_MS / 1000);
}

export function boatSpeedPerTick(): number {
  return BOAT_SPEED_PPS * (TICK_MS / 1000);
}

export function boatAttritionPerTick(): number {
  return 1 - (1 - BOAT_ATTRITION_PER_BEAT) ** (TICK_MS / BEAT_MS);
}

/** Unowned land costs 1. Owned land costs 2× average density (defense bonus). */
export function pixelCost(defenderHome: number, defenderPixels: number, isUnowned: boolean): number {
  if (isUnowned || defenderPixels <= 0) return 1;
  return Math.max(1, (2 * defenderHome) / defenderPixels);
}
