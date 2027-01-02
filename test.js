/* Node smoke tests for the Congkak rules engine. Run: node test.js */
const CG = require('./logic.js');
const { P1, P2 } = CG;

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}
function randLegalFor(s, p) {
  const legal = [];
  for (let i = 0; i < 7; i++) if (!s.burnt[p][i] && s.houses[p][i] > 0) legal.push(i);
  return legal[Math.floor(Math.random() * legal.length)];
}

// ---------- 1. Opening move + chain ----------
{
  const s = CG.newGame();
  check('fresh game has 98 seeds', CG.totalSeeds(s) === 98);
  check('fresh game starts in opening phase', s.opening === true);
  // (6,6): P1 scoops B6 (ends in own Rumah, touches nothing of P2's),
  // P2 scoops T6 (chains on B1) — both scoops resolve cleanly
  const r = CG.applyOpening(s, 6, 6);
  check('opening: seeds conserved', CG.totalSeeds(r.state) === 98);
  check('opening: some chains happened', r.events.some(e => e.type === 'chain'));
  check('opening: both scoops resolved', r.events.filter(e => e.type === 'scoop').length === 2);
  check('opening: phase cleared', r.state.opening === false);
  check('opening: flow is play', r.flow.kind === 'play' || r.flow.kind === 'round');

  // (3,3): P1's scoop captures the seeds in T3 — the hole P2 was going to
  // scoop — so P2's scoop is skipped (documented engine behaviour)
  const s2 = CG.newGame();
  const r2 = CG.applyOpening(s2, 3, 3);
  check('opening: capture skips opponent scoop', r2.events.filter(e => e.type === 'scoop').length === 1);
  check('opening: capture happened', r2.events.some(e => e.type === 'capture'));
  check('opening: capture-skip conserved', CG.totalSeeds(r2.state) === 98);
}

// ---------- 2. Extra turn: last seed into own Rumah ----------
{
  const s = CG.newGame();
  // P1 picks B0 (bottom-left): W gets a seed first, last of 7 lands in T4 -> chain path.
  // Instead pick B6? B6 path: B5,B4,B3,B2,B1,B0,W -> last seed in W -> extra turn.
  const r = CG.simulateTurn(s, 6); // ring of B6 is 10; 7 seeds: B5..B0 (6) then W
  check('sow from B6 ends in own Rumah -> extra turn', r.extraTurn === true);
  check('extra turn: P1 rumah got 1', r.state.stores[P1] === 1);
  check('extra turn: B0..B5 each +1', [0,1,2,3,4,5].every(i => r.state.houses[P1][i] === 8));
  check('extra turn: seeds conserved', CG.totalSeeds(r.state) === 98);
}

// ---------- 3. Capture (JKKN "tembak") needs a full round; else "mati" ----------
{
  const s = CG.newGame();
  // custom position: P1 has B1=15; P2 has T1=3, rest 0.
  // 15 seeds from B1 run one full ring past the own Rumah (W) and the last
  // seed lands back in the emptied B1 -> capture of the opposite hole (T1).
  s.houses[P1] = [0, 15, 0, 0, 0, 0, 0];
  s.houses[P2] = [0, 3, 0, 0, 0, 0, 0];
  const r = CG.simulateTurn(s, 1);
  const cap = r.events.find(e => e.type === 'capture');
  check('full-round capture event fired', !!cap);
  check('capture took opposite hole (T1 = 3+1 sown) + last seed = 5', cap && cap.total === 5);
  check('capture: P1 rumah = 6 (1 sown into W + 5 captured)', r.state.stores[P1] === 6);
  check('capture: T1 emptied', r.state.houses[P2][1] === 0);
  check('capture: own hole emptied (last seed moved to Rumah)', r.state.houses[P1][1] === 0);
  check('capture: turn not extra', r.extraTurn === false);

  // JKKN "mati": last seed in an empty own hole WITHOUT a full round -> no capture
  const s3 = CG.newGame();
  s3.houses[P1] = [0, 1, 2, 0, 0, 0, 0];
  s3.houses[P2] = [3, 0, 0, 0, 0, 0, 0];
  const r3 = CG.simulateTurn(s3, 1); // scoop B1 (1 seed) -> drops into empty B0,
                                     // own side, but the own Rumah was never passed
  check('mati: no capture without a full round', !r3.events.some(e => e.type === 'capture'));
  check('mati: the seed stays in the hole', r3.state.houses[P1][0] === 1);
  check('mati: opposite hole untouched', r3.state.houses[P2][0] === 3);
  check('mati: turn not extra', r3.extraTurn === false);
}

