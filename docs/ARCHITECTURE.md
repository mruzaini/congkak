# Architecture

How the code is organised and why the LAN multiplayer works without a server.

## Design principles

1. **No build step, no dependencies.** Plain HTML/CSS/JS served as static files. Open `index.html` (or serve the folder) and it runs.
2. **A deterministic rules core.** `logic.js` contains **no randomness and no clocks** — the same sequence of actions always produces the same board. This is the foundation that makes LAN sync possible.
3. **Serverless game logic.** For LAN play, no server runs the game. The two devices each run the full engine and only exchange *actions*, never state.
4. **Separation of concerns.** Rules (`logic.js`), thinking (`ai.js`), messaging (`sync.js`), transport (`net.js`) and UI (`ui.js`) are separate modules with clear boundaries.

## Module map

```
                ┌───────────────────────────────────────────────┐
                │                    ui.js                       │
                │   DOM, rendering, animation, mode & LAN wiring │
                └───────┬───────────────┬───────────────┬────────┘
                        │               │               │
                 ┌──────▼─────┐  ┌──────▼─────┐  ┌──────▼─────┐
                 │  logic.js  │  │   ai.js    │  │  sync.js   │
                 │ pure rules │  │ alpha-beta │  │ messages,  │
                 │  engine    │  │  search    │  │ digests,   │
                 │ (no DOM)   │  │            │  │ codes      │
                 └────────────┘  └────────────┘  └──────┬──────┘
                                                        │
                                                ┌───────▼──────┐
                                                │    net.js    │
                                                │  WebRTC peer │
                                                │  + blobs     │
                                                └──────────────┘
```

| File | Responsibility |
|------|----------------|
| `logic.js` | The rules engine. Pure functions over a plain state object. Exports `CG`. No DOM, no `Math.random`, no `Date`. |
| `ai.js` | Computer opponent. Alpha–beta search over `CG.applyMove`. Exports `CGAI`. |
| `sync.js` | Pure message layer: state digests, sequence numbers, paste‑code encode/decode. Exports `CGSync`. No transport, no DOM. |
| `net.js` | WebRTC transport: peer connection, non‑trickle ICE, compact pairing records (`C` blob) with legacy SDP fallback (tags `G`/`P`). Exports `CGNet`. |
| `qr.js` | Minimal QR encoder (byte mode, EC level L, v1–40) used to render pairing blobs as scannable codes, plus camera scan helpers that use the native `BarcodeDetector` API with a bundled jsQR fallback (e.g. iOS Safari). Exports `CGQR`. |
| `jsqr.min.js` | Vendored jsQR 1.4.0 decoder (Apache-2.0, see `THIRD-PARTY-LICENSES.md`) — the fallback decode path. |
| `ui.js` | Everything DOM: board rendering, clicks, animation, mode switching, and orchestrating LAN send/receive. |
| `index.html` | Page structure: board, controls, LAN setup panel, modals. Loads the scripts in order. |
| `style.css` | All styling, including the responsive/mobile layout. |
| `history.html` | Standalone cultural‑history page, rewritten from the JKKN (National Department for Culture and Arts) record. |
| `test.js` | Node smoke tests for `logic.js`, `ai.js`, `sync.js` and `qr.js`. |

Scripts are loaded in dependency order in `index.html`:

```html
<script src="logic.js"></script>
<script src="ai.js"></script>
<script src="sync.js"></script>
<script src="net.js"></script>
<script src="qr.js"></script>
<script src="ui.js"></script>
```

`logic.js`, `ai.js`, `sync.js` and `qr.js` also work under Node (they guard a `module.exports`), which is how `test.js` exercises them.

## The deterministic‑engine idea

Because `logic.js` has no randomness or time, two devices that start from the same state and apply the **same actions in the same order** will always reach the **same state**. LAN multiplayer therefore only needs to transmit *actions*, not the board:

- Each action message carries a **sequence number** (`seq`) and a **digest** of the sender's state *after* applying that action.
- The receiver applies the same action to its own state and compares digests.
- If the digests match, the boards are identical and play continues.
- If they don't, the boards have diverged and the players resync.

This keeps the wire traffic tiny (a few bytes per turn) and removes any need for a server to authoritatively run the game.

## LAN sync protocol

Messages are built by `sync.js` (`CGSync.mk(type, extra)`) and always carry a `v` field (the game version, currently `4`).

