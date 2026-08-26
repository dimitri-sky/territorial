import type { ClientMessage, ServerMessage } from "@worldclaim/shared";

const SESSION_KEY = "t2.sessionKey";
const TOKEN_KEY = "t2.token";

export class Net {
  ws: WebSocket | null = null;
  onMessage: (msg: ServerMessage) => void = () => {};
  onStatus: (connected: boolean, detail: string) => void = () => {};
  private retries = 0;
  private generation = 0;
  sessionKey = localStorage.getItem(SESSION_KEY) ?? "";
  token = localStorage.getItem(TOKEN_KEY) ?? "";

  connect(): void {
    const env = (import.meta as { env?: Record<string, string> }).env?.VITE_SERVER_URL;
    let url = env;
    if (!url) {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const port = location.port === "5173" ? "3847" : location.port || "3847";
      url = `${proto}://${location.hostname}:${port}`;
    }
    const gen = ++this.generation;
    this.onStatus(false, `Connecting to ${url}…`);
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.addEventListener("open", () => {
      if (gen !== this.generation) return;
      this.retries = 0;
      this.onStatus(true, "Connected");
    });
    ws.addEventListener("close", () => {
      if (gen !== this.generation) return;
      this.onStatus(false, "Disconnected from server");
      this.scheduleReconnect();
    });
    ws.addEventListener("error", () => {
      if (gen !== this.generation) return;
      this.onStatus(false, `Server not reachable at ${url}. Run npm run dev (or npm start).`);
    });
    ws.addEventListener("message", (ev) => {
      if (gen !== this.generation) return;
      this.onMessage(JSON.parse(String(ev.data)) as ServerMessage);
    });
  }

  private scheduleReconnect(): void {
    this.retries++;
    const delay = Math.min(4000, 400 * this.retries);
    setTimeout(() => this.connect(), delay);
  }

  send(msg: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  setSessionKey(key: string): void {
    this.sessionKey = key;
    localStorage.setItem(SESSION_KEY, key);
  }

  setToken(token: string | null): void {
    this.token = token ?? "";
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  }

  get ready(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  whenReady(fn: () => void, onFail?: (reason: string) => void): void {
    if (this.ready) {
      fn();
      return;
    }
    const started = Date.now();
    const tick = (): void => {
      if (this.ready) {
        fn();
        return;
      }
      if (Date.now() - started > 8000) {
        onFail?.("Timed out waiting for the game server on port 3847.");
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  }
}