// ---------- 4. Burnt holes are skipped while sowing ----------
{
  const s = CG.newGame();
  s.houses[P1] = [7, 0, 0, 1, 0, 0, 0]; // pick B0 with 7 seeds
  s.houses[P2] = [0, 0, 0, 0, 0, 0, 0]; // P2 holes empty
  s.burnt[P2][0] = true;                 // T0 burnt
  // path from B0: W, (T0 skipped), T1, T2, T3, T4, T5 -> last=T5 count 1, empty opp hole, turn ends
  const r = CG.simulateTurn(s, 0);
  check('burnt hole skipped: T0 still 0', r.state.houses[P2][0] === 0);
  check('seeds landed in T1..T6', [1,2,3,4,5,6].every(i => r.state.houses[P2][i] === 1));
  check('W got 1', r.state.stores[P1] === 1);
  check('no capture (opp empty hole)', !r.events.some(e => e.type === 'capture'));
  check('no extra turn', r.extraTurn === false);
}

// ---------- 5. Round end + JKKN game-over scoring ----------
{
  const s = CG.newGame();
  // P1 nearly out: B0=1 only, rumah holds 3. P2 full.
  s.opening = false; // crafted mid-game position
  s.houses[P1] = [1, 0, 0, 0, 0, 0, 0];
  s.stores[P1] = 3;
  const before = CG.totalSeeds(s);
  const r = CG.applyMove(s, 0); // P1's last seed drops into own Rumah -> extra turn,
                                // but P1 has no seeds left in holes -> round ends
  check('move triggers round end', r.flow.kind === 'round');
  check('P1 rumah 4 < 7 -> cannot refill even one hole -> game over', r.state.over === true);
  check('JKKN scoring: more Rumah seeds wins (P2: 49 vs P1: 4)', r.state.winner === P2);
  check('board holes cleared at game over',
    CG.sumHoles(r.state, P1) === 0 && CG.sumHoles(r.state, P2) === 0);
  check('seeds conserved through round end', CG.totalSeeds(r.state) === before);
}

// ---------- 6. Random playouts: conservation + invariants ----------
// Random play can wander for hundreds of rounds (real games end because
// players steer toward burning the opponent out, or concede), so we assert
// invariants here; termination-on-burnout is covered by tests 5 and 6b.
{
  let roundsSeen = new Set(), burntSeen = 0, games = 15;
  for (let g = 0; g < games; g++) {
    let s = CG.newGame();
    let moves = 0;
    while (!s.over && moves < 60000) {
      let r;
      if (s.opening) {
        const h1 = randLegalFor(s, CG.P1), h2 = randLegalFor(s, CG.P2);
        r = CG.applyOpening(s, h1, h2);
      } else {
        const legal = CG.legalMoves(s);
        if (legal.length === 0) throw new Error('no legal moves but game not over (move ' + moves + ')');
        r = CG.applyMove(s, legal[Math.floor(Math.random() * legal.length)]);
      }
      s = r.state;
      moves++;
      if (CG.totalSeeds(s) !== 98) throw new Error('seed leak! total=' + CG.totalSeeds(s) + ' game ' + g + ' move ' + moves);
      for (const p of [P1, P2]) {
        if (s.houses[p].some(n => n < 0)) throw new Error('negative hole');
        if (s.stores[p] < 0) throw new Error('negative store');
      }
      roundsSeen.add(s.round);
      if (s.burnt[P1].some(Boolean) || s.burnt[P2].some(Boolean)) burntSeen++;
    }
  }
  check('15 random games: seeds always 98, invariants hold', true);
  check('random games reached multiple rounds', roundsSeen.size >= 2);
  check('random games produced burnt holes', burntSeen > 0);
}

