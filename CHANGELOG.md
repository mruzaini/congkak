# Changelog

All notable changes to this project are documented here.

This project was developed **before** version control was introduced, so the
entries below describe the feature set as it stands at the first tracked
commit. From this point forward, changes should be recorded here.

## [Unreleased]

### Added
- **Fix: WebRTC messages were sent without the protocol version.** `lanSend`
  never stamped `v`, so the receiver's `hello` gate saw `undefined` and every
  connection died with "Version mismatch" — the real cause of failed pairings,
  not caching. All outgoing messages now go through `CGSync.mk`.
- **Simplified QR-first pairing UI:** host and join views are now two clear
  steps each; the invite/reply QR codes render automatically and **Join game**
  opens the camera immediately. Text codes moved behind one-tap
  "Can't scan?" fallbacks, and jargon ("invite/answer code", "Show QR") is
  gone from the primary path.
- **Cache-busting for all scripts + visible page version:** every `<script>`
  tag (and the stylesheet) now carries a `?v=` query so a deploy can never
  leave a device running a mix of old and new files — the cause of a
  spurious "Version mismatch" right after the compact-blob rollout. The LAN
  status bar shows the page version (`v6`), and the mismatch error now names
  both versions so a stale device is obvious at a glance.
- **QR scan fallback for browsers without `BarcodeDetector` (e.g. iOS Safari):**
  bundles jsQR 1.4.0 (Apache-2.0; see `THIRD-PARTY-LICENSES.md`) as a decoder
  fallback. `qr.js` prefers the native API and otherwise rasterises video
  frames to a canvas for jsQR; encoder↔decoder interop is covered by Node
  test section 11 and the `qr_test.html` browser harness. Camera scanning
  still requires a secure context, so plain-`http://` LAN URLs keep the
  copy-paste path.
- **Compact LAN pairing blobs (tag `C`):** the WebRTC invite/answer exchange
  now ships a small binary record (ICE ufrag/pwd, DTLS fingerprint, setup role
  and host candidates only) that the receiver rebuilds into a minimal SDP.
  Pairing blobs drop from ~600+ characters to ~130–390 depending on gathered
  candidates — far easier to type or paste. mDNS (`.local`) hostnames that
  Chrome emits on private networks are forwarded verbatim. Legacy `G`/`P`
  blobs are still accepted, and if record extraction ever fails the sender
  automatically falls back to the full SDP. Verified with a real-browser
  loopback test (`lan_test.html`) on Chrome and Firefox.

### Fixed
- **LAN games no longer drop on brief connection hiccups.** `net.js` treated
  the WebRTC `disconnected` state as terminal, but per spec it is transient
  (Wi-Fi blips, adapter switches, phone roaming) — a few seconds of packet
  loss ended a live game with "Opponent disconnected". `disconnected` now
  gets a 4-second grace period (`DROP_GRACE_MS`): if ICE recovers to
  `connected` in time the game carries on; only a genuinely lost connection
  (`failed`, or still down after the grace) tears it down. `close()` cancels
  a pending drop, and `ui.js`'s `lanDrop` is idempotent so duplicate close
  events can't double-log. Covered by Node test section 12.
- **Test harness fix:** `test.js` ran its summary + `process.exit()` inside an
  IIFE that finished synchronously, killing the process before the async
  section-10 checks ran — so only ~100 of 103 checks ever executed. The
  summary now runs last; the suite is at 108 checks.

### Changed
- **LAN guest view rotates 180°:** joining a game used to leave the guest's
  kampung on the top row, away from them. The guest's board now turns so
  their row sits at the bottom with their Rumah nearest — the same view the
  host gets. It is a true rotation, not a mirror, so sowing still reads
  clockwise for both players (verified geometrically: grid transform, row
  and Rumah order, badge uprightness — desktop and portrait-mobile — plus
  live gameplay over a real two-browser connection). Count badges stay
  upright via the standalone CSS `rotate` property; host, AI, and hot-seat
  views are unchanged.
