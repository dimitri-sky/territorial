import {
  DEFAULT_NATIONS,
  LEAVE_GRACE_MS,
  LOBBY_COUNTDOWN_MS,
  LOBBY_COUNTDOWN_SHORT_MS,
  MAX_ATTACK_PCT,
  MAX_MSG_PER_SEC,
  PLAYER_PALETTE,
  RESULTS_MS,
  SPAWN_PICK_MS,
  TICK_MS,
  MAP_H,
  MAP_W,
  type AuthPublic,
  type ClientMessage,
  type LobbyPlayer,
  type RoomPhase,
  type ServerMessage,
} from "@worldclaim/shared";
import type { WebSocket } from "ws";
import { accountFromToken, loginAccount, logoutToken, registerAccount, toAuthPublic } from "./accounts.ts";
import { loadWorldMask } from "./map/loadWorld.ts";
import { recordMatch } from "./rank.ts";
import { runBots } from "./simulation/BotAI.ts";
import { World, type HumanJoin } from "./simulation/World.ts";

interface Client {
  ws: WebSocket;
  key: string;
  name: string;
  color: number;
  playerId: number | null;
  accountId: string | null;
  token: string | null;
  rank: string;
  ready: boolean;
  spectating: boolean;
  msgTimes: number[];
  authTimes: number[];
  profile: AuthPublic | null;
}

interface Leaver {
  playerId: number;
  at: number;
}

function newKey(): string {
  return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2, 8);
}

export class GameRoom {
  world: World;
  clients = new Map<WebSocket, Client>();
  byKey = new Map<string, Client>();
  phase: RoomPhase = "lobby";
  timer: ReturnType<typeof setInterval> | null = null;
  lobbyTimer: ReturnType<typeof setInterval> | null = null;
  hostHint: string;
  countdownEndsAt: number | null = null;
  spawnEndsAt: number | null = null;
  resultsEndsAt: number | null = null;
  lastSpawnBroadcast = 0;
  leavers = new Map<string, Leaver>();
  recording = false;

  constructor(hostHint: string) {
    this.hostHint = hostHint;
    const mask = loadWorldMask();
    this.world = new World(mask.land, mask.w, mask.h);
    this.lobbyTimer = setInterval(() => this.lobbyTick(), 1000);
  }

  add(ws: WebSocket): void {
    const key = newKey();
    const client: Client = {
      ws,
      key,
      name: "Player",
      color: 0xe74c3c,
      playerId: null,
      accountId: null,
      token: null,
      rank: "Unranked",
      ready: false,
      spectating: false,
      msgTimes: [],
      authTimes: [],
      profile: null,
    };
    this.clients.set(ws, client);
    this.byKey.set(key, client);
    this.send(ws, this.welcome(client));
  }

  remove(ws: WebSocket): void {
    const client = this.clients.get(ws);
    this.clients.delete(ws);
    if (!client) return;
    this.byKey.delete(client.key);
    client.ready = false;
    if ((this.phase === "running" || this.phase === "spawn") && client.playerId) {
      this.leavers.set(client.key, { playerId: client.playerId, at: Date.now() });
    }
    this.broadcastLobby();
  }

  rateLimited(client: Client): boolean {
    const now = Date.now();
    client.msgTimes = client.msgTimes.filter((t) => now - t < 1000);
    if (client.msgTimes.length >= MAX_MSG_PER_SEC) return true;
    client.msgTimes.push(now);
    return false;
  }

  authLimited(client: Client): boolean {
    const now = Date.now();
    client.authTimes = client.authTimes.filter((t) => now - t < 60_000);
    if (client.authTimes.length >= 8) return true;
    client.authTimes.push(now);
    return false;
  }