// ---------- 6b. Forced round transition: refill math + burnt holes ----------
{
  const s = CG.newGame();
  s.opening = false; // crafted mid-game position
  s.houses[P1] = [1, 0, 0, 0, 0, 0, 0]; // P1's last seed, rumah holds 13
  s.stores[P1] = 13;
  const before = CG.totalSeeds(s);
  const r = CG.applyMove(s, 0); // seed -> W, P1 out of holes -> round ends
  check('6b: round 2 starts', r.state.round === 2);
  check('6b: game not over', r.state.over === false);
  check('6b: P1 refilled 2 holes (14 = 7+7)', r.state.houses[P1][0] === 7 && r.state.houses[P1][1] === 7);
  check('6b: P1 holes 2..6 burnt', [2,3,4,5,6].every(i => r.state.burnt[P1][i] && r.state.houses[P1][i] === 0));
  check('6b: P1 rumah empty after refill', r.state.stores[P1] === 0);
  check('6b: P2 refilled all 7 holes', r.state.houses[P2].every(n => n === 7) && r.state.stores[P2] === 0);
  check('6b: loser (P1) starts round 2', r.state.turn === P1);
  check('6b: round 2 begins with simultaneous opening', r.state.opening === true);
  check('6b: seeds conserved', CG.totalSeeds(r.state) === before);
  const legal = CG.legalMoves(r.state);
  check('6b: legal moves exclude burnt holes', legal.length === 2 && legal.includes(0) && legal.includes(1));
}

// ---------- 6c. Simultaneous opening: extra-turn priority ----------
{
  // Both openings end in their own Rumah -> P1 gets the move first
  const a = CG.newGame();
  a.houses[CG.P1] = [0, 0, 0, 0, 0, 0, 7]; // B6: seeds run B5..B0 then Rumah -> extra
  a.houses[CG.P2] = [7, 0, 0, 0, 0, 0, 0]; // T0: seeds run T1..T6 then Rumah -> extra
  const beforeA = CG.totalSeeds(a); // crafted position, not the full 98
  const ra = CG.applyOpening(a, 6, 0);
  check('6c: both extra turns -> P1 moves first', ra.state.turn === P1);
  check('6c: opening conserved', CG.totalSeeds(ra.state) === beforeA);

  // Only P2's opening ends in the Rumah -> P2 moves next
  const b = CG.newGame();
  b.houses[CG.P1] = [0, 0, 0, 2, 0, 0, 0]; // B3: 2 seeds -> B2, B1 (empty, own side,
                                           // no full round) -> "mati", no capture
  b.houses[CG.P2] = [7, 0, 0, 0, 0, 0, 0]; // T0: seeds run to Rumah -> extra
  const beforeB = CG.totalSeeds(b);
  const rb = CG.applyOpening(b, 3, 0);
  check('6c: P2 extra turn -> P2 moves next', rb.state.turn === P2);
  check('6c: P1 opening mati (no full round) -> no capture', !rb.events.some(e => e.type === 'capture'));
  check('6c: opening conserved', CG.totalSeeds(rb.state) === beforeB);

  // applyMove is refused while the opening phase is active
  const c = CG.newGame();
  let threw = false;
  try { CG.applyMove(c, 0); } catch (e) { threw = true; }
  check('6c: applyMove refused during opening', threw);

  // burnt holes cannot be chosen in the opening
  const d = CG.newGame();
  d.burnt[P1][2] = true;
  let threw2 = false;
  try { CG.applyOpening(d, 2, 0); } catch (e) { threw2 = true; }
  check('6c: burnt hole refused in opening', threw2);
}

