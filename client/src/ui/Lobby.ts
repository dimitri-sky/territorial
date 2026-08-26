import { PLAYER_PALETTE, hexColor, type AuthPublic, type LobbyPlayer, type RoomPhase } from "@worldclaim/shared";

export type LobbyCtl = {
  setLobby: (players: LobbyPlayer[], startsInMs: number, phase: RoomPhase) => void;
  setHost: (hint: string) => void;
  setStatus: (text: string, ok?: boolean) => void;
  setAuth: (profile: AuthPublic | null, message?: string) => void;
  name: () => string;
  color: () => number;
};

export function renderLobby(root: HTMLElement, opts: {
  hostHint: string;
  onPlay: (name: string, color: number) => void;
  onRegister: (username: string, password: string) => void;
  onLogin: (username: string, password: string) => void;
  onLogout: () => void;
}): LobbyCtl {
  const savedName = localStorage.getItem("t2.name") || "Player";
  const savedColor = Number(localStorage.getItem("t2.color"));
  let currentColor = Number.isFinite(savedColor) && savedColor > 0
    ? savedColor
    : PLAYER_PALETTE[Math.floor(Math.random() * PLAYER_PALETTE.length)];
  localStorage.setItem("t2.color", String(currentColor));
  document.documentElement.style.setProperty("--you", hexColor(currentColor));
  root.innerHTML = `
    <div class="lobby" id="lobby">
      <h1>Territorial<span>2</span></h1>
      <div class="card">
        <div class="lobby-map">
          <img src="/assets/world.png" alt="" />
          <div class="lobby-cd" id="countdown"></div>
          <div class="lobby-ready" id="readyN">0</div>
        </div>
        <button class="primary" id="play">Play</button>
        <input id="name" type="text" maxlength="24" placeholder="Name" value="${escapeAttr(savedName)}" autocomplete="nickname" />
        <button class="ghost slim ranked-cta" id="toggleAuth">Sign in to play ranked</button>
        <div class="auth-panel hidden" id="authPanel">
          <input id="user" type="text" maxlength="16" placeholder="Username" autocomplete="username" />
          <input id="pass" type="password" maxlength="64" placeholder="Password" autocomplete="current-password" />
          <div class="row">
            <button class="ghost" id="loginBtn">Sign in</button>
            <button class="primary" id="regBtn">Create</button>
          </div>
        </div>
        <div class="signed-in hidden" id="signedIn">
          <div class="rank-line" id="rankLine"></div>
          <button class="ghost slim" id="logoutBtn">Sign out</button>
        </div>
        <div class="hint" id="status"></div>
      </div>
    </div>
  `;

  const nameEl = root.querySelector<HTMLInputElement>("#name")!;
  nameEl.addEventListener("change", () => localStorage.setItem("t2.name", nameEl.value));
  const name = () => (nameEl.value || "Player").trim();

  root.querySelector("#play")!.addEventListener("click", () => {
    localStorage.setItem("t2.name", name());
    opts.onPlay(name(), currentColor);
  });
  root.querySelector("#toggleAuth")!.addEventListener("click", () => {
    root.querySelector("#authPanel")!.classList.toggle("hidden");
  });
  root.querySelector("#loginBtn")!.addEventListener("click", () => {
    const u = root.querySelector<HTMLInputElement>("#user")!.value;
    const p = root.querySelector<HTMLInputElement>("#pass")!.value;
    opts.onLogin(u, p);
  });
  root.querySelector("#regBtn")!.addEventListener("click", () => {
    const u = root.querySelector<HTMLInputElement>("#user")!.value;
    const p = root.querySelector<HTMLInputElement>("#pass")!.value;
    opts.onRegister(u, p);
  });
  root.querySelector("#logoutBtn")!.addEventListener("click", () => opts.onLogout());

  return {
    name,
    color: () => currentColor,
    setHost() {
      /* host is always-on; nothing to update */
    },
    setLobby(players, startsInMs, phase) {
      const ready = players.filter((p) => p.ready);
      root.querySelector("#readyN")!.textContent = String(ready.length);
      const cd = root.querySelector("#countdown")!;
      if (phase !== "lobby") cd.textContent = "Live";
      else if (startsInMs > 0) cd.textContent = formatMs(startsInMs);
      else cd.textContent = "";
    },
    setStatus(text, ok) {
      const el = root.querySelector<HTMLElement>("#status");
      if (!el) return;
      el.textContent = ok === true ? "" : text;
      el.style.color = ok === false ? "#ff8b8b" : "";
    },
    setAuth(profile, message) {
      const panel = root.querySelector("#authPanel")!;
      const signed = root.querySelector("#signedIn")!;
      const toggle = root.querySelector<HTMLButtonElement>("#toggleAuth")!;
      if (profile) {
        panel.classList.add("hidden");
        signed.classList.remove("hidden");
        toggle.classList.add("hidden");
        root.querySelector("#rankLine")!.textContent = `${profile.rank} · ${profile.wins}W / ${profile.matches}`;
        nameEl.value = profile.username;
        currentColor = profile.color;
        document.documentElement.style.setProperty("--you", hexColor(profile.color));
        localStorage.setItem("t2.name", profile.username);
        localStorage.setItem("t2.color", String(profile.color));
      } else {
        signed.classList.add("hidden");
        toggle.classList.remove("hidden");
        if (message) {
          const el = root.querySelector<HTMLElement>("#status");
          if (el) {
            el.textContent = message;
            el.style.color = "#ff8b8b";
          }
        }
      }
    },
  };
}

function formatMs(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function escapeAttr(s: string): string {
  return escapeHtml(s);
}
