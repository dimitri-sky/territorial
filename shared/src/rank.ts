export type RankTier = "Silver" | "Gold" | "Platinum" | "Diamond";

export interface RankInfo {
  tier: RankTier;
  division: number;
  label: string;
  step: number;
}

const TIERS: RankTier[] = ["Silver", "Gold", "Platinum", "Diamond"];

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export function rankFromRating(rating: number): RankInfo {
  const step = clamp(Math.floor(rating / 150), 0, 19);
  const tier = TIERS[Math.floor(step / 5)]!;
  const division = 5 - (step % 5);
  return { tier, division, label: `${tier} ${division}`, step };
}

export function rankLabel(rating: number | null | undefined): string {
  if (rating == null) return "Unranked";
  return rankFromRating(rating).label;
}

/**
 * Placement 1 is first. With a single ranked player the delta is 0 so
 * solo-versus-bots cannot farm rating.
 */
export function ratingDelta(placement: number, n: number, peakLandFrac: number): number {
  if (n <= 1) return 0;
  const place = clamp(placement, 1, n);
  const frac = clamp(peakLandFrac, 0, 1);
  const base = Math.round(24 * (((n - place) / (n - 1)) - 0.5) * 2);
  const bonus = Math.round(20 * frac);
  return base + bonus;
}