// ---------- 7. AI legality across difficulties ----------
{
  try {
    global.CG = CG; // in the browser logic.js exposes CG as a global
    const AI = require('./ai.js');
    const s = CG.newGame();
    s.opening = false; // test the mid-game search directly
    const mv = AI.bestMove(s);
    check('AI returns a legal move', CG.legalMoves(s).includes(mv));

    // every difficulty level must return a legal move from a mid-game
    // position (bestMove works on non-opening states)
    let mid = CG.newGame();
    for (let i = 0; i < 12; i++) {
      if (mid.opening) {
        mid = CG.applyOpening(mid, randLegalFor(mid, P1), randLegalFor(mid, P2)).state;
      } else {
        mid = CG.applyMove(mid, CG.legalMoves(mid)[0]).state;
      }
    }
    // guarantee a non-opening mid-game position (bestMove refuses openings)
    let midGuard = 0;
    while (mid.opening && midGuard++ < 10) {
      mid = CG.applyOpening(mid, randLegalFor(mid, P1), randLegalFor(mid, P2)).state;
    }
    for (let d = 1; d <= 5; d++) {
      const m2 = AI.bestMove(mid, d);
      check('difficulty ' + d + ': legal from mid-game', CG.legalMoves(mid).includes(m2));
    }

    // bestOpening must return a legal opening hole for either player
    const fresh = CG.newGame();
    for (const p of [P1, P2]) {
      const oh = AI.bestOpening(fresh, p, 3);
      check('bestOpening(' + p + '): legal hole',
        oh != null && !fresh.burnt[p][oh] && fresh.houses[p][oh] > 0);
    }

    // timing sanity: Master (depth 4) must not take absurdly long
    const t0 = Date.now();
    AI.bestMove(mid, 5);
    const ms = Date.now() - t0;
    check('Master-level move computed in ' + ms + 'ms (<5s)', ms < 5000);

    // AI-vs-AI playout at Master: legal + conserved, opening phase included
    let st = CG.newGame();
    let guard = 0;
    while (!st.over && guard < 20000) {
      let m;
      if (st.opening) {
        const h1 = AI.bestOpening(st, P1, 5);
        const h2 = AI.bestOpening(st, P2, 5);
        if (h1 == null || h2 == null) break;
        if (!CG.legalMoves({ ...st, turn: P1 }).includes(h1)) throw new Error('bad P1 opening');
        st = CG.applyOpening(st, h1, h2).state;
      } else {
        m = AI.bestMove(st, 5);
        if (m == null) break;
        if (!CG.legalMoves(st).includes(m)) throw new Error('AI played illegal move');
        st = CG.applyMove(st, m).state;
      }
      if (CG.totalSeeds(st) !== 98) throw new Error('seed leak during AI playout');
      guard++;
    }
    check('Master playout: legal + conserved for ' + guard + ' plies (over=' + st.over + ')', true);
  } catch (e) {
    check('AI: ' + e.message.split('\n')[0], false);
  }
}

