Territorial2
============

World-map Battle Royale — the next version of Territorial.

Requirements: Node.js 20+

```bash
npm install
npm test
npm run dev
```

Then open http://localhost:5173

- **Play** — join the always-on global game as a guest
- **Sign in / Create account** — username and password, no email. Ranked matches record placement from Silver 5 to Diamond 1
- Extra tabs or LAN players share the same match. The server is at `http://<lan-ip>:3847`

The simulation runs at **80ms** ticks. The economy (interest, land income, the beat bar) still pays every **560ms**.

Production (serves the built client on port 3847):

```bash
npm run build
npm start
```

Deploy
------

The game server is a long-lived Node process (the world lives in memory). Put it behind a reverse proxy that upgrades WebSockets.

1. Copy `server/.env.example` to `server/.env` and set `SUPABASE_URL` plus `SUPABASE_SECRET_KEY` (server-side only — never ship this to the browser).
2. `npm run build`
3. Run `npm start` on the host (port 3847 by default).
4. Proxy `https://play.example.com` → the Node process, including `Upgrade: websocket`.
5. If the client is hosted separately, build it with `VITE_SERVER_URL=wss://play.example.com`.

Guest play works even if Supabase is unreachable. Accounts and ranks need the secret key.

Controls
--------
- Drag to pan, right-drag to tilt, wheel to zoom, **H** to jump to your land, **T** for top-down
- Add `?render=2d` to the URL if you need the flat map
- First 10 seconds: click the map to place (or move) your spawn. Everyone sees everyone else's pick
- Click empty land → **Claim**. Click a neighbor → **Attack**. Coast → **Boat**
- Bottom slider is **Send** (share of Home troops). Default 50%
- **Recall** brings sent troops home
- **P** starts a peace vote (all remaining humans must agree)

How it reads
------------
- **Troops** — your army. Only **Home** troops **Grow** each beat.
- **Sent** — troops already marching (they do not grow).
- The beat bar fills, then **Land** troops arrive (equal to how much land you hold).
- **Packed** — too many troops for your land. Take more land to grow again.
