import { ratingDelta } from "@worldclaim/shared";
import { dbInsert, dbSelect, dbUpdate } from "./db.ts";
import type { PlayerState, World } from "./simulation/World.ts";

export async function recordMatch(world: World): Promise<void> {
  const ranked = world.players.filter((p) => p.isHuman && p.accountId);
  if (!ranked.length) return;
  try {
    const winner = world.winnerId != null ? world.player(world.winnerId) : undefined;
    const matches = await dbInsert<Array<{ id: string }>>("matches", {
      winner_account_id: winner?.accountId ?? null,
      win_reason: world.winReason,
      human_count: ranked.length,
      ended_at: new Date().toISOString(),
    });
    const matchId = matches?.[0]?.id;
    if (!matchId) return;

    const order = placeHumans(ranked);
    const n = order.length;
    const results: Record<string, unknown>[] = [];
    for (let i = 0; i < n; i++) {
      const p = order[i];
      const accountId = p.accountId!;
      const placement = i + 1;
      const peakLandFrac = world.totalLand > 0 ? p.peakPixels / world.totalLand : 0;
      const beforeRows = await dbSelect<Array<{ rating: number; peak_rating: number; matches: number; wins: number }>>(
        "accounts",
        `id=eq.${accountId}&select=rating,peak_rating,matches,wins`,
      );
      const before = beforeRows?.[0];
      if (!before) continue;
      const delta = ratingDelta(placement, n, peakLandFrac);
      const rating = Math.max(0, before.rating + delta);
      const peak = Math.max(before.peak_rating, rating);
      const wins = before.wins + (world.winnerId === p.id ? 1 : 0);
      results.push({
        match_id: matchId,
        account_id: accountId,
        placement,
        peak_land_frac: peakLandFrac,
        rating_before: before.rating,
        rating_after: rating,
      });
      await dbUpdate("accounts", `id=eq.${accountId}`, {
        rating,
        peak_rating: peak,
        matches: before.matches + 1,
        wins,
        last_seen: new Date().toISOString(),
      });
    }
    if (results.length) await dbInsert("match_results", results);
  } catch (err) {
    console.warn("[rank] recordMatch failed", err);
  }
}

export function placeHumans(humans: PlayerState[]): PlayerState[] {
  const survivors = humans.filter((p) => p.alive).sort((a, b) => b.pixels - a.pixels);
  const dead = humans.filter((p) => !p.alive).sort((a, b) => b.eliminatedAtTick - a.eliminatedAtTick);
  return [...survivors, ...dead];
}