| Type | Meaning | Key fields |
|------|---------|-----------|
| `hello` | Version/role handshake | `v` |
| `move` | A normal turn | `h` (hole), `seq`, `d` (digest) |
| `choice` | An opening pick | `h` |
| `open` | A resolved simultaneous opening | `h1`, `h2`, optional `d` |
| `reset` | New game | — |
| `resyncReq` | Ask the peer for a full state snapshot | — |
| `resync` | Full state snapshot + pending queue | `s` (state), `oq` (sender's out‑seq) |

**Sequence numbers** are per‑direction. `seqOk(inSeq, msg)` requires `msg.seq === inSeq + 1`, so gaps, reordering and replays are detected. `hello`, `resync` and `resyncReq` are excluded from seq numbering.

**Digests** are a 53‑bit cyrb53 hash of a stable string over every state field, rendered in base36 (`stateDigest`). Any single‑field change flips it. `digestMatch` compares full digests, or just the 4‑character prefix when only a prefix is available (as in paste‑codes).

**Roles:** the host device is always **P1**, the guest is **P2**. The host resolves the opening and broadcasts the result.

### Transports

Both transports carry the same messages; only the carrier differs.

**WebRTC (`net.js`)** — the primary path.
- `RTCPeerConnection` is created with `iceServers: []` (pure LAN — no STUN/TURN, so traffic never leaves the local network).
- **Non‑trickle ICE:** each side waits for ICE gathering to complete (with a 4 s safety timeout), then emits exactly **one** blob per direction.
- **Compact pairing records (tag `C`):** only the fields actually needed to reconnect are packed — ICE ufrag/pwd, DTLS fingerprint, setup role and host candidates — as a small binary record, base64url‑encoded. The receiver rebuilds a minimal SDP (`buildSdp`) and sets it as the remote description. Candidates keep their original form, so mDNS hostnames (`.local`) that Chrome emits on private networks are forwarded verbatim. A record is ~130–390 characters depending on how many candidates were gathered; the legacy full‑SDP blob is ~600+. Every line of a rebuilt SDP is CRLF‑terminated (RFC 4566) — an unterminated final line makes browsers reject the whole SDP.
- **Legacy formats stay supported (tags `G`/`P`):** the SDP packed as JSON, gzipped when `CompressionStream` is available (`G`), else plain base64url (`P`). Old `G`/`P` blobs still load, and if record extraction ever throws, the sender automatically falls back to shipping the full SDP (`onFallback` fires as a diagnostic).
- Once connected, an ordered data channel named `cg` carries JSON messages. Incoming messages are routed to `handlers.onMessage`.
- **QR pairing (`qr.js`):** the one‑time invite/answer blobs can be shown as QR codes instead of copy‑pasted. `qr.js` is a self‑contained byte‑mode encoder (EC level L, versions 1–40, all 8 masks with ISO penalty scoring; matrices verified byte‑for‑byte against python‑qrcode). Scanning uses the native `BarcodeDetector` API where available and falls back to the bundled `jsqr.min.js` decoder (drawing each video frame to a canvas) elsewhere — e.g. iOS Safari, which ships neither `BarcodeDetector` nor a camera API gap. Both need a secure context for `getUserMedia`, so the scan buttons stay hidden on plain‑`http://` origins and the copy‑paste path is used there. Encoder↔decoder interop is covered by `test.js` section 11 and `qr_test.html`. QR *display* needs no special permissions and works on any origin.

**Paste‑codes (`sync.js`)** — the fallback when a router blocks P2P. Each message is encoded as a short, human‑sendable code:

| Code | Message |
|------|---------|
| `M<hole><digest4>` e.g. `M4kf2` | a move |
| `K<hole>` e.g. `K3` | an opening pick |
| `O<h1><h2>[d4]` e.g. `O35` | a resolved opening |
| `R` | new game (reset) |
| `H<v>` e.g. `H4` | hello |

Codes are matched case‑insensitively and tolerate separators; digests keep their base36 case. The UI keeps a **pending list** of codes waiting to be sent and hints for what to send next.

### Desync recovery

- **WebRTC:** on a digest mismatch, the affected side sends `resyncReq`; the peer replies with `resync` carrying a full state snapshot `s` and its out‑sequence `oq`, so both sides realign their seq counters even after a reset race.
- **Paste‑codes:** a digest mismatch shows a banner asking **both** players to press New Game (there is no reliable out‑of‑band channel to auto‑resync).

## AI design

`ai.js` searches the **real** rules engine, so extra turns, captures, round transitions and burnt holes are all handled naturally rather than being approximated.

- **Evaluation (`leaf`):** Rumah contents dominate; seeds resting in holes count a little (own holes positive, opponent holes negative).
- **Search:** alpha–beta over `CG.applyMove`, depth set by difficulty. Scores are always from the root player's perspective.
- **Difficulty** controls three knobs: search `depth` (1–4 plies), `jitter` (random noise added to move scores), and `blunder` (chance of playing a random legal move).
- **Opening:** the simultaneous opening can't be searched as a single move, so `bestOpening()` uses a single‑scoop heuristic (prefer bigger Rumah gains, extra turns, long chains). `bestMove()` returns `null` during the opening, and `maybeAI()` refuses to run in opening states.

## Testing

`test.js` runs under Node and covers:

1. Opening move + chain behaviour.
2. JKKN capture gating: *tembak* only after a full round, *mati* (no capture) without one, and turn ending.
3. Extra turns.
4. Round transitions, refills and burnt holes.
5. JKKN game end: a side that can't fill one hole ends the game; Rumah-only scoring with the burnt-kampung tiebreak.
6. Seed conservation across many random plies.
7. AI sanity (returns legal moves, refuses opening).
8. LAN sync: digest determinism/sensitivity, 400‑ply parallel‑game identity, guest digest verification, seq validation, code round‑trips (all types, case/separator tolerance, garbage rejection), `digestMatch`, and `bestMove` refusing the opening.
9. QR encoder: version selection, matrix structure (finder corners, dark module), mask range, high‑version sizing, and byte‑capacity table values.

Run with `node test.js`; expect `82 passed, 0 failed`.

## Versioning notes

- `sync.js` has a `GAME_VERSION` (currently `5`) — bump it when message shapes or rules change, so mismatched peers are rejected by the `hello` handshake.
- `style.css` is referenced with a `?v=N` cache‑buster in both HTML files — bump `N` whenever the stylesheet changes, so clients don't serve a stale copy.