  handle(ws: WebSocket, msg: ClientMessage): void {
    const client = this.clients.get(ws);
    if (!client) return;
    if (this.rateLimited(client)) {
      this.send(ws, { type: "error", message: "Slow down" });
      return;
    }
    switch (msg.type) {
      case "join":
        void this.onJoin(client, msg);
        break;
      case "start":
        if (process.env.ALLOW_DEV_START === "1" && this.phase === "lobby") {
          client.ready = true;
          this.beginSpawn(typeof msg.nations === "number" ? msg.nations : DEFAULT_NATIONS);
        }
        break;
      case "reset":
        client.ready = true;
        this.beginSpawn(DEFAULT_NATIONS);
        break;
      case "setPercent":
        if (client.playerId && this.phase === "running") {
          this.world.setPercent(client.playerId, clampNum(msg.value, 0, MAX_ATTACK_PCT) ?? 0);
        }
        break;
      case "attack":
        if (client.playerId && this.phase === "running") {
          const x = clampNum(msg.x, 0, MAP_W);
          const y = clampNum(msg.y, 0, MAP_H);
          const targetId = clampInt(msg.targetId, 0, 10_000);
          if (x == null || y == null || targetId == null) break;
          const err = this.world.startAttack(client.playerId, targetId, x, y);
          if (err) this.send(ws, { type: "error", message: err });
        }
        break;
      case "boat":
        if (client.playerId && this.phase === "running") {
          const x = clampNum(msg.x, 0, MAP_W);
          const y = clampNum(msg.y, 0, MAP_H);
          if (x == null || y == null) break;
          const err = this.world.spawnBoat(client.playerId, x, y);
          if (err) this.send(ws, { type: "error", message: err });
        }
        break;
      case "relocateBoat":
        if (client.playerId && this.phase === "running") {
          const x = clampNum(msg.x, 0, MAP_W);
          const y = clampNum(msg.y, 0, MAP_H);
          const boatId = clampInt(msg.boatId, 1, 1_000_000);
          if (x == null || y == null || boatId == null) break;
          this.world.relocateBoat(client.playerId, boatId, x, y);
        }
        break;
      case "cancel":
        if (client.playerId && this.phase === "running") {
          const attackId = clampInt(msg.attackId, 1, 1_000_000);
          if (attackId != null) this.world.cancelAttack(client.playerId, attackId);
        }
        break;
      case "truce":
        if (client.playerId && this.phase === "running") {
          const targetId = clampInt(msg.targetId, 1, 10_000);
          if (targetId != null) this.world.requestTruce(client.playerId, targetId);
        }
        break;
      case "breakTruce":
        if (client.playerId && this.phase === "running") {
          const targetId = clampInt(msg.targetId, 1, 10_000);
          if (targetId != null) this.world.breakTruce(client.playerId, targetId);
        }
        break;
      case "emote":
        if (client.playerId) {
          this.broadcast({ type: "emote", from: client.playerId, to: msg.targetId, emote: msg.emote });
        }
        break;
      case "peace":
        if (client.playerId && this.phase === "running") {
          const err = this.world.votePeace(client.playerId);
          if (err) this.send(ws, { type: "error", message: err });
        }
        break;
      case "pickSpawn":
        if (client.playerId && this.phase === "spawn") {
          const x = clampInt(msg.x, 0, MAP_W - 1);
          const y = clampInt(msg.y, 0, MAP_H - 1);
          if (x == null || y == null) break;
          const err = this.world.setSpawnPick(client.playerId, x, y);
          if (err) this.send(ws, { type: "error", message: err });
          else this.broadcastSpawnPicks();
        }
        break;
      case "register":
        void this.onRegister(client, msg.username, msg.password);
        break;
      case "login":
        void this.onLogin(client, msg.username, msg.password);
        break;
      case "logout":
        void this.onLogout(client);
        break;
      default:
        break;
    }
  }

