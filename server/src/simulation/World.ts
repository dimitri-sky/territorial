import {
  BOAT_RELOCATE_FEE,
  BOAT_SPAWN_FEE,
  DEFAULT_ATTACK_PCT,
  DEFAULT_NATIONS,
  MAX_ATTACK_PCT,
  MIN_SPAWN_DISTANCE,
  PEACE_MAX_ELECTORS,
  PEACE_MIN_FRAC,
  PLAYER_PALETTE,
  SLIVER_BEACHHEAD_CAP,
  SLIVER_PINCH_PASSES,
  SPAWN_RADIUS,
  STARTING_BALANCE_MULT,
  UNOWNED_ID,
  WATER_ID,
  WIN_LAND_FRAC,
  ZERO_BOAT_TROOPS,
  applyIncome,
  applyInterest,
  ATTACK_COOLDOWN_TICKS,
  beatIndex,
  beatsCompleted,
  boatAttritionPerTick,
  boatSpeedPerTick,
  buildNavGrid,
  captureCreditPerTick,
  cellsToWaypoints,
  clampBalance,
  commitTroops,
  encodeOwnedRuns,
  findWaterPath,
  IDLE_BOAT_BEATS,
  interestRate,
  isBeatTick,
  isIdleOrphan,
  isLandTick,
  isPinched,
  majorityOwner,
  pixelCost,
  pixelToCell,
  sanitizeName,
  spawnDistanceOk,
  type NavGrid,
} from "@worldclaim/shared";
import type { AttackPublic, BoatPublic, GameStats, PlayerPublic, SpawnPick, TrucePublic } from "@worldclaim/shared";

export interface HumanJoin {
  key: string;
  name: string;
  color: number;
  accountId?: string | null;
  rank?: string;
}

export interface AttackState {
  id: number;
  attackerId: number;
  targetId: number;
  remaining: number;
  frontier: number[];
  kind: "land" | "boat-land";
  layerCredit: number;
}

export interface BoatState {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  cargo: number;
  mode: "move" | "attack";
  path: number[];
  leg: number;
  targetIdx: number;
  heading: number;
  idleBeats: number;
}

export interface PlayerState {
  id: number;
  name: string;
  color: number;
  balance: number;
  away: number;
  pixels: number;
  sumX: number;
  sumY: number;
  interest: number;
  isBot: boolean;
  isLeaver: boolean;
  isHuman: boolean;
  alive: boolean;
  attackPercent: number;
  clientKey: string | null;
  coastCount: number;
  peakPixels: number;
  eliminatedAtTick: number;
  accountId: string | null;
  rank: string;
}

const BOT_NAMES = [
  "Northwind", "Redfen", "Ashvale", "Ironmere", "Goldbar", "Seahaven", "Dustholm",
  "Frostwick", "Sunreach", "Mossbank", "Ravencair", "Silverfen", "Stormlow", "Brightmarsh",
  "Oakspire", "Nightford", "Cinderbay", "Wolfrun", "Pearlholt", "Emberlyn", "Thornwick",
  "Skyharbor", "Duskfen", "Copperfield", "Mistwatch", "Larkstone", "Brinegate", "Hawkwell",
  "Snowmere", "Violetreed", "Amberfall", "Grimholt", "Fairshore", "Nettleford", "Starfen",
  "Boarwood", "Kestrel", "Pinecrest", "Lowbarrow", "Highmere", "Sageford", "Coralwick",
  "Rookhaven", "Dawnridge", "Flintmoor", "Willowmere", "Sandwatch", "Glimmerow",
];

export class World {
  readonly w: number;
  readonly h: number;
  readonly land: Uint8Array;
  readonly owners: Uint16Array;
  readonly landIndices: number[];
  readonly totalLand: number;
  readonly nav: NavGrid;

  private borderCacheBeat = -1;
  private borderCache = new Map<number, number[]>();
  private mark = new Uint32Array(0);
  private markGen = 1;
  private pixelsOf = new Map<number, Set<number>>();
  private dirty = new Set<number>();
  private dirtyPlayers = new Set<number>();
  private attrition = boatAttritionPerTick();
  private boatStep = boatSpeedPerTick();
  private attackCooldown = new Map<string, number>();

  players: PlayerState[] = [];
  attacks: AttackState[] = [];
  boats: BoatState[] = [];
  truces = new Set<string>();
  pendingTruce = new Set<string>();
  peaceVotes = new Set<number>();
  pendingPicks = new Map<number, { x: number; y: number }>();
  tick = 0;
  winnerId: number | null = null;
  winReason: "conquest" | "peace" | null = null;
  running = false;

  deltas: number[] = [];
  nextAttackId = 1;
  nextBoatId = 1;
  nextPlayerId = 1;

  constructor(land: Uint8Array, w: number, h: number) {
    this.land = land;
    this.w = w;
    this.h = h;
    this.owners = new Uint16Array(w * h);
    this.landIndices = [];
    for (let i = 0; i < land.length; i++) {
      if (land[i]) this.landIndices.push(i);
      else this.owners[i] = WATER_ID;
    }
    this.totalLand = this.landIndices.length;
    this.nav = buildNavGrid(land, w, h);
    this.mark = new Uint32Array(w * h);
  }

  idx(x: number, y: number): number {
    return y * this.w + x;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }

  neighbors(index: number, visit: (n: number) => void): void {
    const x = index % this.w;
    const y = (index / this.w) | 0;
    if (x > 0) visit(index - 1);
    if (x < this.w - 1) visit(index + 1);
    if (y > 0) visit(index - this.w);
    if (y < this.h - 1) visit(index + this.w);
  }

