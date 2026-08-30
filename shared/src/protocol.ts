import type { Emote } from "./constants.ts";

export interface PlayerPublic {
  id: number;
  name: string;
  color: number;
  balance: number;
  away: number;
  pixels: number;
  interest: number;
  income: number;
  isBot: boolean;
  isLeaver: boolean;
  alive: boolean;
  cx: number;
  cy: number;
  attackPercent: number;
  coastal: boolean;
  rank: string;
}

export interface AttackPublic {
  id: number;
  attackerId: number;
  targetId: number;
  remaining: number;
  kind: "land" | "boat-land";
}

export interface BoatPublic {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  cargo: number;
  mode: "move" | "attack";
  heading: number;
}

export interface TrucePublic {
  a: number;
  b: number;
}

export interface GameStats {
  tick: number;
  beat: number;
  totalLand: number;
  playersLeft: number;
  occupation: number;
  winnerId: number | null;
  winReason: "conquest" | "peace" | null;
  peaceVotes: number[];
  peaceElectors: number[];
  borders: number[];
}

export interface SpawnPick {
  playerId: number;
  x: number;
  y: number;
}

export type RoomPhase = "lobby" | "spawn" | "running" | "results";

export interface LobbyPlayer {
  id: number;
  name: string;
  color: number;
  rank: string;
  ready: boolean;
}

export interface AuthPublic {
  username: string;
  color: number;
  rating: number;
  peakRating: number;
  matches: number;
  wins: number;
  rank: string;
}

export type ClientMessage =
  | { type: "join"; name: string; color: number; sessionKey?: string; token?: string }
  | { type: "start"; nations: number }
  | { type: "reset" }
  | { type: "setPercent"; value: number }
  | { type: "attack"; targetId: number; x: number; y: number }
  | { type: "boat"; x: number; y: number }
  | { type: "relocateBoat"; boatId: number; x: number; y: number }
  | { type: "cancel"; attackId: number }
  | { type: "truce"; targetId: number }
  | { type: "breakTruce"; targetId: number }
  | { type: "emote"; emote: Emote; targetId: number | null }
  | { type: "peace" }
  | { type: "pickSpawn"; x: number; y: number }
  | { type: "register"; username: string; password: string }
  | { type: "login"; username: string; password: string }
  | { type: "logout" };

export type ServerMessage =
  | {
      type: "welcome";
      sessionKey: string;
      playerId: number;
      inGame: boolean;
      phase: RoomPhase;
      lobbyPlayers: LobbyPlayer[];
      mapW: number;
      mapH: number;
      hostHint: string;
      startsInMs: number;
      auth: AuthPublic | null;
    }
  | { type: "lobby"; players: LobbyPlayer[]; startsInMs: number; phase: RoomPhase }
  | {
      type: "spawnPhase";
      you: number;
      endsAt: number;
      players: PlayerPublic[];
      picks: SpawnPick[];
    }
  | { type: "spawnPicks"; picks: SpawnPick[] }
  | {
      type: "snapshot";
      you: number;
      players: PlayerPublic[];
      attacks: AttackPublic[];
      boats: BoatPublic[];
      truces: TrucePublic[];
      stats: GameStats;
      owned: number[];
      spectating?: boolean;
    }
  | {
      type: "tick";
      you: number;
      players: PlayerPublic[];
      attacks: AttackPublic[];
      boats: BoatPublic[];
      truces: TrucePublic[];
      stats: GameStats;
      deltas: number[];
    }
  | { type: "emote"; from: number; to: number | null; emote: Emote }
  | { type: "error"; message: string }
  | {
      type: "over";
      winnerId: number;
      reason: "conquest" | "peace";
      players: PlayerPublic[];
      nextLobbyInMs: number;
    }
  | { type: "auth"; ok: boolean; token?: string; profile?: AuthPublic; message?: string };