// ---------- 8. LAN sync layer (sync.js) ----------
{
  const S = require('./sync.js');

  // digest: stable, clone-proof, and sensitive to every field class
  const s = CG.newGame();
  const d0 = S.stateDigest(s);
  check('8: digest stable across clone', S.stateDigest(JSON.parse(JSON.stringify(s))) === d0);
  const muts = [
    st => { st.houses.p1[0]++; },
    st => { st.houses.p2[3]--; },
    st => { st.stores.p1++; },
    st => { st.stores.p2 += 7; },
    st => { st.burnt.p2[5] = true; },
    st => { st.turn = P2; },
    st => { st.round++; },
    st => { st.opening = false; },
    st => { st.over = true; st.winner = P1; },
    st => { st.winner = P2; },
  ];
  check('8: every state-field change flips the digest',
    muts.every(fn => { const t = JSON.parse(JSON.stringify(s)); fn(t); return S.stateDigest(t) !== d0; }));

  // determinism: two games fed identical actions must stay bit-identical
  {
    let x = CG.newGame(), y = CG.newGame();
    let steps = 0;
    for (let k = 0; k < 400 && !x.over; k++) {
      if (x.opening) {
        const h1 = CG.legalMoves({ ...x, turn: P1 })[0];
        const h2 = CG.legalMoves({ ...x, turn: P2 })[0];
        x = CG.applyOpening(x, h1, h2).state;
        y = CG.applyOpening(y, h1, h2).state;
      } else {
        const h = CG.legalMoves(x)[0];
        x = CG.applyMove(x, h).state;
        y = CG.applyMove(y, h).state;
      }
      if (S.stateDigest(x) !== S.stateDigest(y)) throw new Error('parallel games diverged at step ' + k);
      steps++;
    }
    check('8: parallel deterministic games identical for ' + steps + ' plies', true);
  }

  // wire-level opening exchange: host resolves, guest verifies the digest
  {
    const h = CG.newGame(), g = CG.newGame();
    const rh = CG.applyOpening(h, 2, 4);
    const msg = { t: 'open', v: S.GAME_VERSION, h1: 2, h2: 4, d: S.stateDigest(rh.state), seq: 1 };
    const rg = CG.applyOpening(g, msg.h1, msg.h2);
    check('8: guest verifies host opening digest', S.stateDigest(rg.state) === msg.d);
    check('8: seq accepts first message', S.seqOk(0, msg));
  }

  // sequence validation
  check('8: seq in-order accepted', S.seqOk(0, { seq: 1 }) && S.seqOk(5, { seq: 6 }));
  check('8: seq gap/replay/missing rejected',
    !S.seqOk(0, { seq: 2 }) && !S.seqOk(1, { seq: 1 }) && !S.seqOk(0, {}));

  // short codes: round-trip every message type
  {
    const cases = [
      { t: 'hello', v: S.GAME_VERSION },
      { t: 'move', v: S.GAME_VERSION, h: 4, d: 'abc123xyz', seq: 3 },
      { t: 'choice', v: S.GAME_VERSION, h: 2, seq: 1 },
      { t: 'open', v: S.GAME_VERSION, h1: 3, h2: 5, d: 'zz9kkk0qq', seq: 2 },
      { t: 'reset', v: S.GAME_VERSION },
    ];
    let ok = true;
    for (const m of cases) {
      const back = S.decodeCode(S.encodeCode(m));
      if (!back || back.t !== m.t) { ok = false; break; }
      if (m.t === 'move' && (back.h !== m.h || back.d !== m.d.slice(0, 4))) { ok = false; break; }
      if (m.t === 'open' && (back.h1 !== m.h1 || back.h2 !== m.h2 || back.d !== m.d.slice(0, 4))) { ok = false; break; }
      if (m.t === 'hello' && back.v !== m.v) { ok = false; break; }
      if (m.t === 'choice' && back.h !== m.h) { ok = false; break; }
    }
    check('8: codes round-trip for all message types', ok);
    check('8: codes tolerate case & separators',
      S.decodeCode(' m4 AB12 ').t === 'move' && S.decodeCode('K·3').h === 3 &&
      S.decodeCode('O3-5').h2 === 5 && S.decodeCode('r').t === 'reset');
    check('8: garbage codes rejected',
      S.decodeCode('hello') === null && S.decodeCode('') === null &&
      S.decodeCode('X9') === null && S.decodeCode('M9zzzz') === null);
  }

  // digest matching: full (WebRTC) and prefix (short-code) comparisons
  check('8: digestMatch full & prefix',
    S.digestMatch('abc123def', 'abc123def') && S.digestMatch('abc123def', 'abc1') &&
    !S.digestMatch('abc123def', 'xyz1'));

  // resync state-shape gate: the wire is only trusted for engine-shaped states
  {
    const valid = CG.newGame();
    check('8: shape accepts a fresh game state', S.stateShapeOk(valid));

    // ...and every engine-reachable state through a whole played game
    let played = CG.newGame(), shapeOk = true;
    for (let k = 0; k < 60 && !played.over; k++) {
      if (played.opening) {
        const h1 = CG.legalMoves({ ...played, turn: P1 })[0];
        const h2 = CG.legalMoves({ ...played, turn: P2 })[0];
        played = CG.applyOpening(played, h1, h2).state;
      } else {
        played = CG.applyMove(played, CG.legalMoves(played)[0]).state;
      }
      if (!S.stateShapeOk(played)) { shapeOk = false; break; }
    }
    check('8: shape accepts states through a whole game', shapeOk);

    const badCases = [
      ['null', () => null],
      ['non-object', () => 42],
      ['array', () => []],
      ['houses as string', s => ({ ...s, houses: 'junk' })],
      ['houses missing a row', s => ({ ...s, houses: { p1: s.houses.p1 } })],
      ['houses row wrong length', s => ({ ...s, houses: { ...s.houses, p2: s.houses.p2.slice(1) } })],
      ['houses row not an array', s => ({ ...s, houses: { ...s.houses, p1: '7777777' } })],
      ['non-integer seeds', s => ({ ...s, houses: { ...s.houses, p1: [1.5, ...s.houses.p1.slice(1)] } })],
      ['string seeds', s => ({ ...s, houses: { ...s.houses, p1: ['7', ...s.houses.p1.slice(1)] } })],
      ['negative seeds', s => ({ ...s, houses: { ...s.houses, p1: [-1, ...s.houses.p1.slice(1)] } })],
      ['stores missing', s => ({ ...s, stores: undefined })],
      ['stores non-numeric', s => ({ ...s, stores: { ...s.stores, p1: '3' } })],
      ['burnt not booleans', s => ({ ...s, burnt: { ...s.burnt, p2: ['0', '1', '2', '3', '4', '5', '6'] } })],
      ['burnt missing a row', s => ({ ...s, burnt: { p1: s.burnt.p1 } })],
      ['turn invalid', s => ({ ...s, turn: 'p3' })],
      ['turn missing', s => ({ ...s, turn: undefined })],
      ['round non-integer', s => ({ ...s, round: 1.5 })],
      ['round missing', s => ({ ...s, round: undefined })],
      ['opening not boolean', s => ({ ...s, opening: 'yes' })],
      ['over not boolean', s => ({ ...s, over: 0 })],
      ['winner invalid', s => ({ ...s, winner: 'p3' })],
      ['winner non-string', s => ({ ...s, winner: 1 })],
    ];
    check('8: shape rejects ' + badCases.length + ' malformed states',
      badCases.every(([, fn]) => !S.stateShapeOk(fn(valid))));
    check('8: shape tolerates unknown extra fields',
      S.stateShapeOk({ ...valid, mystery: { deep: [1, 2] }, flag: true }));
    // the exact class that used to slip through the old existence-only check
    check('8: shape rejects the old shallow-check bypass',
      !S.stateShapeOk({ houses: 'junk', stores: { p1: 0, p2: 0 } }));
  }

  // bestMove must refuse opening states (simultaneous picks use bestOpening)
  {
    global.CG = CG;
    const AI = require('./ai.js');
    check('8: bestMove returns null during opening', AI.bestMove(CG.newGame(), 3) === null);
  }
}