  isCoastal(index: number): boolean {
    if (!this.land[index]) return false;
    let coast = false;
    this.neighbors(index, (n) => {
      if (!this.land[n]) coast = true;
    });
    return coast;
  }

  resetBoard(): void {
    this.players = [];
    this.attacks = [];
    this.boats = [];
    this.truces.clear();
    this.pendingTruce.clear();
    this.peaceVotes.clear();
    this.pendingPicks.clear();
    this.pixelsOf.clear();
    this.dirty.clear();
    this.dirtyPlayers.clear();
    this.tick = 0;
    this.winnerId = null;
    this.winReason = null;
    this.nextAttackId = 1;
    this.nextBoatId = 1;
    this.nextPlayerId = 1;
    this.deltas = [];
    this.running = false;
    this.borderCacheBeat = -1;
    this.borderCache.clear();
    this.attackCooldown.clear();
    for (let i = 0; i < this.owners.length; i++) {
      this.owners[i] = this.land[i] ? UNOWNED_ID : WATER_ID;
    }
  }

  start(humans: HumanJoin[], nations = DEFAULT_NATIONS): void {
    const picks = this.prepare(humans, nations);
    this.commitSpawns(picks);
  }

  prepare(humans: HumanJoin[], nations = DEFAULT_NATIONS): Map<number, { x: number; y: number }> {
    this.resetBoard();
    const maxSlots = PLAYER_PALETTE.length;
    const humanCount = Math.min(humans.length, maxSlots);
    const target = Math.min(Math.max(humanCount, nations), maxSlots);
    const usedColors = new Set<number>();
    const spawns: Array<{ x: number; y: number }> = [];
    const picks = new Map<number, { x: number; y: number }>();

    for (let i = 0; i < target; i++) {
      const human = i < humanCount ? humans[i] : undefined;
      const isHuman = Boolean(human);
      const id = this.nextPlayerId++;
      let color = isHuman ? human!.color & 0xffffff : PLAYER_PALETTE[(id * 7) % PLAYER_PALETTE.length];
      if (usedColors.has(color) || color === 0) {
        color = PLAYER_PALETTE[(id * 11) % PLAYER_PALETTE.length];
      }
      usedColors.add(color);

      const spawn = this.pickSpawn(spawns);
      if (!spawn) break;
      spawns.push(spawn);
      picks.set(id, spawn);
      this.pendingPicks.set(id, spawn);

      const p: PlayerState = {
        id,
        name: isHuman ? sanitizeName(human!.name) : BOT_NAMES[(id - 1) % BOT_NAMES.length],
        color,
        balance: 0,
        away: 0,
        pixels: 0,
        sumX: 0,
        sumY: 0,
        interest: 0,
        isBot: !isHuman,
        isLeaver: false,
        isHuman,
        alive: true,
        attackPercent: isHuman ? DEFAULT_ATTACK_PCT : 0.5,
        clientKey: isHuman ? human!.key : null,
        coastCount: 0,
        peakPixels: 0,
        eliminatedAtTick: 0,
        accountId: human?.accountId ?? null,
        rank: human?.rank ?? (isHuman ? "Unranked" : ""),
      };
      this.players.push(p);
    }
    return picks;
  }

  commitSpawns(picks?: Map<number, { x: number; y: number }>): void {
    const used = picks ?? this.pendingPicks;
    this.deltas = [];
    for (const p of this.players) {
      const spawn = used.get(p.id) ?? this.pendingPicks.get(p.id);
      if (!spawn) continue;
      this.paintDisk(spawn.x, spawn.y, SPAWN_RADIUS, p.id);
      if (p.pixels === 0) this.setOwner(this.idx(spawn.x, spawn.y), p.id);
      p.balance = Math.max(20, p.pixels * STARTING_BALANCE_MULT);
      p.peakPixels = p.pixels;
    }
    this.pendingPicks = new Map(used);
    this.running = true;
    this.tick = 0;
    this.dirty.clear();
    this.dirtyPlayers.clear();
  }

  setSpawnPick(playerId: number, x: number, y: number): string | null {
    const p = this.player(playerId);
    if (!p || p.isBot) return "Can't pick";
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (!this.inBounds(gx, gy)) return "Off the map";
    const i = this.idx(gx, gy);
    if (!this.land[i]) return "Need land";
    const others: Array<{ x: number; y: number }> = [];
    for (const [id, pick] of this.pendingPicks) {
      if (id === playerId) continue;
      others.push(pick);
    }
    if (!spawnDistanceOk(gx, gy, others, MIN_SPAWN_DISTANCE)) return "Too close to another spawn";
    this.pendingPicks.set(playerId, { x: gx, y: gy });
    return null;
  }

  publicPicks(): SpawnPick[] {
    return [...this.pendingPicks.entries()].map(([playerId, p]) => ({ playerId, x: p.x, y: p.y }));
  }

  pickSpawn(existing: Array<{ x: number; y: number }>): { x: number; y: number } | null {
    const land = this.landIndices;
    for (let attempt = 0; attempt < 800; attempt++) {
      const index = land[(Math.random() * land.length) | 0];
      const x = index % this.w;
      const y = (index / this.w) | 0;
      if (this.owners[index] !== UNOWNED_ID) continue;
      if (spawnDistanceOk(x, y, existing, MIN_SPAWN_DISTANCE)) return { x, y };
    }
    return null;
  }

