import {
  DEFAULT_ATTACK_PCT,
  EMOTES,
  MAP_H,
  MAP_W,
  MAX_ATTACK_PCT,
  TICK_MS,
  TICKS_PER_CYCLE,
  UNOWNED_ID,
  WATER_ID,
  completedStepIndex,
  formatTroops,
  hexColor,
  isPeakIncome,
  sendStepIndex,
  WIN_LAND_FRAC,
  type AttackPublic,
  type BoatPublic,
  type Emote,
  type GameStats,
  type PlayerPublic,
  type SpawnPick,
  type TrucePublic,
} from "@worldclaim/shared";
import { MapRenderer } from "../render/MapRenderer.ts";
import type { Net } from "../net.ts";
import { ACTION_COLORS, ACTION_ICONS, coloredIconSvg, iconSvg } from "./icons.ts";

const DOUBLE_MS = 250;

type PendingClick = {
  owner: number;
  mx: number;
  my: number;
  sx: number;
  sy: number;
  timer: ReturnType<typeof setTimeout>;
};

type BoatTrack = { x: number; y: number; px: number; py: number; heading: number; pHeading: number; t: number };

export class InGame {
  root: HTMLElement;
  net: Net;
  renderer: MapRenderer;
  onLeave: () => void;
  onPlayAgain: () => void;
  you = 0;
  players: PlayerPublic[] = [];
  attacks: AttackPublic[] = [];
  boats: BoatPublic[] = [];
  truces: TrucePublic[] = [];
  picks: SpawnPick[] = [];
  stats: GameStats | null = null;
  phase: "spawn" | "playing" = "playing";
  spawnEndsAt = 0;
  spectating = false;
  selected: number | null = null;
  selectedBoat: number | null = null;
  popup: HTMLElement;
  emotes: HTMLElement;
  raf = 0;
  lastPayrollBeat = -1;
  lastHudBeat = -1;
  pending: PendingClick | null = null;
  hintTimer: ReturnType<typeof setTimeout> | null = null;
  boatTracks = new Map<number, BoatTrack>();
  lastTickAt = 0;
  private readonly inputAbort = new AbortController();

  constructor(root: HTMLElement, net: Net, canvas: HTMLCanvasElement, onLeave: () => void, onPlayAgain: () => void) {
    this.root = root;
    this.net = net;
    this.onLeave = onLeave;
    this.onPlayAgain = onPlayAgain;
    this.renderer = new MapRenderer(canvas);
    root.insertAdjacentHTML("beforeend", hudHtml());
    this.popup = root.querySelector("#popup")!;
    this.emotes = root.querySelector("#emotes")!;
    this.bind();
  }

  async init(): Promise<void> {
    this.renderer.resize();
    await this.renderer.load();
    window.addEventListener("resize", this.onResize);
    this.loop();
  }

  onResize = (): void => {
    this.renderer.resize();
  };

  loop = (): void => {
    this.renderer.draw(this.players, this.interpolatedBoats(), this.you, this.phase === "spawn" ? this.picks : []);
    if (this.phase === "spawn") this.syncSpawnBanner();
    this.raf = requestAnimationFrame(this.loop);
  };

  interpolatedBoats(): BoatPublic[] {
    if (this.phase === "spawn") return [];
    const now = performance.now();
    const a = Math.min(1, (now - this.lastTickAt) / TICK_MS);
    return this.boats.map((b) => {
      const t = this.boatTracks.get(b.id);
      if (!t) return b;
      return {
        ...b,
        x: t.px + (t.x - t.px) * a,
        y: t.py + (t.y - t.py) * a,
        heading: t.pHeading + shortAngle(t.heading - t.pHeading) * a,
      };
    });
  }

  trackBoats(boats: BoatPublic[]): void {
    const now = performance.now();
    this.lastTickAt = now;
    const seen = new Set<number>();
    for (const b of boats) {
      seen.add(b.id);
      const prev = this.boatTracks.get(b.id);
      this.boatTracks.set(b.id, {
        x: b.x,
        y: b.y,
        px: prev?.x ?? b.x,
        py: prev?.y ?? b.y,
        heading: b.heading,
        pHeading: prev?.heading ?? b.heading,
        t: now,
      });
    }
    for (const id of this.boatTracks.keys()) {
      if (!seen.has(id)) this.boatTracks.delete(id);
    }
  }