// ---------- 9. QR encoder (LAN pairing blobs) ----------
{
  const CGQR = require('./qr.js');
  const qr = CGQR.encode('hello');
  check('9: short input -> version 1', qr.version === 1 && qr.size === 21);
  check('9: finder corners dark',
    qr.modules[0][0] === 1 && qr.modules[0][6] === 1 && qr.modules[6][0] === 1);
  check('9: dark module set', qr.modules[qr.size - 8][8] === 1);
  check('9: mask in range', qr.mask >= 0 && qr.mask <= 7);
  const big = CGQR.encode('x'.repeat(1100));
  check('9: 1.1 KB -> high version', big.version >= 20 && big.size === big.version * 4 + 17);
  check('9: byte capacities v1/v10/v40',
    CGQR.byteCapacity(1) === 17 && CGQR.byteCapacity(10) === 271 && CGQR.byteCapacity(40) === 2953);
}

// ---------- 10. Compact pairing records (net.js) ----------
const CGNet = require('./net.js');
(async () => {
  // representative Chrome data-channel offer SDP (dual-stack host candidates)
  const SDP = [
    'v=0',
    'o=Mozilla 8942754321 8942754321 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'a=extmap-allow-mix',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    'a=ice-ufrag:aB3d',
    'a=ice-pwd:Zk8Lm2Qp9Xv4Rt7W',
    'a=fingerprint:sha-256 3A:5F:9C:1E:7B:2D:48:AA:0C:6E:13:9F:57:DB:24:81:E6:70:AD:45:CF:82:1B:93:0A:F4:67:28:5D:13:BC:90',
    'a=setup:actpass',
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    'a=candidate:651719823 1 udp 2130706431 192.168.1.23 52345 typ host generation 0 ufrag aB3d network-cost 10',
    'a=candidate:1719823 1 udp 1694498655 fe80::abcd:1234:5678:90ab 52346 typ host generation 0 ufrag aB3d network-cost 10',
    'a=end-of-candidates',
  ].join('\r\n');

  const rec = CGNet.extractRecord(SDP, 0);
  check('10: record extracted (v1, offer)', rec instanceof Uint8Array && rec[0] === 1 && rec[1] === 0);
  check('10: record is small (< 110 bytes)', rec.length < 110);

  const sdp2 = CGNet.buildSdp(rec);
  check('10: rebuilt SDP keeps ufrag', sdp2.includes('a=ice-ufrag:aB3d'));
  check('10: rebuilt SDP keeps pwd', sdp2.includes('a=ice-pwd:Zk8Lm2Qp9Xv4Rt7W'));
  check('10: rebuilt SDP keeps fingerprint', sdp2.includes('a=fingerprint:sha-256 3A:5F:9C:1E'));
  check('10: rebuilt SDP keeps setup role', sdp2.includes('a=setup:actpass'));
  check('10: rebuilt SDP keeps datachannel m-line',
    sdp2.includes('m=application 9 UDP/DTLS/SCTP webrtc-datachannel'));
  check('10: rebuilt SDP keeps v4 candidate', sdp2.includes('192.168.1.23 52345'));
  check('10: rebuilt SDP keeps v6 candidate (expanded form)',
    sdp2.includes('fe80:0:0:0:abcd:1234:5678:90ab 52346'));
  check('10: rebuilt SDP ends candidates', sdp2.includes('a=end-of-candidates'));

  // extract -> build -> extract must reproduce an identical record
  const rec2 = CGNet.extractRecord(sdp2, 0);
  check('10: extract/build round-trip is stable', Buffer.compare(Buffer.from(rec), Buffer.from(rec2)) === 0);

  // Chrome on Windows emits mDNS host candidates with a hostname token
  const sdpMDNS = SDP.replace(
    'a=candidate:1719823 1 udp 1694498655 fe80::abcd:1234:5678:90ab 52346 typ host generation 0 ufrag aB3d network-cost 10',
    'a=candidate:1719823 1 udp 1694498655 db2cc59a48919621a57d43445d01.local 5767 typ host generation 0 network-cost 999');
  const recMDNS = CGNet.extractRecord(sdpMDNS, 0);
  const sdpMDNS2 = CGNet.buildSdp(recMDNS);
  check('10: mDNS token candidate preserved verbatim',
    sdpMDNS2.includes('db2cc59a48919621a57d43445d01.local 5767'));

  // Firefox-style uppercase transport must still be accepted
  const sdpFF = SDP.replace(' 1 udp 2130706431', ' 1 UDP 2130706431');
  check('10: uppercase transport (Firefox style) accepted',
    CGNet.extractRecord(sdpFF, 0).length === rec.length);

  // a non-conforming SDP must throw, so callers can fall back to the full SDP
  let threw = false;
  try { CGNet.extractRecord('v=0\r\ns=-\r\n', 0); } catch (e) { threw = true; }
  check('10: extractRecord rejects non-conforming SDP', threw);

  // 'C' blob: unpack must rebuild the SDP
  const cBlob = 'C' + Buffer.from(rec).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const cp = await CGNet.unpack(cBlob);
  check('10: unpack C yields offer + rebuilt sdp',
    cp.type === 'offer' && cp.sdp.includes('a=ice-ufrag:aB3d'));

  // legacy 'G' blobs must still unpack (read-compatibility)
  if (typeof CompressionStream === 'function') {
    const gBlob = await CGNet.pack({ type: 'offer', sdp: SDP }); // same SDP, whole format
    const gp = await CGNet.unpack(gBlob);
    check('10: legacy G blob still unpacks', gp.type === 'offer' && gp.sdp === SDP);
    check('10: C blob is far shorter than G blob', cBlob.length * 3 < gBlob.length);
    console.log('     (C blob ' + cBlob.length + ' chars vs G blob ' + gBlob.length + ' chars)');
  } else {
    check('10: CompressionStream unavailable — legacy blob test skipped', true);
  }

})();