- **Rules aligned with JKKN** (National Department for Culture and Arts, Malaysia,
  [Pemetaan Budaya #1344](https://pemetaanbudaya.jkkn.gov.my/senibudaya/detail/1344)) —
  the authoritative national-heritage record of Congkak:
  - **Capture (*tembak*) now requires a full round.** Landing the last seed in an empty
    hole on your own side only captures if the sowing passed your own Rumah and came
    back to your side; otherwise the turn simply ends (*mati*). Opponent-side empty
    holes are *mati di kawasan lawan*. The engine tracks this with a `passedOwnStore`
    flag; chains are kept too — JKKN's *mati* rule fires only on *empty* holes, which
    implies a non-empty landing keeps the turn alive.
  - **JKKN end-of-game scoring.** The game ends as soon as a player can no longer fill
    even one hole (Rumah holds fewer than 7 seeds at refill); the winner is decided by
    Rumah contents only, with the burnt-kampung count as tiebreak. (Previously: game
    ended only when a side was fully burnt out and hole seeds counted.)
  - `sync.js` `GAME_VERSION` bumped 4 → 5 (rules change — stale peers get an explicit
    version-mismatch error instead of silent divergence).
  - In-game **Rules** modal, `docs/RULES.md`, and README rewritten with JKKN
    terminology (kampung / rumah / ibu, mati, tembak, terbakar) and JKKN as the cited
    source.
- **Resync hardening — peer state is shape-validated before adoption.** The LAN
  `resync` message is the only one that adopts the opponent's state wholesale,
  and it bypasses the sequence gate by design (it exists to realign counters);
  it used to be accepted after a shallow existence check (`houses`/`stores`
  present), so a buggy or hostile paired peer could corrupt the board or crash
  the renderer. `sync.js` now exposes `CGSync.stateShapeOk` — a pure validator
  mirroring the field list `stateKey` enumerates (7-seed integer rows, boolean
  burnt flags, valid turn/round/opening/over/winner; unknown extra fields
  tolerated for forward compatibility) — and `ui.js` rejects malformed
  re-syncs with a visible "Rejected opponent message" log line instead of
  silently trusting them. Wire format unchanged, so no `GAME_VERSION` bump
  (receive-side validation only). Covered by 5 new Node checks (fresh state,
  every state of a whole 60-ply game, 22 malformed cases, forward compat,
  the old shallow-check bypass class — suite now 113) plus a two-browser E2E
  that injects resync messages into a live paired datachannel: valid states
  are adopted, malformed ones are rejected, and the game carries on.
- **`history.html` rewritten from the JKKN record** — ancient roots (Jordan limestone,
  c. 5000–7000 BC), spread via Arab traders, 15th-century Melaka, the *congak*
  (mental calculation) etymology, board and seeds (cengal/merbau, 80 × 18 cm, 5/7/9-hole
  variants), social history (nobility vs commoners, Melaka's Indian Peranakan and Baba
  Nyonya communities), regional names (congklak, sungka, warri/awari), functions and
  roles, and a timeline — plus the JKKN-cited references.

### Added
- **QR pairing for LAN connections.** Host invite and guest answer blobs can be
  exchanged as QR codes (`qr.js` — a zero-dependency byte-mode QR encoder,
  EC level L, versions 1–40, all masks with penalty scoring; matrices verified
  byte-for-byte against python-qrcode). Scanning uses the native
  `BarcodeDetector` API and is offered only in secure contexts with camera
  support; the copy-paste and paste-code transports are unchanged.
- **Git version control** with a documentation set: `README.md`,
  `docs/RULES.md`, `docs/ARCHITECTURE.md`, this `CHANGELOG.md`, and a
  `.gitignore`.

## First tracked version (pre‑git development)

The following describes the state of the game at the moment it was first put
under version control.

### Game
- Complete **Congkak rules engine** (`logic.js`): simultaneous opening,
  extra turns, chains, captures into the opposite hole, burnt holes, round
  scoring and game end.
- **Three modes**: vs Computer, 2‑player hot seat, and LAN 1v1.
- **Computer opponent** (`ai.js`): alpha–beta search over the real engine with
  five difficulty levels (Easy → Master), plus a single‑scoop heuristic for the
  simultaneous opening.
- **Mobile‑friendly** responsive layout that stacks for portrait phones.
- **Cultural history** page (`history.html`).
- In‑game **Rules** modal and a live move/event log.

### LAN 1v1 (serverless)
- **Deterministic‑engine sync** (`sync.js`): only actions travel over the
  network, never state; each message carries a sequence number and a state
  digest so divergence is detected.
- **WebRTC transport** (`net.js`): peer‑to‑peer with no STUN/TURN (pure LAN),
  non‑trickle ICE, gzip/base64url blob packing, ordered data channel.
- **Paste‑code fallback**: short codes (`M…`, `K…`, `O…`, `R`, `H…`) for
  routers that block peer‑to‑peer, with a pending‑code queue and hints.
- **Desync recovery**: automatic `resync`/`resyncReq` over WebRTC; a
  "both press New Game" prompt for paste‑codes.

### Quality
- **72 Node smoke tests** (`test.js`) covering the rules engine, AI and the
  LAN sync layer.
- No build step and no runtime dependencies.