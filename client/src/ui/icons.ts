import {
  Handshake,
  Ship,
  Smile,
  Swords,
  createElement,
} from "lucide";

type LucideIcon = typeof Swords;

export function iconSvg(icon: LucideIcon): string {
  return createElement(icon).outerHTML;
}

export function coloredIconSvg(icon: LucideIcon, color: string): string {
  return createElement(icon, {
    stroke: color,
    fill: color,
    "fill-opacity": "0.22",
    "stroke-width": 2.25,
    width: 28,
    height: 28,
  }).outerHTML;
}

export const ACTION_ICONS = {
  attack: Swords,
  boat: Ship,
  truce: Handshake,
  emote: Smile,
} as const;

export const ACTION_COLORS = {
  attack: "#e8747c",
  boat: "#6aa5e8",
  truce: "#d9bc74",
  emote: "#9aa3b5",
} as const;