// ---------- 11. QR encoder <-> bundled jsQR decoder interop ----------
const CGQR11 = require('./qr.js');
const jsQRmod = require('./jsqr.min.js');
const jsQR = typeof jsQRmod === 'function' ? jsQRmod
  : (jsQRmod && (jsQRmod.jsQR || jsQRmod.default)) || jsQRmod;
(async () => {
  // rasterize our encoder's matrix to raw RGBA and hand it to jsQR,
  // exactly like the browser fallback does with a canvas
  function decodeQr(payload, scale) {
    const qr = CGQR11.encode(payload);
    const quiet = 4;
    const total = (qr.size + quiet * 2) * scale;
    const data = new Uint8ClampedArray(total * total * 4);
    for (let y = 0; y < total; y++) {
      for (let x = 0; x < total; x++) {
        const mr = Math.floor(y / scale) - quiet, mc = Math.floor(x / scale) - quiet;
        const on = mr >= 0 && mc >= 0 && mr < qr.size && mc < qr.size && qr.modules[mr][mc];
        const i = (y * total + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = on ? 0 : 255;
        data[i + 3] = 255;
      }
    }
    return jsQR(data, total, total);
  }
  check('11: jsQR loadable', typeof jsQR === 'function');
  if (typeof jsQR === 'function') {
    // a realistic compact pairing blob (~225 chars) must survive the round-trip
    const blob = 'C' + 'AbCdEf0123456789'.repeat(14);
    const d1 = decodeQr(blob, 4);
    check('11: jsQR decodes a compact pairing blob', d1 && d1.data === blob);
    const d2 = decodeQr('hello', 4);
    check('11: jsQR decodes short payload', d2 && d2.data === 'hello');
    const long = 'x'.repeat(1100);
    const d3 = decodeQr(long, 3);
    check('11: jsQR decodes long payload', d3 && d3.data === long);
  }

})();

// ---------- 12. Peer lifecycle: transient 'disconnected' gets a grace period ----------
(async () => {
  // Stub RTCPeerConnection — net.js uses the bare global, so a fake lets us
  // drive connection-state transitions without a real network. A short
  // dropGraceMs keeps the test fast while exercising the same code path.
  class FakeRTC {
    constructor() {
      this.connectionState = 'new';
      this.iceGatheringState = 'complete';
      this.localDescription = null;
      this.onconnectionstatechange = null;
      FakeRTC.last = this;
    }
    addEventListener(type, fn) { if (type === 'icegatheringstatechange') fn({}); }
    createDataChannel() {
      return { readyState: 'open', onopen: null, onclose: null, onmessage: null, send() {}, close() {} };
    }
    async createOffer() { return { type: 'offer', sdp: '' }; }
    async createAnswer() { return { type: 'answer', sdp: '' }; }
    async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription(d) { this.localDescription = d; }
    close() { this.connectionState = 'closed'; }
  }
  const realRTC = global.RTCPeerConnection;
  global.RTCPeerConnection = FakeRTC;
  try {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const closes = [];
    const peer = CGNet.createPeer(true, { onClose: r => closes.push(r) }, { dropGraceMs: 60 });
    const pc = FakeRTC.last;
    const fire = st => { pc.connectionState = st; if (pc.onconnectionstatechange) pc.onconnectionstatechange(); };

    fire('connected');
    fire('disconnected');               // transient drop — grace period starts
    check('12: disconnected does not drop immediately', closes.length === 0);
    fire('connected');                  // recovery — grace period cancelled
    await sleep(150);
    check('12: recovery within grace cancels the drop', closes.length === 0);

    fire('disconnected');               // drop again, no recovery this time
    await sleep(200);                   // grace expired (60ms)
    check('12: unresolved disconnected drops after grace',
      closes.length === 1 && closes[0] === 'disconnected');

    closes.length = 0;
    fire('connected');
    fire('failed');                     // terminal — no grace period
    check('12: failed drops immediately', closes.length === 1 && closes[0] === 'failed');

    closes.length = 0;
    fire('connected');
    fire('disconnected');               // grace period starts...
    peer.close();                       // ...but an explicit close cancels it
    await sleep(150);
    check('12: close() cancels a pending drop', closes.length === 0);
  } finally {
    global.RTCPeerConnection = realRTC;
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();