  async onJoin(client: Client, msg: Extract<ClientMessage, { type: "join" }>): Promise<void> {
    let reclaimed = false;
    if (typeof msg.sessionKey === "string" && msg.sessionKey.length >= 6 && msg.sessionKey !== client.key) {
      this.byKey.delete(client.key);
      client.key = msg.sessionKey;
      this.byKey.set(client.key, client);
      reclaimed = this.tryReclaim(client, client.key);
    }
    client.name = String(msg.name ?? "Player").slice(0, 24);
    if (typeof msg.color === "number") client.color = msg.color & 0xffffff;
    if (typeof msg.token === "string" && msg.token) {
      const account = await accountFromToken(msg.token);
      if (account) this.attachAccount(client, msg.token, account);
    }
    if (this.phase === "lobby") {
      client.ready = true;
      client.spectating = false;
      this.ensureCountdown();
      this.broadcastLobby();
      return;
    }
    if (reclaimed) return;
    if ((this.phase === "spawn" || this.phase === "running") && this.tryReclaim(client, client.key)) {
      return;
    }
    client.ready = true;
    client.spectating = this.phase === "running" || this.phase === "spawn";
    if (this.phase === "running") this.sendSnapshot(client, true);
    else if (this.phase === "spawn") this.sendSpawn(client);
    this.broadcastLobby();
  }

  tryReclaim(client: Client, key: string): boolean {
    const p = this.world.reclaimHuman(key, client.name, client.color)
      ?? this.world.players.find((x) => x.clientKey === key);
    if (!p) {
      const leaver = this.leavers.get(key);
      if (leaver) {
        const found = this.world.player(leaver.playerId);
        if (found) {
          found.clientKey = client.key;
          this.world.reclaimHuman(client.key, client.name, client.color);
          client.playerId = found.id;
          client.spectating = false;
          this.leavers.delete(key);
          if (this.phase === "running") this.sendSnapshot(client, false);
          else if (this.phase === "spawn") this.sendSpawn(client);
          return true;
        }
      }
      return false;
    }
    p.clientKey = client.key;
    client.playerId = p.id;
    client.spectating = false;
    this.leavers.delete(key);
    if (this.phase === "running") this.sendSnapshot(client, false);
    else if (this.phase === "spawn") this.sendSpawn(client);
    return true;
  }

  attachAccount(client: Client, token: string, account: { id: string; username: string; color: number; rating: number; peak_rating: number; matches: number; wins: number }): void {
    client.token = token;
    client.accountId = account.id;
    client.name = account.username;
    client.color = account.color;
    client.profile = toAuthPublic(account);
    client.rank = client.profile.rank;
  }

  async onRegister(client: Client, username: string, password: string): Promise<void> {
    if (this.authLimited(client)) {
      this.send(client.ws, { type: "auth", ok: false, message: "Too many tries" });
      return;
    }
    const result = await registerAccount(username, password, client.color);
    if (!result.ok) {
      this.send(client.ws, { type: "auth", ok: false, message: result.message });
      return;
    }
    this.attachAccount(client, result.token, result.account);
    this.send(client.ws, { type: "auth", ok: true, token: result.token, profile: client.profile! });
  }

  async onLogin(client: Client, username: string, password: string): Promise<void> {
    if (this.authLimited(client)) {
      this.send(client.ws, { type: "auth", ok: false, message: "Too many tries" });
      return;
    }
    const result = await loginAccount(username, password);
    if (!result.ok) {
      this.send(client.ws, { type: "auth", ok: false, message: result.message });
      return;
    }
    this.attachAccount(client, result.token, result.account);
    this.send(client.ws, { type: "auth", ok: true, token: result.token, profile: client.profile! });
  }

  async onLogout(client: Client): Promise<void> {
    await logoutToken(client.token);
    client.token = null;
    client.accountId = null;
    client.profile = null;
    client.rank = "Unranked";
    this.send(client.ws, { type: "auth", ok: true, profile: undefined });
  }

  lobbyTick(): void {
    if (this.phase === "lobby") {
      const ready = this.readyCount();
      if (this.clients.size === 0) {
        this.countdownEndsAt = null;
        return;
      }
      if (ready === 0) this.countdownEndsAt = null;
      else this.ensureCountdown();
      if (this.countdownEndsAt && Date.now() >= this.countdownEndsAt) this.beginSpawn(DEFAULT_NATIONS);
      else this.broadcastLobby();
      return;
    }
    if (this.phase === "spawn" && this.spawnEndsAt && Date.now() >= this.spawnEndsAt) {
      this.beginRunning();
      return;
    }
    if (this.phase === "results" && this.resultsEndsAt && Date.now() >= this.resultsEndsAt) {
      this.returnToLobby();
      return;
    }
    if (this.phase === "running" || this.phase === "spawn") this.flushLeavers();
  }