  paintDisk(cx: number, cy: number, r: number, owner: number): void {
    const r2 = r * r;
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (!this.inBounds(x, y)) continue;
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > r2) continue;
        const i = this.idx(x, y);
        if (!this.land[i] || this.owners[i] !== UNOWNED_ID) continue;
        this.setOwner(i, owner);
      }
    }
  }

  setOwner(index: number, owner: number): void {
    const prev = this.owners[index];
    if (prev === owner) return;
    const x = index % this.w;
    const y = (index / this.w) | 0;
    if (prev > 0 && prev !== WATER_ID) {
      const p = this.player(prev);
      if (p) {
        p.pixels--;
        p.sumX -= x;
        p.sumY -= y;
        if (this.isCoastal(index)) p.coastCount = Math.max(0, p.coastCount - 1);
        if (p.pixels <= 0) {
          p.pixels = 0;
          p.sumX = 0;
          p.sumY = 0;
          p.coastCount = 0;
        }
        p.balance = clampBalance(p.balance, p.pixels);
        if (p.away > p.balance) p.away = p.balance;
      }
      this.pixelsOf.get(prev)?.delete(index);
      this.dirtyPlayers.add(prev);
    }
    this.owners[index] = owner;
    if (owner > 0 && owner !== WATER_ID) {
      const p = this.player(owner);
      if (p) {
        p.pixels++;
        p.sumX += x;
        p.sumY += y;
        if (this.isCoastal(index)) p.coastCount++;
        if (p.pixels > p.peakPixels) p.peakPixels = p.pixels;
      }
      let set = this.pixelsOf.get(owner);
      if (!set) {
        set = new Set();
        this.pixelsOf.set(owner, set);
      }
      set.add(index);
      this.dirtyPlayers.add(owner);
    }
    this.deltas.push(index, owner);
    this.dirty.add(index);
  }

  player(id: number): PlayerState | undefined {
    return this.players.find((p) => p.id === id);
  }

  recomputeAway(): void {
    for (const p of this.players) p.away = 0;
    for (const a of this.attacks) {
      const p = this.player(a.attackerId);
      if (p) p.away += a.remaining;
    }
    for (const b of this.boats) {
      const p = this.player(b.ownerId);
      if (p) p.away += b.cargo;
    }
    for (const p of this.players) {
      if (p.away > p.balance) p.away = p.balance;
    }
  }

  step(): void {
    if (!this.running || this.winnerId !== null) return;
    this.deltas = [];

    if (isBeatTick(this.tick)) {
      const beat = beatIndex(this.tick);
      for (const p of this.players) {
        if (!p.alive && p.pixels <= 0 && !this.boats.some((b) => b.ownerId === p.id)) continue;
        p.interest = interestRate(p.pixels, this.totalLand, p.balance, beat);
        p.balance = applyInterest(p.balance, p.away, p.interest);
      }
      if (isLandTick(beat)) {
        for (const p of this.players) {
          if (p.pixels <= 0) continue;
          p.balance = applyIncome(p.balance, p.pixels);
        }
      }
    }

    this.recomputeAway();
    this.advanceAttacks();
    this.pruneSlivers();
    this.advanceBoats();
    this.refreshAlive();
    this.checkWin();
    this.tick++;
  }

  home(p: PlayerState): number {
    return Math.max(0, p.balance - p.away);
  }

  hasTruce(a: number, b: number): boolean {
    return this.truces.has(truceKey(a, b));
  }

  cooldownKey(attackerId: number, targetId: number): string {
    return `${attackerId}:${targetId}`;
  }

  setAttackCooldown(attackerId: number, targetId: number): void {
    this.attackCooldown.set(this.cooldownKey(attackerId, targetId), this.tick + ATTACK_COOLDOWN_TICKS);
  }

  onAttackCooldown(attackerId: number, targetId: number): boolean {
    const until = this.attackCooldown.get(this.cooldownKey(attackerId, targetId));
    return until != null && this.tick < until;
  }

  landAttackVs(playerId: number, targetId: number): AttackState | undefined {
    return this.attacks.find((a) => a.attackerId === playerId && a.targetId === targetId && a.kind === "land");
  }

  isBeingAttackedBy(defenderId: number, attackerId: number): boolean {
    if (this.attacks.some((a) => a.attackerId === attackerId && a.targetId === defenderId)) return true;
    for (const b of this.boats) {
      if (b.ownerId !== attackerId || b.mode !== "attack" || b.targetIdx < 0) continue;
      const o = this.owners[b.targetIdx];
      const tid = o === WATER_ID ? UNOWNED_ID : o;
      if (tid === defenderId) return true;
    }
    return false;
  }

  boatAttackingTarget(playerId: number, targetId: number): boolean {
    for (const b of this.boats) {
      if (b.ownerId !== playerId || b.mode !== "attack" || b.targetIdx < 0) continue;
      const o = this.owners[b.targetIdx];
      const tid = o === WATER_ID ? UNOWNED_ID : o;
      if (tid === targetId) return true;
    }
    return false;
  }

  startLandAttack(playerId: number, targetId: number, percent = -1, frontier?: number[]): boolean {
    return this.beginLandAttack(playerId, targetId, percent, frontier) === null;
  }

  beginLandAttack(playerId: number, targetId: number, percent = -1, frontier?: number[]): string | null {
    const p = this.player(playerId);
    if (!p || !p.alive || this.winnerId !== null) return "Can't attack";
    if (targetId === playerId) return "Can't attack there";
    if (targetId !== UNOWNED_ID) {
      if (this.hasTruce(playerId, targetId)) return "Truce";
      if (this.isBeingAttackedBy(playerId, targetId)) return "They're attacking you";
      const t = this.player(targetId);
      if (!t || (!t.alive && t.pixels <= 0)) return "Can't attack there";
    }
    if (this.onAttackCooldown(playerId, targetId)) return "Too soon";
    const front = frontier ?? this.borderPixels(playerId, targetId);
    if (front.length === 0) return "Can't attack there";
    const pct = percent >= 0 ? percent : p.attackPercent;
    const committed = commitTroops(this.home(p), pct);
    if (committed < 1) return "Not enough troops";
    const existing = this.landAttackVs(playerId, targetId);
    if (existing) {
      if (targetId !== UNOWNED_ID) return "Already attacking";
      existing.remaining += committed;
      p.away += committed;
      existing.frontier = this.borderPixels(playerId, targetId);
      return null;
    }
    if (targetId !== UNOWNED_ID && this.boatAttackingTarget(playerId, targetId)) return "Already attacking";
    const attack: AttackState = {
      id: this.nextAttackId++,
      attackerId: playerId,
      targetId,
      remaining: committed,
      frontier: front,
      kind: "land",
      layerCredit: 0,
    };
    p.away += attack.remaining;
    this.attacks.push(attack);
    return null;
  }

  landFrontier(playerId: number, targetId: number, clickIdx: number): number[] {
    if (!this.land[clickIdx]) return [];
    const owner = this.owners[clickIdx];
    if (owner !== targetId) return [];
    return this.borderPixels(playerId, targetId);
  }

  boatTarget(clickIdx: number): number {
    if (!this.land[clickIdx]) return -1;
    const owner = this.owners[clickIdx];
    if (this.isCoastal(clickIdx)) return clickIdx;
    this.beginMark();
    const q = [clickIdx];
    this.mark[clickIdx] = this.markGen;
    let head = 0;
    while (head < q.length) {
      const i = q[head++];
      if (this.isCoastal(i)) return i;
      this.neighbors(i, (n) => {
        if (this.land[n] && this.owners[n] === owner && this.mark[n] !== this.markGen) {
          this.mark[n] = this.markGen;
          q.push(n);
        }
      });
    }
    return -1;
  }

  alreadyAttacking(playerId: number, targetId: number): boolean {
    if (this.attacks.some((a) => a.attackerId === playerId && a.targetId === targetId)) return true;
    return this.boatAttackingTarget(playerId, targetId);
  }

  startAttack(playerId: number, targetId: number, x: number, y: number): string | null {
    if (this.winnerId !== null) return "Game over";
    const p = this.player(playerId);
    if (!p || !p.alive) return "Can't attack";
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (!this.inBounds(gx, gy)) return "Can't attack there";
    const clickIdx = this.idx(gx, gy);
    if (this.land[clickIdx]) {
      const owner = this.owners[clickIdx];
      if (owner === playerId) return "Can't attack there";
      const tid = owner === WATER_ID ? targetId : owner;
      if (tid !== UNOWNED_ID && this.hasTruce(playerId, tid)) return "Truce";
      const frontier = this.landFrontier(playerId, tid, clickIdx);
      if (frontier.length > 0) return this.beginLandAttack(playerId, tid, -1, frontier);
      if (p.coastCount > 0) return this.spawnBoat(playerId, x, y);
      return "Need a land border or a coast";
    }
    return this.spawnBoat(playerId, x, y);
  }

  borderPixels(attackerId: number, targetId: number): number[] {
    const mine = this.pixelsOf.get(attackerId);
    if (!mine) return [];
    const seen = new Set<number>();
    const out: number[] = [];
    for (const i of mine) {
      this.neighbors(i, (n) => {
        if (this.owners[n] === targetId && this.land[n] && !seen.has(n)) {
          seen.add(n);
          out.push(n);
        }
      });
    }
    return out;
  }

  adjacentOwners(playerId: number): number[] {
    const mine = this.pixelsOf.get(playerId);
    if (!mine) return [];
    const found = new Set<number>();
    for (const i of mine) {
      this.neighbors(i, (n) => {
        if (!this.land[n]) return;
        const o = this.owners[n];
        if (o !== playerId) found.add(o);
      });
    }
    return [...found];
  }

  adjacentOwnersCached(playerId: number): number[] {
    const beat = beatIndex(this.tick);
    if (this.borderCacheBeat !== beat) {
      this.borderCache.clear();
      this.borderCacheBeat = beat;
    }
    let cached = this.borderCache.get(playerId);
    if (!cached) {
      cached = this.adjacentOwners(playerId);
      this.borderCache.set(playerId, cached);
    }
    return cached;
  }

  nearestOwnCoast(playerId: number, x: number, y: number): { x: number; y: number } | null {
    const mine = this.pixelsOf.get(playerId);
    if (!mine) return null;
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    for (const i of mine) {
      if (!this.isCoastal(i)) continue;
      const px = i % this.w;
      const py = (i / this.w) | 0;
      const d = (px - x) * (px - x) + (py - y) * (py - y);
      if (d < bestD) {
        bestD = d;
        best = { x: px, y: py };
      }
    }
    return best;
  }

  advanceAttacks(): void {
    const keep: AttackState[] = [];
    for (const attack of this.attacks) {
      const attacker = this.player(attack.attackerId);
      if (!attacker) continue;
      attack.layerCredit += captureCreditPerTick(attacker.pixels);
      let layers = Math.floor(attack.layerCredit);
      attack.layerCredit -= layers;
      let starved = false;
      for (let layer = 0; layer < layers && !starved; layer++) {
        if (attack.kind === "land") {
          attack.frontier = this.borderPixels(attack.attackerId, attack.targetId);
        }
        if (attack.frontier.length === 0) break;
        if (attack.remaining < 1 && attack.kind === "land") break;
        const next: number[] = [];
        const seen = new Set<number>();
        let captured = 0;
        for (const index of attack.frontier) {
          if (this.owners[index] !== attack.targetId || !this.land[index]) continue;
          const defender = attack.targetId === UNOWNED_ID ? undefined : this.player(attack.targetId);
          const unowned = !defender;
          const cost = pixelCost(defender ? this.home(defender) : 0, defender?.pixels ?? 0, unowned);
          if (attack.remaining < cost) {
            starved = true;
            break;
          }
          attack.remaining -= cost;
          attacker.balance = Math.max(0, attacker.balance - cost);
          if (defender && defender.pixels > 0) {
            defender.balance = Math.max(0, defender.balance - Math.min(defender.balance, cost / 2));
          }
          this.setOwner(index, attacker.id);
          captured++;
          this.neighbors(index, (n) => {
            if (this.land[n] && this.owners[n] === attack.targetId && !seen.has(n)) {
              seen.add(n);
              next.push(n);
            }
          });
        }
        if (!starved && attack.kind !== "land") attack.frontier = next;
        if (captured === 0 && !starved) break;
      }
      if (starved) {
        this.setAttackCooldown(attack.attackerId, attack.targetId);
        continue;
      }
      if (attack.kind === "land") {
        attack.frontier = this.borderPixels(attack.attackerId, attack.targetId);
      }
      if (attack.remaining >= 1 && attack.frontier.length > 0) keep.push(attack);
      else this.setAttackCooldown(attack.attackerId, attack.targetId);
    }
    this.attacks = keep;
    this.recomputeAway();
  }

  pruneSlivers(): void {
    if (!isBeatTick(this.tick) || this.tick === 0 || this.winnerId !== null) return;
    const dirty = this.dirty;
    const dirtyPlayers = this.dirtyPlayers;
    this.dirty = new Set();
    this.dirtyPlayers = new Set();
    if (dirty.size === 0) return;

    const halo = new Set<number>();
    for (const i of dirty) {
      halo.add(i);
      this.neighbors(i, (n) => {
        halo.add(n);
        this.neighbors(n, (n2) => halo.add(n2));
      });
    }

    const protectedSet = this.beachheadProtected();
    for (const pid of dirtyPlayers) {
      if (pid === UNOWNED_ID || pid === WATER_ID) continue;
      const pixels = this.pixelsOf.get(pid);
      if (!pixels || pixels.size === 0) continue;
      this.dissolveOrphans(pid, pixels, protectedSet);
    }

    for (let pass = 0; pass < SLIVER_PINCH_PASSES; pass++) {
      const flips: Array<{ i: number; owner: number }> = [];
      for (const i of halo) {
        if (!this.land[i]) continue;
        const o = this.owners[i];
        if (o === UNOWNED_ID || o === WATER_ID) continue;
        if (protectedSet.has(i)) continue;
        if (!isPinched(this.owners, this.land, this.w, this.h, i)) continue;
        flips.push({ i, owner: majorityOwner(this.owners, this.land, this.w, this.h, i) });
      }
      if (!flips.length) break;
      for (const f of flips) {
        if (this.owners[f.i] === UNOWNED_ID || this.owners[f.i] === WATER_ID) continue;
        if (protectedSet.has(f.i)) continue;
        if (this.owners[f.i] === f.owner) continue;
        this.setOwner(f.i, f.owner);
      }
    }
  }

  beachheadProtected(): Set<number> {
    const out = new Set<number>();
    for (const attack of this.attacks) {
      const attacker = attack.attackerId;
      for (const f of attack.frontier) {
        this.neighbors(f, (n) => {
          if (this.owners[n] !== attacker || !this.land[n]) return;
          if (out.has(n)) return;
          this.beginMark();
          const q = [n];
          this.mark[n] = this.markGen;
          let head = 0;
          while (head < q.length && q.length < SLIVER_BEACHHEAD_CAP) {
            const i = q[head++];
            out.add(i);
            this.neighbors(i, (n2) => {
              if (this.owners[n2] !== attacker || !this.land[n2]) return;
              if (this.mark[n2] === this.markGen) return;
              this.mark[n2] = this.markGen;
              q.push(n2);
            });
          }
          for (; head < q.length; head++) out.add(q[head]);
        });
      }
    }
    return out;
  }

  dissolveOrphans(playerId: number, pixels: Set<number>, protectedSet: Set<number>): void {
    this.beginMark();
    const components: number[][] = [];
    for (const start of pixels) {
      if (this.owners[start] !== playerId) continue;
      if (this.mark[start] === this.markGen) continue;
      const comp: number[] = [];
      const q = [start];
      this.mark[start] = this.markGen;
      let head = 0;
      while (head < q.length) {
        const i = q[head++];
        comp.push(i);
        this.neighbors(i, (n) => {
          if (this.owners[n] !== playerId || !this.land[n]) return;
          if (this.mark[n] === this.markGen) return;
          this.mark[n] = this.markGen;
          q.push(n);
        });
      }
      components.push(comp);
    }
    let maxSize = 0;
    for (const c of components) if (c.length > maxSize) maxSize = c.length;
    for (const comp of components) {
      const touches = comp.some((i) => protectedSet.has(i));
      if (!isIdleOrphan(comp.length, maxSize, touches)) continue;
      for (const i of comp) {
        if (this.owners[i] !== playerId) continue;
        this.setOwner(i, majorityOwner(this.owners, this.land, this.w, this.h, i));
      }
    }
  }

  cancelAttack(playerId: number, attackId: number): boolean {
    const idx = this.attacks.findIndex((a) => a.id === attackId && a.attackerId === playerId);
    if (idx < 0) return false;
    const attack = this.attacks[idx];
    this.setAttackCooldown(attack.attackerId, attack.targetId);
    this.attacks.splice(idx, 1);
    this.recomputeAway();
    return true;
  }

  spawnBoat(playerId: number, tx: number, ty: number): string | null {
    const p = this.player(playerId);
    if (!p || !p.alive) return "Can't launch a boat";
    const gx = Math.floor(tx);
    const gy = Math.floor(ty);
    if (!this.inBounds(gx, gy)) return "Can't launch a boat there";
    const start = this.nearestOwnCoast(playerId, gx, gy);
    if (!start) return "You need a coast to launch boats";

    const clickIdx = this.idx(gx, gy);
    let targetIdx = -1;
    let destX = gx + 0.5;
    let destY = gy + 0.5;
    if (this.land[clickIdx]) {
      targetIdx = this.boatTarget(clickIdx);
      if (targetIdx < 0) return "Can't reach that by sea";
      const water = this.waterAdjacent(targetIdx);
      if (water < 0) return "Can't reach that by sea";
      destX = (water % this.w) + 0.5;
      destY = ((water / this.w) | 0) + 0.5;
    } else {
      targetIdx = this.coastFromWater(clickIdx);
      if (targetIdx >= 0) {
        const water = this.waterAdjacent(targetIdx);
        if (water >= 0) {
          destX = (water % this.w) + 0.5;
          destY = ((water / this.w) | 0) + 0.5;
        }
      }
    }

    if (targetIdx >= 0) {
      const o = this.owners[targetIdx];
      const tid = o === WATER_ID ? UNOWNED_ID : o;
      if (tid !== UNOWNED_ID && this.hasTruce(playerId, tid)) return "Truce";
      if (tid !== UNOWNED_ID && this.isBeingAttackedBy(playerId, tid)) return "They're attacking you";
      if (this.onAttackCooldown(playerId, tid)) return "Too soon";
      if (tid !== UNOWNED_ID && this.alreadyAttacking(playerId, tid)) return "Already attacking";
    }

    const boat: BoatState = {
      id: this.nextBoatId,
      ownerId: playerId,
      x: start.x + 0.5,
      y: start.y + 0.5,
      tx: destX,
      ty: destY,
      cargo: 0,
      mode: "attack",
      path: [],
      leg: 0,
      targetIdx,
      heading: Math.atan2(destY - (start.y + 0.5), destX - (start.x + 0.5)),
      idleBeats: 0,
    };
    this.nudgeBoatToWater(boat);
    const path = this.waterRoute(boat.x, boat.y, destX, destY);
    if (!path) return "Can't reach that by sea";

    const fee = p.balance * BOAT_SPAWN_FEE;
    const committed = Math.max(commitTroops(this.home(p), p.attackPercent), p.attackPercent <= 0 ? ZERO_BOAT_TROOPS : 0);
    const cargo = Math.max(0, committed);
    if (cargo < 1) return "Not enough troops at home";
    p.balance = Math.max(0, p.balance - fee);
    p.away += cargo;
    boat.id = this.nextBoatId++;
    boat.cargo = cargo;
    boat.path = path;
    this.boats.push(boat);
    return null;
  }

  relocateBoat(playerId: number, boatId: number, x: number, y: number): boolean {
    const boat = this.boats.find((b) => b.id === boatId && b.ownerId === playerId);
    const p = this.player(playerId);
    if (!boat || !p) return false;
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (!this.inBounds(gx, gy) || this.land[this.idx(gx, gy)]) return false;
    const destX = gx + 0.5;
    const destY = gy + 0.5;
    const path = this.waterRoute(boat.x, boat.y, destX, destY);
    if (!path) return false;
    const fee = p.balance * BOAT_RELOCATE_FEE;
    p.balance = Math.max(0, p.balance - fee);
    boat.tx = destX;
    boat.ty = destY;
    boat.mode = "move";
    boat.path = path;
    boat.leg = 0;
    boat.targetIdx = -1;
    boat.idleBeats = 0;
    return true;
  }

  nudgeBoatToWater(boat: BoatState): void {
    const x = Math.floor(boat.x);
    const y = Math.floor(boat.y);
    if (this.inBounds(x, y) && !this.land[this.idx(x, y)]) return;
    const cx = Math.max(0, Math.min(this.w - 1, x));
    const cy = Math.max(0, Math.min(this.h - 1, y));
    this.neighbors(this.idx(cx, cy), (n) => {
      if (!this.land[n]) {
        boat.x = (n % this.w) + 0.5;
        boat.y = ((n / this.w) | 0) + 0.5;
      }
    });
  }

  waterAdjacent(landIdx: number): number {
    let found = -1;
    this.neighbors(landIdx, (n) => {
      if (!this.land[n] && found < 0) found = n;
    });
    return found;
  }

  coastFromWater(waterIdx: number): number {
    if (this.land[waterIdx]) return -1;
    this.beginMark();
    const q = [waterIdx];
    this.mark[waterIdx] = this.markGen;
    let head = 0;
    const cap = 50_000;
    while (head < q.length && head < cap) {
      const i = q[head++];
      let land = -1;
      this.neighbors(i, (n) => {
        if (this.land[n] && land < 0) land = n;
        else if (!this.land[n] && this.mark[n] !== this.markGen) {
          this.mark[n] = this.markGen;
          q.push(n);
        }
      });
      if (land >= 0) return land;
    }
    return -1;
  }

  waterRoute(x0: number, y0: number, x1: number, y1: number): number[] | null {
    const gx0 = Math.floor(x0);
    const gy0 = Math.floor(y0);
    const gx1 = Math.floor(x1);
    const gy1 = Math.floor(y1);
    if (!this.inBounds(gx0, gy0) || !this.inBounds(gx1, gy1)) return null;
    const from = this.waterCellNear(gx0, gy0);
    const to = this.waterCellNear(gx1, gy1);
    if (from < 0 || to < 0) return null;
    const cells = findWaterPath(this.nav, from, to);
    if (!cells) return null;
    const pts = cellsToWaypoints(this.nav, cells, this.land, { x: gx0, y: gy0 }, { x: gx1, y: gy1 });
    return pts.map((p) => this.idx(p.x, p.y));
  }

  waterCellNear(x: number, y: number): number {
    const cell = pixelToCell(x, y, this.nav);
    if (this.nav.water[cell]) return cell;
    const cw = this.nav.cw;
    const n = [cell - 1, cell + 1, cell - cw, cell + cw];
    for (const c of n) {
      if (c >= 0 && c < this.nav.water.length && this.nav.water[c]) return c;
    }
    return -1;
  }

  beginMark(): void {
    this.markGen++;
    if (this.markGen === 0xffffffff) {
      this.mark.fill(0);
      this.markGen = 1;
    }
  }

  advanceBoats(): void {
    const keep: BoatState[] = [];
    const beat = isBeatTick(this.tick);
    for (const boat of this.boats) {
      const owner = this.player(boat.ownerId);
      if (!owner) continue;
      if (boat.leg < boat.path.length) {
        boat.cargo *= 1 - this.attrition;
        if (boat.cargo < 1) continue;
        let budget = this.boatStep;
        while (budget > 0 && boat.leg < boat.path.length) {
          const dest = boat.path[boat.leg];
          const dx = (dest % this.w) + 0.5 - boat.x;
          const dy = ((dest / this.w) | 0) + 0.5 - boat.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 0.5) {
            boat.leg++;
            continue;
          }
          const step = Math.min(1, budget, dist);
          boat.x += (dx / dist) * step;
          boat.y += (dy / dist) * step;
          boat.heading = lerpAngle(boat.heading, Math.atan2(dy, dx), 0.4);
          budget -= step;
        }
      }
      if (boat.leg >= boat.path.length) {
        if (boat.mode === "attack") {
          const land = boat.targetIdx >= 0 ? boat.targetIdx : this.nearestLand(boat.x, boat.y);
          if (land >= 0) {
            this.landBoat(boat, land);
            continue;
          }
        } else {
          if (beat) boat.idleBeats++;
          if (boat.idleBeats >= IDLE_BOAT_BEATS) {
            owner.balance += boat.cargo;
            boat.cargo = 0;
            continue;
          }
        }
      }
      keep.push(boat);
    }
    this.boats = keep;
    this.recomputeAway();
  }

  nearestLand(x: number, y: number): number {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    let best = -1;
    let bestD = 8;
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const px = cx + dx;
        const py = cy + dy;
        if (!this.inBounds(px, py)) continue;
        const i = this.idx(px, py);
        if (!this.land[i]) continue;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }
    return best;
  }

  landBoat(boat: BoatState, landIndex: number): void {
    const owner = this.player(boat.ownerId);
    if (!owner) return;
    const current = this.owners[landIndex];
    if (current === boat.ownerId) {
      owner.balance += boat.cargo;
      boat.cargo = 0;
      return;
    }
    const targetId = current === WATER_ID ? UNOWNED_ID : current;
    if (targetId !== UNOWNED_ID && this.hasTruce(boat.ownerId, targetId)) {
      owner.balance += boat.cargo;
      boat.cargo = 0;
      return;
    }
    this.attacks.push({
      id: this.nextAttackId++,
      attackerId: boat.ownerId,
      targetId,
      remaining: boat.cargo,
      frontier: [landIndex],
      kind: "boat-land",
      layerCredit: 0,
    });
    boat.cargo = 0;
  }

  refreshAlive(): void {
    for (const p of this.players) {
      const hasBoats = this.boats.some((b) => b.ownerId === p.id && b.cargo > 0);
      const alive = p.pixels > 0 || hasBoats;
      if (!alive && p.alive && p.eliminatedAtTick === 0) p.eliminatedAtTick = this.tick;
      if (alive) p.eliminatedAtTick = 0;
      p.alive = alive;
      if (!p.alive) {
        p.away = 0;
        this.attacks = this.attacks.filter((a) => a.attackerId !== p.id);
      }
    }
  }

  checkWin(): void {
    if (this.winnerId !== null || beatIndex(this.tick) < 8) return;
    const alive = this.players.filter((p) => p.alive);
    if (alive.length <= 1) {
      const winner = alive[0] ?? this.players.slice().sort((a, b) => b.pixels - a.pixels)[0];
      if (winner) {
        this.winnerId = winner.id;
        this.winReason = "conquest";
        this.running = false;
      }
      return;
    }
    const dominant = alive.find((p) => this.totalLand > 0 && p.pixels / this.totalLand >= WIN_LAND_FRAC);
    if (dominant) {
      this.winnerId = dominant.id;
      this.winReason = "conquest";
      this.running = false;
    }
  }

  peaceElectors(): number[] {
    const min = this.totalLand * PEACE_MIN_FRAC;
    return this.players
      .filter((p) => p.alive && p.isHuman && !p.isLeaver && p.pixels >= min)
      .sort((a, b) => b.pixels - a.pixels)
      .slice(0, PEACE_MAX_ELECTORS)
      .map((p) => p.id);
  }

  votePeace(playerId: number): string | null {
    const p = this.player(playerId);
    if (!p || !p.isHuman || p.isLeaver || !p.alive) return "Can't vote";
    const electors = this.peaceElectors();
    if (electors.length === 0 || !electors.includes(playerId)) {
      return "Own 10% of the map to vote";
    }
    this.peaceVotes.add(playerId);
    if (electors.every((id) => this.peaceVotes.has(id))) {
      const winner = this.players.filter((x) => x.alive).sort((a, b) => b.pixels - a.pixels)[0];
      if (winner) {
        this.winnerId = winner.id;
        this.winReason = "peace";
        this.running = false;
      }
    }
    return null;
  }

  requestTruce(from: number, to: number): boolean {
    if (from === to) return false;
    const key = truceKey(from, to);
    const pend = `p:${from}:${to}`;
    const other = `p:${to}:${from}`;
    if (this.pendingTruce.has(other) || this.truces.has(key)) {
      this.truces.add(key);
      this.pendingTruce.delete(other);
      this.pendingTruce.delete(pend);
      return true;
    }
    this.pendingTruce.add(pend);
    return true;
  }

  breakTruce(from: number, to: number): boolean {
    const key = truceKey(from, to);
    if (!this.truces.has(key)) return false;
    this.truces.delete(key);
    this.pendingTruce.delete(`p:${from}:${to}`);
    this.pendingTruce.delete(`p:${to}:${from}`);
    return true;
  }

  markLeaver(clientKey: string): void {
    const p = this.players.find((x) => x.clientKey === clientKey && x.isHuman);
    if (!p) return;
    p.isHuman = false;
    p.isBot = true;
    p.isLeaver = true;
    p.clientKey = null;
    if (!p.name.startsWith("[")) p.name = `[${p.name}]`;
  }

  reclaimHuman(clientKey: string, name: string, color: number): PlayerState | undefined {
    const p = this.players.find((x) => x.clientKey === clientKey);
    if (p) {
      p.isHuman = true;
      p.isBot = false;
      p.isLeaver = false;
      p.name = sanitizeName(name);
      p.color = color & 0xffffff;
      return p;
    }
    const leaver = this.players.find((x) => x.isLeaver && x.name.replace(/^\[|\]$/g, "") === sanitizeName(name));
    if (leaver) {
      leaver.isHuman = true;
      leaver.isBot = false;
      leaver.isLeaver = false;
      leaver.clientKey = clientKey;
      leaver.name = sanitizeName(name);
      leaver.color = color & 0xffffff;
      return leaver;
    }
    return undefined;
  }

  publicPlayers(): PlayerPublic[] {
    return this.players.map((p) => {
      const pick = p.pixels > 0 ? null : this.pendingPicks.get(p.id);
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        balance: p.balance,
        away: p.away,
        pixels: p.pixels,
        interest: p.interest,
        income: p.pixels,
        isBot: p.isBot,
        isLeaver: p.isLeaver,
        alive: p.alive,
        cx: p.pixels > 0 ? p.sumX / p.pixels : pick?.x ?? 0,
        cy: p.pixels > 0 ? p.sumY / p.pixels : pick?.y ?? 0,
        attackPercent: p.attackPercent,
        coastal: p.coastCount > 0,
        rank: p.rank,
      };
    });
  }

  publicAttacks(): AttackPublic[] {
    return this.attacks.map((a) => ({
      id: a.id,
      attackerId: a.attackerId,
      targetId: a.targetId,
      remaining: Math.floor(a.remaining),
      kind: a.kind,
    }));
  }

  publicBoats(): BoatPublic[] {
    return this.boats.map((b) => ({
      id: b.id,
      ownerId: b.ownerId,
      x: b.x,
      y: b.y,
      tx: b.tx,
      ty: b.ty,
      cargo: Math.floor(b.cargo),
      mode: b.mode,
      heading: b.heading,
    }));
  }

  publicTruces(): TrucePublic[] {
    const out: TrucePublic[] = [];
    for (const key of this.truces) {
      const [a, b] = key.split("-").map(Number);
      out.push({ a, b });
    }
    return out;
  }

  stats(youId: number): GameStats {
    const you = this.player(youId);
    return {
      tick: this.tick,
      beat: beatsCompleted(this.tick),
      totalLand: this.totalLand,
      playersLeft: this.players.filter((p) => p.alive).length,
      occupation: you && this.totalLand ? you.pixels / this.totalLand : 0,
      winnerId: this.winnerId,
      winReason: this.winReason,
      peaceVotes: [...this.peaceVotes],
      peaceElectors: this.peaceElectors(),
      borders: you?.isHuman ? this.adjacentOwnersCached(youId) : [],
    };
  }

  encodeOwned(): number[] {
    return encodeOwnedRuns(this.landIndices, this.owners);
  }

  ownerAt(x: number, y: number): number {
    if (!this.inBounds(x, y)) return WATER_ID;
    return this.owners[this.idx(x, y)];
  }

  setPercent(playerId: number, value: number): void {
    const p = this.player(playerId);
    if (!p) return;
    p.attackPercent = Math.max(0, Math.min(MAX_ATTACK_PCT, value));
  }
}

function truceKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
