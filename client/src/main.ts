import "./style.css";
import { PLAYER_PALETTE } from "@worldclaim/shared";
import { Net } from "./net.ts";
import { InGame } from "./ui/InGame.ts";
import { renderLobby, type LobbyCtl } from "./ui/Lobby.ts";

const app = document.querySelector<HTMLDivElement>("#app")!;
let canvas = document.createElement("canvas");
canvas.className = "map";
app.append(canvas);

const net = new Net();
let game: InGame | null = null;
let lobbyCtl: LobbyCtl | null = null;
let lastHostHint = "localhost";

function showLobby(hostHint: string): void {
  if (document.querySelector("#lobbyMount")) return;
  const mount = document.createElement("div");
  mount.id = "lobbyMount";
  app.append(mount);
  lobbyCtl = renderLobby(mount, {
    hostHint,
    onPlay(name, color) {
      net.whenReady(
        () => {
          net.send({
            type: "join",
            name,
            color,
            sessionKey: net.sessionKey || undefined,
            token: net.token || undefined,
          });
          lobbyCtl?.setStatus("Ready — match starts soon", true);
        },
        (reason) => lobbyCtl?.setStatus(reason, false),
      );
    },
    onRegister(username, password) {
      net.send({ type: "register", username, password });
    },
    onLogin(username, password) {
      net.send({ type: "login", username, password });
    },
    onLogout() {
      net.send({ type: "logout" });
      net.setToken(null);
      lobbyCtl?.setAuth(null);
    },
  });
}

function hideLobby(): void {
  document.querySelector("#lobbyMount")?.remove();
  lobbyCtl = null;
}

function leaveToMenu(): void {
  game?.teardown();
  game = null;
  showLobby(lastHostHint);
}

function playAgainFromWin(): void {
  game?.teardown();
  game = null;
  showLobby(lastHostHint);
  const name = lobbyCtl?.name() ?? localStorage.getItem("t2.name") ?? "Player";
  const color = lobbyCtl?.color() ?? PLAYER_PALETTE[Math.floor(Math.random() * PLAYER_PALETTE.length)];
  net.send({
    type: "join",
    name,
    color,
    sessionKey: net.sessionKey || undefined,
    token: net.token || undefined,
  });
}

async function ensureGame(): Promise<InGame> {
  if (game) return game;
  game = new InGame(app, net, canvas, leaveToMenu, playAgainFromWin);
  canvas = game.renderer.canvas;
  await game.init();
  return game;
}

net.onStatus = (connected, detail) => {
  lobbyCtl?.setStatus(detail, connected);
};

net.onMessage = (msg) => {
  if (msg.type === "welcome") {
    lastHostHint = msg.hostHint;
    net.setSessionKey(msg.sessionKey);
    if (!lobbyCtl) showLobby(msg.hostHint);
    lobbyCtl?.setLobby(msg.lobbyPlayers, msg.startsInMs, msg.phase);
    if (msg.auth) {
      net.setToken(net.token);
      lobbyCtl?.setAuth(msg.auth);
    }
    if (msg.phase === "lobby" && game) {
      game.teardown();
      game = null;
      showLobby(lastHostHint);
    }
  } else if (msg.type === "lobby") {
    if (msg.phase === "lobby" && game) {
      game.teardown();
      game = null;
      showLobby(lastHostHint);
    }
    lobbyCtl?.setLobby(msg.players, msg.startsInMs, msg.phase);
  } else if (msg.type === "spawnPhase") {
    hideLobby();
    void ensureGame()
      .then((g) => g.applySpawnPhase(msg.you, msg.players, msg.picks, msg.endsAt))
      .catch((err) => {
        showLobby("localhost");
        lobbyCtl?.setStatus(`Failed to load match: ${String(err)}`, false);
      });
  } else if (msg.type === "spawnPicks") {
    game?.applyPicks(msg.picks);
  } else if (msg.type === "snapshot") {
    hideLobby();
    void ensureGame()
      .then((g) => {
        g.applySnapshot(msg.you, msg.players, msg.attacks, msg.boats, msg.stats, msg.owned, msg.truces, msg.spectating);
      })
      .catch((err) => {
        showLobby("localhost");
        lobbyCtl?.setStatus(`Failed to load match: ${String(err)}`, false);
      });
  } else if (msg.type === "tick") {
    game?.applyTick(msg.players, msg.attacks, msg.boats, msg.stats, msg.deltas, msg.truces);
  } else if (msg.type === "emote") {
    game?.showEmote(msg.from, msg.emote);
  } else if (msg.type === "over") {
    game?.showWin(msg.winnerId, msg.reason);
  } else if (msg.type === "auth") {
    if (msg.ok && msg.token) net.setToken(msg.token);
    if (msg.ok && !msg.profile) net.setToken(null);
    lobbyCtl?.setAuth(msg.profile ?? null, msg.message);
    if (!msg.ok && msg.message) lobbyCtl?.setStatus(msg.message, false);
  } else if (msg.type === "error") {
    if (game) game.showHint(msg.message);
    else lobbyCtl?.setStatus(msg.message, false);
    console.warn(msg.message);
  }
};

showLobby("localhost");
net.connect();
