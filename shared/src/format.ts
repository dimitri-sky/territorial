export function formatTroops(n: number): string {
  const v = Math.floor(Math.max(0, n));
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 10_000) return `${(v / 1_000).toFixed(1)}k`;
  return v.toLocaleString("en-US");
}

export function formatPct(n: number): string {
  return `${(n * 100).toFixed(2)}%`;
}

export function formatGrowth(rate: number): string {
  return `+${(rate * 100).toFixed(1)}%`;
}

export function rgb(color: number): { r: number; g: number; b: number } {
  return {
    r: (color >> 16) & 255,
    g: (color >> 8) & 255,
    b: color & 255,
  };
}

export function hexColor(color: number): string {
  return `#${color.toString(16).padStart(6, "0")}`;
}

export function sanitizeName(name: string): string {
  const trimmed = name.replace(/[<>]/g, "").trim().slice(0, 24);
  return trimmed || "Player";
}
