# Congkak

A playable implementation of **Congkak** — a traditional Southeast Asian board game from the Malay Peninsula. This is **not** a generic / African mancala (Kalah / Oware) clone; it follows the rule set recorded by [JKKN, Malaysia's National Department for Culture and Arts](https://pemetaanbudaya.jkkn.gov.my/senibudaya/detail/1344): a simultaneous opening each round, clockwise sowing, *tembak* captures after a full round, *mati* turns, *terbakar* (burnt) holes, and Rumah-only end scoring. See `docs/RULES.md` for the full rule mapping.

Built with plain HTML, CSS and JavaScript. **No build step, no dependencies, and no server-side game logic** — it is served as static files and runs entirely in the browser.

![status](https://img.shields.io/badge/tests-108%2F108-brightgreen) ![deps](https://img.shields.io/badge/dependencies-none-blue)

**Play online:** [congkak.ruzaini.stream](https://congkak.ruzaini.stream) — or the GitHub Pages mirror: <https://mruzaini.github.io/congkak/>

> Playing over the hosted HTTPS version also enables WebRTC features that plain `http://` LAN serving can't use (e.g. QR pairing); LAN 1v1 still works exactly the same.

---

## Features

- **Single-player vs Computer** — an alpha–beta AI that searches the real rules engine, with five difficulty levels (Easy → Master).
- **2 Players (hot seat)** — two people sharing one device.
- **LAN 1v1** — play against another device on the same Wi‑Fi. Peer‑to‑peer over WebRTC, with a paste‑code fallback for routers that block P2P. There is no game server: only *actions* travel over the network, never game state (see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)).
- **Authentic rules** — following the JKKN record: simultaneous opening, clockwise sowing, *tembak* captures after a full round, *mati* turns, *terbakar* burnt holes and Rumah-only end scoring — plus chains, which JKKN's *mati* rule implies (it fires only on *empty* holes). Full rules in [docs/RULES.md](docs/RULES.md) and in the in‑game **Rules** button.
- **Mobile friendly** — responsive layout that stacks into portrait on phones.
- **Zero dependencies** — vanilla JavaScript, no bundler, no package manager.

---

## Quick start

The game is a set of static files. Serve the folder with any static web server. Python (preinstalled on most systems) is enough:

```bash
cd congkak
python -m http.server 8090
```

Then open:

- **On the same computer:** <http://localhost:8090>
- **From a phone / other device on the same Wi‑Fi:** `http://<this-computer's-LAN-IP>:8090`
  (find the IP with `ipconfig` on Windows or `ip a` / `ifconfig` on macOS/Linux — it usually looks like `192.168.x.y`).

> Port `8090` is used here because `8080` is commonly taken; any free port works. If you serve from a different directory or port, the URLs change accordingly.

Because the site is plain `http://` on a LAN, browser features that require a secure context (camera for QR pairing, the async Clipboard API) are unavailable — the UI already falls back to manual copy/paste and selectable text where needed.

---

## Modes

Pick a mode from the **Mode** dropdown at the top:

| Mode | Description |
|------|-------------|
| **vs Computer** | You vs the AI. The difficulty slider (1–5) is enabled. |
| **2 Players (hot seat)** | Two humans on one device. The board and hints flip so the active player always faces "their" side. |
| **LAN 1v1** | Two devices on the same network. See [LAN 1v1](#lan-1v1) below. |

The **AI** difficulty slider is disabled in 2‑player and LAN modes (there is no computer opponent there).

---

## How to play (short version)

- The board has **two rows of 7 holes** plus a large store (*Rumah*) at each end. Each hole starts with **7 seeds** (98 total).
- On your turn, take **all** seeds from one hole on **your** side and sow them **clockwise**, one per hole, dropping one into **your own Rumah** as you pass it and **skipping your opponent's Rumah**.
- Where the **last seed** lands decides what happens next:
  - **Your Rumah** → you play again (extra turn).
  - **A hole that already had seeds** (either side) → pick up everything in it and keep sowing (this can chain — JKKN's *mati* rule fires only on *empty* holes, implying a non-empty landing keeps the turn alive).
  - **An empty hole on your side after a full round** (your sowing passed your own Rumah and came back) → **capture (*tembak*)**: take every seed from the hole **directly opposite**, plus your last seed, into your Rumah; your turn ends.
  - **An empty hole on your side without a full round** → ***mati*** — the turn simply ends, no capture.
  - **An empty hole on the opponent's side** → your turn ends; nothing is captured (*mati di kawasan lawan*).
- Each **round** begins with a **simultaneous opening**: both players choose a hole at the same time and both scoops resolve.
- A round ends when a player has no seeds left in their holes; the remaining seeds on the board go to the opponent. Holes are then refilled with 7 seeds each from the player's own Rumah — holes that can't be filled are **burnt** (*terbakar*, skipped while sowing) for that round.
- The game ends as soon as a player can no longer fill even one hole (their Rumah holds fewer than 7 seeds). The player with **more seeds in their Rumah** wins; if the counts tie, the player with more burnt holes loses.

Full details, including the geometry and edge cases, are in [docs/RULES.md](docs/RULES.md).

---

## Project structure

```
congkak/
├── index.html      Game page (board, controls, LAN panel, modals)
├── history.html    Cultural history of the game (standalone page)
├── style.css       All styling (responsive; bump the ?v= cache-buster on change)
├── logic.js        Pure rules engine — no DOM, no randomness, no clocks
├── ai.js           Computer opponent (alpha-beta search over logic.js)
├── sync.js         LAN message layer — digests, sequence numbers, paste-codes
├── net.js          WebRTC transport (peer connection + compact pairing records)
├── qr.js           Minimal QR encoder (byte mode) for scan-to-pair
├── jsqr.min.js     Bundled QR decoder fallback (jsQR 1.4.0, Apache-2.0)
├── ui.js           All UI wiring, rendering, animation and LAN orchestration
├── test.js         Node smoke tests for the rules engine + sync layer
├── THIRD-PARTY-LICENSES.md
└── README.md       This file
```

The split is deliberate: `logic.js` is a **deterministic** engine (same inputs → same outputs, no randomness or time), which is what makes LAN sync possible — both devices replay the same actions and must end up with identical boards. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Cache-buster:** every `<script>` and stylesheet tag carries a `?v=` query. When you ship a page change — especially anything in `sync.js`/`net.js` (wire format + `GAME_VERSION`) — bump every `?v=` in the same commit, so returning clients can never end up with a mix of old and new files. The LAN status bar shows the running page version, so a stale device is obvious at a glance.

---

## LAN 1v1

Two devices on the same Wi‑Fi play each other. The **host** device is always **Player 1**; the **guest** is **Player 2**.

There are two ways to connect:

### 1. WebRTC (primary)
Pairing is **QR‑first** — the QR codes render and the scanner opens without extra taps:

1. Host taps **Host game** — the invite QR appears on screen.
2. Guest taps **Join game** — the camera opens straight away to scan the host's QR.
3. The guest's reply QR appears automatically; the host scans it. The data channel opens and play begins.

No camera (or a plain `http://` origin, which browsers won't give a camera to)? One tap on **Can't scan? …** swaps the QR for its text code, and the same pairing works by copy‑paste.

This is pure peer‑to‑peer with **no STUN/TURN servers** — only host candidates are exchanged, so traffic never leaves the local network. Pairing codes are compact by design: only the fields needed to reconnect (ICE credentials, DTLS fingerprint, host candidates) are packed, which keeps the invite/answer blobs short enough to type or paste comfortably. Older full‑SDP codes are still accepted. The QR codes just replace the copy‑paste step; they contain the same blobs. Camera scanning uses the native `BarcodeDetector` API on Chromium browsers and falls back to a small bundled decoder (`jsqr.min.js`, Apache‑2.0) elsewhere — so it works on iOS Safari too. It still needs a **secure context** for camera access (the hosted HTTPS site or `localhost`); on a plain‑`http://` LAN URL the scan buttons stay hidden and the copy‑paste path works exactly the same.

### 2. Paste‑codes (fallback)
If the router blocks peer‑to‑peer, choose **Play with paste‑codes instead**. Each turn is encoded as a short code (e.g. `M4kf2` for a move, `K3` for an opening pick, `O35` for a resolved opening, `R` for a new game). Copy a code, send it by any means, and the opponent pastes it in. The UI keeps a pending list and hints so you always know what to send next.

Both transports carry the **same messages**; only the carrier differs. Desync is detected via state digests and recovered automatically (WebRTC) or with a "both press New Game" prompt (paste‑codes).

---

## AI difficulty

The computer opponent searches the real rules engine with alpha–beta pruning. Difficulty controls how deep it looks, how much random jitter it adds, and how likely it is to blunder:

| Level | Name     | Search depth | Jitter | Blunder chance |
|------:|----------|:------------:|:------:|:--------------:|
| 1 | Easy   | 1 ply  | high   | 45% |
| 2 | Casual | 2 plies | medium | 18% |
| 3 | Medium | 2 plies | low    | 0% |
| 4 | Strong | 3 plies | very low | 0% |
| 5 | Master | 4 plies | none   | 0% |

During the simultaneous opening the AI uses a single‑scoop heuristic instead of the full search (the opening can't be evaluated as one move).

---

## Testing

The rules engine and sync layer are pure and exportable, so they can be tested under Node:

```bash
node test.js
```

This runs the full suite (rules, opening, chains, captures, rounds, burnt holes, AI sanity, LAN sync: digests, sequence validation, code round‑trips, compact pairing records, peer-connection lifecycle, and QR encoder↔decoder interop). Expected output ends with `108 passed, 0 failed`.

> If you don't have Node on your PATH, any JavaScript runtime that supports CommonJS `require` will do.

---

## Further documentation

- **[docs/RULES.md](docs/RULES.md)** — the complete rule set as implemented, with board geometry.
- **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — how the code is organised, the deterministic‑engine design, and the LAN sync protocol.
- **[CHANGELOG.md](CHANGELOG.md)** — version history.

---

## Notes & limits

- QR **display** works on any origin, but camera **scanning** requires a secure context — so on a plain `http://` LAN URL the scan buttons stay hidden and the copy‑paste path is used instead. Where the native `BarcodeDetector` API is missing (e.g. iOS Safari), the bundled jsQR decoder takes over on secure origins. The UI degrades gracefully in every case.
- LAN pairing is QR‑or‑copy‑paste by design; no discovery servers are involved. True zero‑touch auto‑discovery would require a server or a secure context, which this project intentionally avoids.
- This is a from‑scratch implementation for personal/family use. Add a `LICENSE` file if you intend to distribute it.