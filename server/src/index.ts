import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { MAX_WS_BYTES, PORT } from "@worldclaim/shared";
import { WebSocketServer } from "ws";
import { dbConfigured } from "./db.ts";
import { loadEnv } from "./env.ts";
import { GameRoom } from "./GameRoom.ts";

loadEnv();

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIST = join(ROOT, "client", "dist");
const PUBLIC_ASSETS = join(ROOT, "client", "public");
const ASSETS = join(ROOT, "assets");

function lanAddress(): string {
  const nets = networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const n of list ?? []) {
      if (n.family === "IPv4" && !n.internal) return n.address;
    }
  }
  return "localhost";
}

const hostHint = lanAddress();
const room = new GameRoom(hostHint);

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".bin": "application/octet-stream",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

const httpServer = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    let filePath = url.pathname === "/" ? "/index.html" : url.pathname;
    const candidates = [
      join(DIST, filePath),
      join(PUBLIC_ASSETS, filePath),
      join(ASSETS, filePath.replace(/^\/assets\//, "")),
    ];
    for (const candidate of candidates) {
      try {
        const data = await readFile(candidate);
        res.writeHead(200, { "Content-Type": MIME[extname(candidate)] ?? "application/octet-stream" });
        res.end(data);
        return;
      } catch {
        /* next */
      }
    }
    if (extname(filePath) === "") {
      try {
        const data = await readFile(join(DIST, "index.html"));
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(data);
        return;
      } catch {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(`Territorial2 server on :${PORT}\nOpen http://localhost:5173 during development.\nLAN: http://${hostHint}:${PORT}\n`);
        return;
      }
    }
    res.writeHead(404);
    res.end("Not found");
  } catch {
    res.writeHead(500);
    res.end("Error");
  }
});

const wss = new WebSocketServer({ server: httpServer, maxPayload: MAX_WS_BYTES });
wss.on("connection", (ws) => {
  room.add(ws);
  ws.on("message", (raw) => {
    try {
      const text = String(raw);
      if (text.length > MAX_WS_BYTES) {
        ws.send(JSON.stringify({ type: "error", message: "Message too large" }));
        return;
      }
      room.handle(ws, JSON.parse(text));
    } catch {
      ws.send(JSON.stringify({ type: "error", message: "Bad message" }));
    }
  });
  ws.on("close", () => room.remove(ws));
});

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`Territorial2 server http://localhost:${PORT}  LAN http://${hostHint}:${PORT}`);
  console.log(`Accounts ${dbConfigured() ? "connected" : "offline (guest play still works)"}`);
});