  teardown(): void {
    cancelAnimationFrame(this.raf);
    this.clearPending();
    if (this.hintTimer) clearTimeout(this.hintTimer);
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("keydown", this.onKey);
    this.inputAbort.abort();
    this.renderer.dispose();
    this.root.querySelector("#hudRoot")?.remove();
  }

  bind(): void {
    const c = this.renderer.canvas;
    c.addEventListener("pointerdown", (e) => {
      if (e.button === 0 || e.button === 2) {
        this.renderer.dragging = false;
        this.renderer.lastX = e.clientX;
        this.renderer.lastY = e.clientY;
        c.setPointerCapture(e.pointerId);
      }
    }, { signal: this.inputAbort.signal });
    c.addEventListener("pointermove", (e) => {
      const left = (e.buttons & 1) !== 0;
      const right = (e.buttons & 2) !== 0;
      if (!left && !right) return;
      const dx = e.clientX - this.renderer.lastX;
      const dy = e.clientY - this.renderer.lastY;
      if (Math.hypot(dx, dy) > 3) this.renderer.dragging = true;
      if (this.renderer.dragging) {
        this.clearPending();
        if (right) this.renderer.orbitByPixels(dx, dy);
        else this.renderer.panByPixels(dx, dy);
        this.renderer.lastX = e.clientX;
        this.renderer.lastY = e.clientY;
        c.classList.add("dragging");
      }
    }, { signal: this.inputAbort.signal });
    c.addEventListener("pointerup", (e) => {
      c.classList.remove("dragging");
      if (!this.renderer.dragging && e.button === 0) this.onClick(e.clientX, e.clientY);
      this.renderer.dragging = false;
      if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId);
    }, { signal: this.inputAbort.signal });
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.renderer.zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 1 / 1.12);
    }, { passive: false, signal: this.inputAbort.signal });
    c.addEventListener("contextmenu", (e) => e.preventDefault(), { signal: this.inputAbort.signal });

    rootPercent(this.root).addEventListener("input", () => {
      const el = rootPercent(this.root);
      let v = Number(el.value) / 100;
      if (v > MAX_ATTACK_PCT) {
        v = MAX_ATTACK_PCT;
        el.value = String(Math.round(MAX_ATTACK_PCT * 100));
      }
      this.net.send({ type: "setPercent", value: v });
      this.updateSendLabel(v);
    });
    this.root.querySelector("#peaceBtn")!.addEventListener("click", () => this.votePeace());
    this.root.querySelector("#leaveBtn")!.addEventListener("click", () => this.onLeave());
    this.root.querySelector("#resetBtn")!.addEventListener("click", () => this.resetGame());
    const lighting = this.root.querySelector<HTMLButtonElement>("#lightingBtn")!;
    lighting.textContent = this.renderer.lightingLabel();
    lighting.addEventListener("click", () => {
      lighting.textContent = this.renderer.cycleLightingMode();
    });
    this.root.querySelector("#again")!.addEventListener("click", () => this.resetGame());
    this.root.querySelector("#winMenu")!.addEventListener("click", () => this.onLeave());
    window.addEventListener("keydown", this.onKey);
  }

  onKey = (e: KeyboardEvent): void => {
    if (e.key === "r" || e.key === "R") {
      this.resetGame();
      return;
    }
    if (this.phase === "spawn") return;
    if (e.key === "p" || e.key === "P") this.votePeace();
    if (e.key === "h" || e.key === "H") this.centerOnYou();
    if (e.key === "t" || e.key === "T") this.renderer.toggleTopDown();
    if (e.key === "n" || e.key === "N") {
      const lighting = this.root.querySelector<HTMLButtonElement>("#lightingBtn");
      if (lighting) lighting.textContent = this.renderer.cycleLightingMode();
    }
  };

  clearPending(): void {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    this.pending = null;
  }

  sameTarget(owner: number, mx: number, my: number): boolean {
    if (!this.pending) return false;
    if (this.pending.owner !== owner) return false;
    if (owner !== UNOWNED_ID) return true;
    return Math.hypot(this.pending.mx - mx, this.pending.my - my) < 18;
  }

  sendAttack(owner: number, x: number, y: number): void {
    const tid = owner === UNOWNED_ID ? 0 : owner;
    if (tid !== 0 && this.attacks.some((a) => a.attackerId === tid && a.targetId === this.you)) {
      this.showHint("They're attacking you");
      return;
    }
    if (tid !== 0 && this.attacks.some((a) => a.attackerId === this.you && a.targetId === tid)) {
      this.showHint("Already attacking");
      return;
    }
    this.net.send({ type: "attack", targetId: tid, x, y });
    this.hideMenus();
  }

  sendBoat(x: number, y: number): void {
    this.net.send({ type: "boat", x, y });
    this.hideMenus();
  }

  isIncoming(owner: number): boolean {
    return this.attacks.some((a) => a.attackerId === owner && a.targetId === this.you);
  }

  resetGame(): void {
    this.net.send({ type: "reset" });
    this.showHint("Resetting match…");
  }

  votePeace(): void {
    const electors = this.stats?.peaceElectors ?? [];
    if (!electors.length || !electors.includes(this.you)) {
      this.showHint("Own 10% of the map to vote");
      return;
    }
    this.net.send({ type: "peace" });
  }

  showHint(text: string): void {
    const el = this.root.querySelector<HTMLElement>("#hudHint");
    if (!el) return;
    el.textContent = text;
    el.classList.remove("hidden");
    if (this.hintTimer) clearTimeout(this.hintTimer);
    this.hintTimer = setTimeout(() => el.classList.add("hidden"), 2400);
  }

  onClick(sx: number, sy: number): void {
    const { x, y } = this.renderer.screenToMap(sx, sy);
    const mx = Math.floor(x);
    const my = Math.floor(y);
    if (mx < 0 || my < 0 || mx >= MAP_W || my >= MAP_H) {
      this.clearPending();
      this.hideMenus();
      return;
    }
    if (this.phase === "spawn") {
      if (this.spectating || !this.you) return;
      this.net.send({ type: "pickSpawn", x: mx, y: my });
      return;
    }
    if (this.spectating || !this.you) return;

    const boat = this.renderer.hitBoat(x, y, this.boats);
    if (boat && boat.ownerId === this.you) {
      this.clearPending();
      this.selectedBoat = boat.id;
      this.selected = null;
      this.showPopup(sx, sy, { boat: true, owner: boat.ownerId, mx, my });
      return;
    }
    const owner = this.renderer.owners[my * MAP_W + mx];
    if (this.selectedBoat && owner === WATER_ID) {
      this.clearPending();
      this.net.send({ type: "relocateBoat", boatId: this.selectedBoat, x: mx + 0.5, y: my + 0.5 });
      this.selectedBoat = null;
      this.hideMenus();
      return;
    }
    if (owner === WATER_ID) {
      this.clearPending();
      this.hideMenus();
      const you = this.players.find((p) => p.id === this.you);
      if (you?.coastal) this.sendBoat(mx + 0.5, my + 0.5);
      return;
    }

    const attackable = owner !== this.you;
    if (attackable && this.sameTarget(owner, mx, my)) {
      this.clearPending();
      this.selected = owner;
      this.selectedBoat = null;
      this.sendAttack(owner, mx + 0.5, my + 0.5);
      return;
    }

    this.clearPending();
    this.selected = owner;
    this.selectedBoat = null;
    if (attackable) {
      this.pending = {
        owner,
        mx,
        my,
        sx,
        sy,
        timer: setTimeout(() => {
          const p = this.pending;
          this.pending = null;
          if (p) this.showPopup(p.sx, p.sy, { boat: false, owner: p.owner, mx: p.mx, my: p.my });
        }, DOUBLE_MS),
      };
      return;
    }
    this.showPopup(sx, sy, { boat: false, owner, mx, my });
  }

  hasTruce(other: number): boolean {
    return this.truces.some((t) => (t.a === this.you && t.b === other) || (t.b === this.you && t.a === other));
  }

  showPopup(sx: number, sy: number, info: { boat: boolean; owner: number; mx: number; my: number }): void {
    this.popup.style.left = `${sx}px`;
    this.popup.style.top = `${sy}px`;
    this.popup.classList.remove("hidden");
    this.popup.innerHTML = "";

    if (info.boat) {
      const hint = document.createElement("span");
      hint.className = "act-hint";
      hint.textContent = "Click water to steer";
      this.popup.append(hint);
      return;
    }

    const landAction = info.owner !== this.you && info.owner !== WATER_ID;
    if (landAction) {
      const you = this.players.find((p) => p.id === this.you);
      const borders = this.stats?.borders ?? [];
      const incoming = info.owner !== UNOWNED_ID && this.isIncoming(info.owner);
      const landRoute =
        info.owner === UNOWNED_ID
          ? borders.includes(UNOWNED_ID)
          : borders.includes(info.owner) || incoming;

      if (this.hasTruce(info.owner)) {
        const hint = document.createElement("span");
        hint.className = "act-hint";
        hint.textContent = "Truce";
        this.popup.append(hint);
        const brk = actionBtn("truce", "Break truce");
        brk.onclick = () => {
          this.net.send({ type: "breakTruce", targetId: info.owner });
          this.hideMenus();
        };
        this.popup.append(brk);
      } else if (incoming) {
        const hint = document.createElement("span");
        hint.className = "act-hint";
        hint.textContent = "They're attacking you";
        this.popup.append(hint);
      } else if (landRoute) {
        const main = actionBtn("attack", "Attack");
        main.onclick = () => this.sendAttack(info.owner, info.mx + 0.5, info.my + 0.5);
        this.popup.append(main);
      } else if (you?.coastal) {
        const boat = actionBtn("boat", "Boat");
        boat.onclick = () => this.sendAttack(info.owner, info.mx + 0.5, info.my + 0.5);
        this.popup.append(boat);
      } else {
        const hint = document.createElement("span");
        hint.className = "act-hint";
        hint.textContent = "No border and no coast";
        this.popup.append(hint);
      }

      if (info.owner !== UNOWNED_ID && !this.hasTruce(info.owner)) {
        const truce = actionBtn("truce", "Truce");
        truce.onclick = () => {
          this.net.send({ type: "truce", targetId: info.owner });
          this.hideMenus();
        };
        this.popup.append(truce);
      }
    }

    const emo = actionBtn("emote", "Emote");
    emo.onclick = () => this.showEmotes(sx, sy, info.owner === this.you ? null : info.owner);
    this.popup.append(emo);
  }

  showEmotes(sx: number, sy: number, to: number | null): void {
    this.emotes.classList.remove("hidden");
    this.emotes.style.left = `${sx}px`;
    this.emotes.style.top = `${sy + 12}px`;
    this.emotes.innerHTML = "";
    for (const e of EMOTES) {
      const b = document.createElement("button");
      b.textContent = e;
      b.title = e;
      b.setAttribute("aria-label", e);
      b.onclick = () => {
        this.net.send({ type: "emote", emote: e as Emote, targetId: to });
        this.hideMenus();
      };
      this.emotes.append(b);
    }
  }

  hideMenus(): void {
    this.popup.classList.add("hidden");
    this.emotes.classList.add("hidden");
  }

  centerOnYou(): void {
    const me = this.players.find((p) => p.id === this.you);
    const pick = this.picks.find((p) => p.playerId === this.you);
    const cx = me && me.pixels > 0 ? me.cx : pick?.x;
    const cy = me && me.pixels > 0 ? me.cy : pick?.y;
    if (cx == null || cy == null) return;
    this.renderer.focusOn(cx, cy, 3.2);
  }

  setPhase(phase: "spawn" | "playing"): void {
    this.phase = phase;
    this.root.querySelector("#hudRoot")?.classList.toggle("phase-spawn", phase === "spawn");
  }

  applySpawnPhase(you: number, players: PlayerPublic[], picks: SpawnPick[], endsAt: number): void {
    this.you = you;
    this.players = players;
    this.picks = picks;
    this.attacks = [];
    this.boats = [];
    this.truces = [];
    this.stats = null;
    this.boatTracks.clear();
    this.spawnEndsAt = endsAt;
    this.spectating = !you;
    this.renderer.owners.fill(0);
    this.renderer.rebuildOverlay(players);
    this.setPhase("spawn");
    this.syncHud(true);
    this.centerOnYou();
    const win = this.root.querySelector("#win");
    win?.classList.remove("show");
  }

  applyPicks(picks: SpawnPick[]): void {
    this.picks = picks;
    this.syncSpawnBanner();
  }

  applySnapshot(you: number, players: PlayerPublic[], attacks: AttackPublic[], boats: BoatPublic[], stats: GameStats, owned: number[], truces: TrucePublic[] = [], spectating = false): void {
    this.you = you;
    this.players = players;
    this.attacks = attacks;
    this.boats = boats;
    this.truces = truces;
    this.stats = stats;
    this.spectating = spectating || !you;
    this.picks = [];
    this.setPhase("playing");
    this.trackBoats(boats);
    this.renderer.applyOwned(owned, players);
    this.centerOnYou();
    this.syncHud(true);
    const win = this.root.querySelector("#win");
    win?.classList.remove("show");
  }

  applyTick(players: PlayerPublic[], attacks: AttackPublic[], boats: BoatPublic[], stats: GameStats, deltas: number[], truces: TrucePublic[] = []): void {
    this.players = players;
    this.attacks = attacks;
    this.boats = boats;
    this.truces = truces;
    this.stats = stats;
    this.setPhase("playing");
    this.picks = [];
    this.trackBoats(boats);
    if (deltas.length) this.renderer.applyDeltas(deltas, players);
    const beatChanged = stats.beat !== this.lastHudBeat;
    this.syncHud(beatChanged);
    this.lastHudBeat = stats.beat;
  }

  showEmote(from: number, emote: Emote): void {
    const p = this.players.find((x) => x.id === from);
    if (!p) return;
    const s = this.renderer.mapToScreen(p.cx, p.cy);
    const el = document.createElement("div");
    el.className = "float-emote";
    el.textContent = emote;
    el.style.left = `${s.x}px`;
    el.style.top = `${s.y}px`;
    document.body.append(el);
    setTimeout(() => el.remove(), 5600);
  }

  showWin(winnerId: number, reason: string): void {
    const w = this.players.find((p) => p.id === winnerId);
    const box = this.root.querySelector("#win")!;
    box.classList.add("show");
    this.root.querySelector("#winTitle")!.textContent = w ? `${w.name} wins` : "Game over";
    this.root.querySelector("#winReason")!.textContent =
      reason === "peace"
        ? "Peace"
        : w && this.stats && this.stats.totalLand > 0 && w.pixels / this.stats.totalLand >= WIN_LAND_FRAC
          ? "98% of the world"
          : "Last nation standing";
  }

  updateSendLabel(pct: number): void {
    const you = this.players.find((p) => p.id === this.you);
    const home = you ? Math.max(0, you.balance - you.away) : 0;
    const send = home * pct;
    this.root.querySelector("#pctLabel")!.textContent = `${Math.round(pct * 100)}%`;
    this.root.querySelector("#pctCount")!.textContent = formatTroops(send);
  }

  syncSpawnBanner(): void {
    const banner = this.root.querySelector<HTMLElement>("#spawnBanner");
    if (!banner) return;
    if (this.phase !== "spawn") {
      banner.classList.add("hidden");
      return;
    }
    banner.classList.remove("hidden");
    const left = Math.max(0, Math.ceil((this.spawnEndsAt - Date.now()) / 1000));
    banner.textContent = this.spectating
      ? `Spawn picking — ${left}s`
      : `Click the map to place your spawn · ${left}s`;
  }

  syncHud(full = false): void {
    this.syncSpawnBanner();
    const you = this.players.find((p) => p.id === this.you);
    if (you) document.documentElement.style.setProperty("--you", hexColor(you.color));
    if (!this.stats) {
      if (full) this.syncBoard();
      return;
    }
    if (you) {
      const packed = isPeakIncome(you.balance, you.pixels);
      const num = this.root.querySelector("#balNum")!;
      num.textContent = formatTroops(you.balance);
      num.classList.toggle("packed", packed);
      const home = Math.max(0, you.balance - you.away);
      const homePct = you.balance > 0 ? (home / you.balance) * 100 : 100;
      (this.root.querySelector("#homeFill") as HTMLElement).style.width = `${homePct}%`;
      const pct = Number(rootPercent(this.root).value) / 100;
      this.updateSendLabel(pct);
    }

    if (full && you) {
      const peace = this.root.querySelector<HTMLButtonElement>("#peaceBtn");
      if (peace) {
        const electors = this.stats.peaceElectors ?? [];
        const votes = electors.filter((id) => this.stats!.peaceVotes.includes(id)).length;
        peace.textContent = electors.length ? `Peace ${votes}/${electors.length}` : "Peace";
        peace.classList.toggle("voted", electors.includes(this.you) && this.stats.peaceVotes.includes(this.you));
        peace.disabled = electors.length === 0;
      }

      const cycle = completedStepIndex(this.stats.beat);
      const home = Math.max(0, you.balance - you.away);
      const sendIdx = sendStepIndex(you.attackPercent, home, you.pixels);
      const grow = Math.max(0, home * you.interest);
      const land = Math.max(0, you.pixels);
      this.root.querySelectorAll(".beats .beat").forEach((el, i) => {
        const last = i === TICKS_PER_CYCLE - 1;
        const gain = last ? grow + land : grow;
        const label = el.querySelector(".gain");
        if (label) label.textContent = plusPct(gain, you.balance);
        el.classList.toggle("on", cycle >= 0 && i <= cycle);
        el.classList.toggle("payday", last);
        el.classList.toggle("send", i === sendIdx);
        el.classList.toggle("hot", i === sendIdx && you.attackPercent >= MAX_ATTACK_PCT * 0.7);
        el.classList.toggle("now", i === sendIdx && cycle === sendIdx);
      });

      if (this.stats.beat > 0 && cycle === TICKS_PER_CYCLE - 1 && this.lastPayrollBeat !== this.stats.beat) {
        this.lastPayrollBeat = this.stats.beat;
        const flash = this.root.querySelector("#landFlash")!;
        flash.textContent = `+${formatTroops(you.pixels)}`;
        flash.classList.remove("show");
        void (flash as HTMLElement).offsetWidth;
        flash.classList.add("show");
      }
    }

    if (full) this.syncBoard();
    this.syncRecalls();
  }

  syncBoard(): void {
    const board = this.root.querySelector("#lb")!;
    const ranked = this.players.slice().sort((a, b) => b.pixels - a.pixels);
    const top = ranked.slice(0, 10);
    if (this.you && !top.some((p) => p.id === this.you)) {
      const me = ranked.find((p) => p.id === this.you);
      if (me) top.push(me);
    }
    board.innerHTML = top.map((p) => {
      const i = ranked.indexOf(p);
      return `
      <div class="lb-row ${p.id === this.you ? "you" : ""} ${p.alive ? "" : "dead"}">
        <span>${i + 1}</span>
        <span class="swatch" style="background:${hexColor(p.color)}"></span>
        <span class="name">${escapeHtml(p.name)}</span>
        <span class="rank">${escapeHtml(p.rank || "")}</span>
        <span class="val">${formatTroops(p.pixels)}</span>
      </div>
    `;
    }).join("");
  }

  syncRecalls(): void {
    const box = this.root.querySelector("#cancels");
    if (!box) return;
    const wanted = new Map<string, { who: string; amt: string; recallId?: number }>();
    for (const a of this.attacks.filter((x) => x.attackerId === this.you)) {
      const t = a.targetId === 0 ? "Free land" : this.players.find((p) => p.id === a.targetId)?.name ?? "Enemy";
      wanted.set(`a-${a.id}`, { who: t, amt: formatTroops(a.remaining), recallId: a.id });
    }
    for (const b of this.boats.filter((x) => x.ownerId === this.you)) {
      wanted.set(`b-${b.id}`, { who: "Boat", amt: formatTroops(b.cargo) });
    }
    for (const el of [...box.children] as HTMLElement[]) {
      if (!wanted.has(el.dataset.key ?? "")) el.remove();
    }
    for (const [key, row] of wanted) {
      let el = box.querySelector<HTMLElement>(`[data-key="${key}"]`);
      if (!el) {
        el = document.createElement("div");
        el.className = "recall-chip";
        el.dataset.key = key;
        el.innerHTML = `<span class="who"></span><span class="amt"></span>`;
        if (row.recallId != null) {
          const btn = document.createElement("button");
          btn.textContent = "Recall";
          const id = row.recallId;
          btn.addEventListener("click", () => this.net.send({ type: "cancel", attackId: id }));
          el.append(btn);
        }
        box.append(el);
      }
      el.querySelector(".who")!.textContent = row.who;
      el.querySelector(".amt")!.textContent = row.amt;
    }
  }
}