  readyCount(): number {
    return [...this.clients.values()].filter((c) => c.ready).length;
  }

  ensureCountdown(): void {
    const ready = [...this.clients.values()].filter((c) => c.ready).length;
    if (ready <= 0) {
      this.countdownEndsAt = null;
      return;
    }
    const now = Date.now();
    const dur = ready >= 4 ? LOBBY_COUNTDOWN_SHORT_MS : LOBBY_COUNTDOWN_MS;
    if (this.countdownEndsAt == null) this.countdownEndsAt = now + dur;
    else if (ready >= 4) this.countdownEndsAt = Math.min(this.countdownEndsAt, now + LOBBY_COUNTDOWN_SHORT_MS);
  }

  beginSpawn(nations: number): void {
    this.stopTimer();
    const mask = loadWorldMask();
    this.world = new World(mask.land, mask.w, mask.h);
    const humans = this.takeHumans();
    if (!humans.length) {
      this.phase = "lobby";
      this.countdownEndsAt = null;
      return;
    }
    this.world.prepare(humans, nations);
    for (const c of this.clients.values()) {
      const p = this.world.players.find((x) => x.clientKey === c.key);
      c.playerId = p?.id ?? null;
      c.spectating = !p;
    }
    this.phase = "spawn";
    this.spawnEndsAt = Date.now() + SPAWN_PICK_MS;
    this.countdownEndsAt = null;
    this.leavers.clear();
    for (const c of this.clients.values()) {
      if (c.playerId) this.sendSpawn(c);
    }
    this.broadcastLobby();
  }

  takeHumans(): HumanJoin[] {
    const ready = [...this.clients.values()].filter((c) => c.ready);
    const cap = PLAYER_PALETTE.length;
    const taken = ready.slice(0, cap);
    return taken.map((c) => ({
      key: c.key,
      name: c.name,
      color: c.color,
      accountId: c.accountId,
      rank: c.rank,
    }));
  }

  beginRunning(): void {
    this.world.commitSpawns();
    this.phase = "running";
    this.spawnEndsAt = null;
    this.sendSnapshots();
    this.startTimer();
  }

  returnToLobby(): void {
    this.stopTimer();
    const mask = loadWorldMask();
    this.world = new World(mask.land, mask.w, mask.h);
    this.phase = "lobby";
    this.resultsEndsAt = null;
    this.spawnEndsAt = null;
    this.countdownEndsAt = null;
    this.leavers.clear();
    for (const c of this.clients.values()) {
      c.playerId = null;
      c.spectating = false;
    }
    this.ensureCountdown();
    this.broadcastLobby();
    for (const c of this.clients.values()) this.send(c.ws, this.welcome(c));
  }

  flushLeavers(): void {
    const now = Date.now();
    for (const [key, row] of this.leavers) {
      if (now - row.at < LEAVE_GRACE_MS) continue;
      if (![...this.clients.values()].some((c) => c.key === key && c.playerId === row.playerId)) {
        this.world.markLeaver(key);
      }
      this.leavers.delete(key);
    }
  }

