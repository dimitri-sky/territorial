import {
  HARD_CAP_MULT,
  SOFT_CAP_MULT,
  START_BOOST_BEATS,
  TICKS_PER_BEAT,
  TICKS_PER_CYCLE,
} from "./constants.ts";

export function softCap(pixels: number): number {
  return pixels * SOFT_CAP_MULT;
}

export function hardCap(pixels: number): number {
  return pixels * HARD_CAP_MULT;
}

export function clampBalance(balance: number, pixels: number): number {
  if (pixels <= 0) return Math.max(0, balance);
  return Math.min(Math.max(0, balance), hardCap(pixels));
}

/** Occupation is 0–100. Territorial interest ≈ 1% + 0.16√occ %. */
export function territorialInterest(occupationPercent: number): number {
  const occ = Math.max(0, Math.min(100, occupationPercent));
  return 0.01 + 0.0016 * Math.sqrt(occ);
}

/** Linear 7 → 1 over the first 1920 beats. */
export function startBoost(beat: number): number {
  if (beat >= START_BOOST_BEATS) return 1;
  if (beat <= 0) return 7;
  return 7 - (6 * beat) / START_BOOST_BEATS;
}

export function densityFactor(balance: number, pixels: number): number {
  const soft = softCap(pixels);
  const hard = hardCap(pixels);
  if (pixels <= 0) return 0;
  if (balance <= soft) return 1;
  if (balance >= hard) return 0;
  return 1 - (balance - soft) / (hard - soft);
}

export function interestRate(
  pixels: number,
  totalLand: number,
  balance: number,
  beat: number,
): number {
  if (pixels <= 0 || totalLand <= 0) return 0;
  const occ = (pixels / totalLand) * 100;
  return territorialInterest(occ) * startBoost(beat) * densityFactor(balance, pixels);
}

export function homeTroops(balance: number, away: number): number {
  return Math.max(0, balance - away);
}

export function applyInterest(
  balance: number,
  away: number,
  rate: number,
): number {
  const home = homeTroops(balance, away);
  return home * (1 + rate) + away;
}

export function isBeatTick(tick: number): boolean {
  return tick % TICKS_PER_BEAT === 0;
}

export function beatIndex(tick: number): number {
  return Math.floor(tick / TICKS_PER_BEAT);
}

/** Beats whose economy has already applied, after `tick` steps have completed. */
export function beatsCompleted(tick: number): number {
  return Math.ceil(tick / TICKS_PER_BEAT);
}

/** Last pip of the 10-step bar: interest already applied this beat, then Land. */
export function isLandTick(beat: number): boolean {
  return beat % TICKS_PER_CYCLE === TICKS_PER_CYCLE - 1;
}

/** Beat that just paid out. -1 before the first beat finishes. */
export function completedStepIndex(beat: number): number {
  if (beat <= 0) return -1;
  return (beat - 1) % TICKS_PER_CYCLE;
}

export function applyIncome(balance: number, pixels: number): number {
  return clampBalance(balance + pixels, pixels);
}

export function isPeakIncome(balance: number, pixels: number): boolean {
  return pixels > 0 && balance >= softCap(pixels);
}
