# Changelog

All notable changes to this project are documented here.

This project was developed **before** version control was introduced, so the
entries below describe the feature set as it stands at the first tracked
commit. From this point forward, changes should be recorded here.

## [Unreleased]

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