  startTimer(): void {
    this.stopTimer();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  tick(): void {
    if (this.phase !== "running" || !this.world.running) {
      if (this.world.winnerId !== null) this.finishMatch();
      else this.stopTimer();
      return;
    }
    runBots(this.world);
    this.world.step();
    this.sendTicks();
    if (this.world.winnerId !== null) this.finishMatch();
  }

  finishMatch(): void {
    this.stopTimer();
    if (this.phase === "results") return;
    this.phase = "results";
    this.resultsEndsAt = Date.now() + RESULTS_MS;
    this.broadcast({
      type: "over",
      winnerId: this.world.winnerId ?? 0,
      reason: this.world.winReason ?? "conquest",
      players: this.world.publicPlayers(),
      nextLobbyInMs: RESULTS_MS,
    });
    if (!this.recording) {
      this.recording = true;
      void recordMatch(this.world).finally(() => {
        this.recording = false;
      });
    }
  }

  sendSpawn(client: Client): void {
    this.send(client.ws, {
      type: "spawnPhase",
      you: client.playerId ?? 0,
      endsAt: this.spawnEndsAt ?? Date.now() + SPAWN_PICK_MS,
      players: this.world.publicPlayers(),
      picks: this.world.publicPicks(),
    });
  }

  broadcastSpawnPicks(): void {
    const now = Date.now();
    if (now - this.lastSpawnBroadcast < 80) return;
    this.lastSpawnBroadcast = now;
    const picks = this.world.publicPicks();
    this.broadcast({ type: "spawnPicks", picks });
  }

  sendSnapshots(): void {
    const players = this.world.publicPlayers();
    const attacks = this.world.publicAttacks();
    const boats = this.world.publicBoats();
    const truces = this.world.publicTruces();
    const owned = this.world.encodeOwned();
    for (const c of this.clients.values()) {
      this.send(c.ws, {
        type: "snapshot",
        you: c.playerId ?? 0,
        players,
        attacks,
        boats,
        truces,
        stats: this.world.stats(c.playerId ?? 0),
        owned,
        spectating: !c.playerId,
      });
    }
  }

  sendSnapshot(client: Client, spectating: boolean): void {
    this.send(client.ws, {
      type: "snapshot",
      you: client.playerId ?? 0,
      players: this.world.publicPlayers(),
      attacks: this.world.publicAttacks(),
      boats: this.world.publicBoats(),
      truces: this.world.publicTruces(),
      stats: this.world.stats(client.playerId ?? 0),
      owned: this.world.encodeOwned(),
      spectating,
    });
  }

  sendTicks(): void {
    const players = this.world.publicPlayers();
    const attacks = this.world.publicAttacks();
    const boats = this.world.publicBoats();
    const truces = this.world.publicTruces();
    const deltas = this.world.deltas;
    for (const c of this.clients.values()) {
      if (!c.playerId && !c.spectating) continue;
      this.send(c.ws, {
        type: "tick",
        you: c.playerId ?? 0,
        players,
        attacks,
        boats,
        truces,
        stats: this.world.stats(c.playerId ?? 0),
        deltas,
      });
    }
  }

  lobbyPlayers(): LobbyPlayer[] {
    const out: LobbyPlayer[] = [];
    let i = 1;
    for (const c of this.clients.values()) {
      if (!c.ready && this.phase === "lobby") continue;
      out.push({
        id: c.playerId ?? i++,
        name: c.name,
        color: c.color,
        rank: c.rank,
        ready: c.ready,
      });
    }
    return out;
  }

  startsInMs(): number {
    if (this.phase !== "lobby") return -1;
    if (!this.countdownEndsAt) return 0;
    return Math.max(0, this.countdownEndsAt - Date.now());
  }

  welcome(client: Client): ServerMessage {
    return {
      type: "welcome",
      sessionKey: client.key,
      playerId: client.playerId ?? 0,
      inGame: this.phase === "running" || this.phase === "spawn",
      phase: this.phase,
      lobbyPlayers: this.lobbyPlayers(),
      mapW: this.world.w,
      mapH: this.world.h,
      hostHint: this.hostHint,
      startsInMs: this.startsInMs(),
      auth: client.profile,
    };
  }

  broadcastLobby(): void {
    this.broadcast({
      type: "lobby",
      players: this.lobbyPlayers(),
      startsInMs: this.startsInMs(),
      phase: this.phase,
    });
  }

  broadcast(msg: ServerMessage): void {
    for (const c of this.clients.values()) this.send(c.ws, msg);
  }

  send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }
}

function clampNum(n: unknown, min: number, max: number): number | null {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

function clampInt(n: unknown, min: number, max: number): number | null {
  const v = clampNum(n, min, max);
  return v == null ? null : Math.floor(v);
}
