/* ============================================================
 * Congkak LAN sync — pure message layer (no DOM, no transport).
 *
 * Both devices run the same deterministic rules engine (logic.js
 * contains no randomness or clocks), so only *actions* travel over
 * the wire — never game state. Every action message carries:
 *   seq  — per-direction sequence number (gap/duplicate detection)
 *   d    — digest of the sender's state AFTER applying the action
 *          (receiver applies the same action and compares)
 * A digest mismatch means the two boards diverged -> resync.
 *
 * Roles: the HOST device is always P1, the GUEST device P2.
 * ============================================================ */
const CGSync = (() => {
  'use strict';

  const GAME_VERSION = 6; // bump when message shapes or rules change

  /* ---------- state digest (cyrb53, 53-bit, base36) ---------- */

  function hash53(str, seed) {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  }

  /* Stable string over every state field — the digest of two identical
   * states must always match, and any single-field change must flip it. */
  function stateKey(s) {
    const parts = [];
    for (const p of ['p1', 'p2']) {
      for (let i = 0; i < 7; i++) parts.push(s.houses[p][i]);
    }
    parts.push(s.stores.p1, s.stores.p2);
    for (const p of ['p1', 'p2']) {
      for (let i = 0; i < 7; i++) parts.push(s.burnt[p][i] ? 1 : 0);
    }
    parts.push(s.turn === 'p1' ? 1 : 2, s.round, s.opening ? 1 : 0,
               s.over ? 1 : 0, s.winner === 'p1' ? 1 : s.winner === 'p2' ? 2 : 0);
    return parts.join(',');
  }

  function stateDigest(s) {
    return hash53(stateKey(s), 7).toString(36);
  }

  /* ---------- message helpers ---------- */

  const mk = (t, extra) => Object.assign({ t, v: GAME_VERSION }, extra || {});

  // seq validation: messages must arrive in order, no gaps, no replays
  function seqOk(inSeq, msg) {
    return typeof msg.seq === 'number' && msg.seq === inSeq + 1;
  }

  /* ---------- short codes (manual paste fallback transport) ----------
   * M<hole><digest4>  e.g. "M4kf2"   — a move
   * K<hole>           e.g. "K3"      — opening pick
   * O<h1><h2>         e.g. "O35"     — resolved opening
   * R                 e.g. "R"       — new game (reset)
   * H                 e.g. "H4"      — hello (version 4)
   * Codes are matched case-insensitively and may contain separators. */

  function encodeCode(msg) {
    switch (msg.t) {
      case 'hello':  return 'H' + msg.v;
      case 'move':   return 'M' + msg.h + msg.d.slice(0, 4);
      case 'choice': return 'K' + msg.h;
      case 'open':   return 'O' + msg.h1 + msg.h2 + (msg.d ? msg.d.slice(0, 4) : '');
      case 'reset':  return 'R';
      default: throw new Error('code-encodable message required: ' + msg.t);
    }
  }

  function decodeCode(code) {
    const raw = String(code || '').trim().replace(/[\s·\-_]/g, '');
    if (!raw) return null;
    const c = raw.toUpperCase(); // type detection is case-insensitive…
    if (c[0] === 'H' && /^\d+$/.test(c.slice(1))) return mk('hello', { v: Number(c.slice(1)) });
    if (c[0] === 'M' && /^[0-6][0-9A-Z]{4}$/.test(c.slice(1))) {
      return { t: 'move', v: GAME_VERSION, h: Number(c[1]), d: raw.slice(2).toLowerCase() };
    }
    if (c[0] === 'K' && /^[0-6]$/.test(c.slice(1))) return mk('choice', { h: Number(c[1]) });
    if (c[0] === 'O' && /^[0-6][0-6]([0-9A-Z]{4})?$/.test(c.slice(1))) {
      const m = mk('open', { h1: Number(c[1]), h2: Number(c[2]) });
      if (raw.length > 3) m.d = raw.slice(3).toLowerCase(); // …digests keep their base36 case
      return m;
    }
    if (c === 'R') return mk('reset', {});
    return null; // unknown / malformed
  }

  // digest carried by a code is only a 4-char prefix — compare prefixes
  const digestMatch = (expected, got) =>
    expected === got || expected.slice(0, 4) === got.slice(0, 4);

  return { GAME_VERSION, stateDigest, stateKey, hash53, mk, seqOk,
           encodeCode, decodeCode, digestMatch };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CGSync;