function hudHtml(): string {
  const pct = Math.round(DEFAULT_ATTACK_PCT * 100);
  return `
    <div id="hudRoot">
    <aside class="hud leaderboard"><h3>Standings</h3><div id="lb"></div></aside>
    <div class="hud spawn-banner hidden" id="spawnBanner" role="status"></div>
    <div class="hud balance-wrap"><div class="balance-box">
      <div class="kicker">Population</div>
      <div class="num-row">
        <span class="balance-num" id="balNum">0</span>
      </div>
      <div class="land-flash" id="landFlash"></div>
      <div class="split-bar" title="Population at home vs sent"><span id="homeFill"></span></div>
      <div class="beats">${
        Array.from({ length: TICKS_PER_CYCLE }, (_, i) =>
          `<div class="beat${i === TICKS_PER_CYCLE - 1 ? " payday" : ""}"><span class="gain">+0%</span><i></i><span class="atk-mark">${iconSvg(ACTION_ICONS.attack)}</span></div>`
        ).join("")
      }</div>
    </div></div>
    <div class="hud percent-wrap">
      <div class="cancels" id="cancels"></div>
      <div class="percent-box">
        <header><span class="send-head">${iconSvg(ACTION_ICONS.attack)} Send <span id="pctLabel">${pct}%</span></span><strong id="pctCount">0</strong></header>
        <div class="pct-track">
          <input id="pct" type="range" min="0" max="100" value="${pct}" />
          <div class="pct-dead"></div>
          <span class="pct-cap">60</span>
        </div>
      </div>
    </div>
    <div class="dock">
      <div class="hud-hint hidden" id="hudHint"></div>
      <div class="dock-row">
        <button id="leaveBtn" title="Leave to the main menu">Leave</button>
        <button id="resetBtn" title="Start a new match (R)">Reset</button>
        <button id="peaceBtn" title="Vote for peace (P)">Peace</button>
        <button id="lightingBtn" title="Cycle automatic, day, and night lighting (N)">Light: Auto</button>
      </div>
    </div>
    <div class="popup hidden" id="popup"></div>
    <div class="emote-row hidden" id="emotes"></div>
    <div class="overlay win" id="win">
      <div class="card">
        <h2 id="winTitle">Victory</h2>
        <p id="winReason" class="hint"></p>
        <div class="row">
          <button class="primary" id="again">Play again</button>
          <button class="ghost" id="winMenu">Leave</button>
        </div>
      </div>
    </div>
    </div>
  `;
}

function rootPercent(root: HTMLElement): HTMLInputElement {
  return root.querySelector("#pct")!;
}

function actionBtn(kind: keyof typeof ACTION_ICONS, title: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = `act ${kind}`;
  b.title = title;
  b.setAttribute("aria-label", title);
  b.innerHTML = coloredIconSvg(ACTION_ICONS[kind], ACTION_COLORS[kind]);
  return b;
}

function plusPct(amount: number, base: number): string {
  const pct = base > 0 ? (amount / base) * 100 : 0;
  return `+${pct.toFixed(1)}%`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function shortAngle(d: number): number {
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
