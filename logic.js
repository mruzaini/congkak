/* ============================================================
 * Congkak — pure rules engine (no DOM).
 *
 * Board geometry (as drawn on screen, top player = P2):
 *
 *        T0  T1  T2  T3  T4  T5  T6      <- P2 holes (top row)
 *   W  [.............................]  E
 *        B0  B1  B2  B3  B4  B5  B6      <- P1 holes (bottom row)
 *
 *   W (west, left end)  = P1's Rumah   (P1 sits at the bottom;
 *   E (east, right end) = P2's Rumah    their far left is west)
 *
 * Sowing is CLOCKWISE. Ring order starting at B0:
 *   0:B0  1:W  2:T0  3:T1  4:T2  5:T3  6:T4  7:T5  8:T6  9:E
 *   10:B6  11:B5  12:B4  13:B3  14:B2  15:B1   (back to 0:B0)
 *
 * A player sows into their own Rumah but skips the opponent's.
 * ============================================================ */

const CG = (() => {
  'use strict';

  const P1 = 'p1', P2 = 'p2';
  const B_RING = [0, 15, 14, 13, 12, 11, 10]; // P1 hole i -> ring index
  const T_RING = [2, 3, 4, 5, 6, 7, 8];       // P2 hole i -> ring index
  const RING = 16;
  const STORE_RING = { [P1]: 1, [P2]: 9 };    // own Rumah ring
  const SEEDS_PER_HOLE = 7;
  const MAX_CHAIN = 1000; // safety valve against infinite chains

  const other = p => (p === P1 ? P2 : P1);
  const holeRing = (p, i) => (p === P1 ? B_RING[i] : T_RING[i]);

  function ringToPos(ring) {
    if (ring === STORE_RING[P1]) return { kind: 'store', player: P1 };
    if (ring === STORE_RING[P2]) return { kind: 'store', player: P2 };
    for (let i = 0; i < 7; i++) {
      if (B_RING[i] === ring) return { kind: 'hole', player: P1, i };
      if (T_RING[i] === ring) return { kind: 'hole', player: P2, i };
    }
    throw new Error('bad ring ' + ring);
  }

  const clone = s => JSON.parse(JSON.stringify(s));

  function newGame() {
    return {
      houses: { [P1]: Array(7).fill(SEEDS_PER_HOLE), [P2]: Array(7).fill(SEEDS_PER_HOLE) },
      stores: { [P1]: 0, [P2]: 0 },
      burnt: { [P1]: Array(7).fill(false), [P2]: Array(7).fill(false) },
      turn: P1,
      round: 1,
      opening: true,   // authentic simultaneous first turn of the round
      over: false,
      winner: null,
    };
  }

  const sumHoles = (s, p) => s.houses[p].reduce((a, b) => a + b, 0);
  const totalSeeds = s =>
    sumHoles(s, P1) + sumHoles(s, P2) + s.stores[P1] + s.stores[P2];

  const housesEmpty = (s, p) => s.houses[p].every(n => n === 0);

  function legalMoves(s) {
    const p = s.turn;
    const out = [];
    for (let i = 0; i < 7; i++) {
      if (!s.burnt[p][i] && s.houses[p][i] > 0) out.push(i);
    }
    return out;
  }

  /* A ring position is skipped while sowing if it is the opponent's
   * Rumah, or a burnt hole (burnt holes never receive seeds). */
  function isSkipped(s, player, ring) {
    if (ring === STORE_RING[other(player)]) return true;
    const pos = ringToPos(ring);
    return pos.kind === 'hole' && s.burnt[pos.player][pos.i];
  }

  function drop(s, ring) {
    const pos = ringToPos(ring);
    if (pos.kind === 'store') s.stores[pos.player]++;
    else s.houses[pos.player][pos.i]++;
  }

  /* Simulate one full turn (sow + chains + capture + extra turn).
   * Capture follows JKKN: it requires a full round (the sowing must have
   * passed the player's own Rumah); landing in an empty hole on your own
   * side without a full round is "mati" — the turn simply ends.
   * Returns { state, events, extraTurn } without touching the input.
   * `asPlayer` overrides state.turn — needed for the simultaneous opening,
   * where both players scoop while state.turn names only the starter. */
  function simulateTurn(state, holeIdx, asPlayer) {
    const player = asPlayer || state.turn;
    const s = clone(state);
    const events = [];
    let seeds = s.houses[player][holeIdx];
    if (seeds <= 0) throw new Error('no seeds in chosen hole');
    s.houses[player][holeIdx] = 0;
    events.push({ type: 'scoop', player, i: holeIdx, seeds });

    let ring = holeRing(player, holeIdx);
    let lastRing = ring;
    let chainSteps = 0;
    let passedOwnStore = false; // JKKN: a capture ("tembak") needs a full round

    for (;;) {
      // sow `seeds` one by one, clockwise, skipping opponent Rumah + burnt holes
      while (seeds > 0) {
        do { ring = (ring + 1) % RING; } while (isSkipped(s, player, ring));
        drop(s, ring);
        seeds--;
        lastRing = ring;
        const pos = ringToPos(ring);
        if (pos.kind === 'store' && pos.player === player) passedOwnStore = true;
        events.push(pos.kind === 'store'
          ? { type: 'drop', store: pos.player, seeds: 1 }
          : { type: 'drop', player: pos.player, i: pos.i, seeds: 1 });
        if (++chainSteps > MAX_CHAIN) throw new Error('chain too long');
      }

      // resolve where the last seed landed
      const pos = ringToPos(lastRing);
      if (pos.kind === 'store' && pos.player === player) {
        events.push({ type: 'extraTurn' });
        return { state: s, events, extraTurn: true };
      }
      if (pos.kind === 'hole') {
        const cnt = s.houses[pos.player][pos.i];
        if (cnt >= 2) {
          // chain: the hole already had seeds -> scoop all and keep sowing
          events.push({ type: 'chain', player: pos.player, i: pos.i, seeds: cnt });
          seeds = cnt;
          s.houses[pos.player][pos.i] = 0;
          continue; // ring stays; next loop iteration advances past it
        }
        // hole was empty before the drop
        if (pos.player === player && passedOwnStore) {
          // capture (JKKN "tembak"): a full round was sown — the last seed
          // takes the opposite hole's seeds + itself into own Rumah
          const opp = other(player);
          const taken = s.houses[opp][pos.i];
          s.houses[opp][pos.i] = 0;
          s.houses[player][pos.i] = 0; // the last seed leaves the hole too
          s.stores[player] += taken + 1;
          events.push({ type: 'capture', from: { player: opp, i: pos.i }, last: { player, i: pos.i }, taken, total: taken + 1 });
        }
        // otherwise the turn ends and the seed stays in the hole:
        //  - own side without a full round  -> JKKN "mati" (no capture)
        //  - opponent's side                -> JKKN "mati di kawasan lawan"
        return { state: s, events, extraTurn: false };
      }
      // last seed in opponent's Rumah cannot happen (it is skipped)
      throw new Error('unexpected landing');
    }
  }

  /* Refill one player's holes with 7 seeds each from their own Rumah,
   * starting at their own left. Holes that cannot be filled to 7 are
   * burnt for the round. Leftover seeds stay in the Rumah. */
  function refill(s, p) {
    const order = p === P1 ? [0, 1, 2, 3, 4, 5, 6] : [6, 5, 4, 3, 2, 1, 0];
    let left = s.stores[p];
    for (const i of order) {
      if (left >= SEEDS_PER_HOLE) {
        s.houses[p][i] = SEEDS_PER_HOLE;
        left -= SEEDS_PER_HOLE;
        s.burnt[p][i] = false;
      } else {
        s.houses[p][i] = 0;
        s.burnt[p][i] = true;
      }
    }
    s.stores[p] = left;
  }

  const allBurnt = s => s.burnt[P1].every(Boolean) || s.burnt[P2].every(Boolean);

  /* End the current round: award remaining seeds, refill, and decide
   * whether the game is over. Mutates `s`.
   *
   * Game-over + scoring follow the JKKN (National Department for Culture
   * and Arts) description of congkak: the game ends as soon as a player
   * can no longer fill even one hole from their Rumah (fewer than 7 seeds
   * at refill time); the winner is the player with more seeds in their
   * Rumah; if the Rumah counts tie, the player with more burnt holes
   * loses. */
  function endRound(s) {
    const mover = s.turn, opp = other(mover);
    const moverEmpty = housesEmpty(s, mover);
    const oppEmpty = housesEmpty(s, opp);

    // remaining seeds on the board are awarded to the opponent of the
    // player who ran out (if both ran out there is nothing to award)
    if (moverEmpty && !oppEmpty) s.stores[opp] += sumHoles(s, mover) + sumHoles(s, opp);
    else if (oppEmpty && !moverEmpty) s.stores[mover] += sumHoles(s, mover) + sumHoles(s, opp);

    // the player who ran out first starts the next round
    let loser;
    if (moverEmpty && !oppEmpty) loser = mover;
    else if (oppEmpty && !moverEmpty) loser = opp;
    else loser = s.stores[mover] <= s.stores[opp] ? mover : opp; // both empty

    // JKKN: the game ends when a player can no longer fill even one hole
    const stuck = [P1, P2].filter(p => s.stores[p] < SEEDS_PER_HOLE);
    if (stuck.length > 0) {
      s.over = true;
      for (const p of [P1, P2]) s.houses[p].fill(0); // board seeds were collected above
      const t1 = s.stores[P1], t2 = s.stores[P2];
      if (t1 !== t2) {
        s.winner = t1 > t2 ? P1 : P2;
      } else {
        // tie on Rumah contents -> the player with more burnt holes loses
        const b1 = 7 - Math.floor(s.stores[P1] / SEEDS_PER_HOLE);
        const b2 = 7 - Math.floor(s.stores[P2] / SEEDS_PER_HOLE);
        s.winner = b1 === b2 ? null : (b1 > b2 ? P2 : P1);
      }
      return { loser, winner: s.winner, over: s.over };
    }

    for (const p of [P1, P2]) {
      s.houses[p].fill(0);
      refill(s, p);
    }
    s.round++;
    s.turn = loser;
    s.opening = true; // each round begins with the simultaneous opening

    return { loser, winner: null, over: false };
  }

  /* Apply a move for the current player.
   * Returns { state, events, extraTurn, flow } where flow is
   * { kind: 'extra' } | { kind: 'switch', next } | { kind: 'round', ...endRound() }. */
  function applyMove(state, holeIdx) {
    const player = state.turn;
    if (state.over) throw new Error('game is over');
    if (state.opening) throw new Error('opening phase — use applyOpening');
    if (state.burnt[player][holeIdx]) throw new Error('hole is burnt');
    if (state.houses[player][holeIdx] <= 0) throw new Error('hole is empty');

    const res = simulateTurn(state, holeIdx);
    const s = res.state;
    s.turn = player;

    let flow;
    if (res.extraTurn && !housesEmpty(s, player)) {
      flow = { kind: 'extra' };
    } else {
      if (housesEmpty(s, player) || housesEmpty(s, other(player))) {
        flow = { kind: 'round', ...endRound(s) };
      } else {
        s.turn = other(player);
        flow = { kind: 'switch', next: s.turn };
      }
    }
    return { state: s, events: res.events, extraTurn: res.extraTurn, flow };
  }

  /* The authentic simultaneous opening: both players pick a hole on their
   * own side and both scoops resolve. The scoops resolve one after the
   * other on the live board (as would physically happen when two people
   * sow at the same moment); chains and captures inside a scoop work as
   * usual. If an opening scoop ends in the player's own Rumah they may
   * play again — when both earn it, Player 1 goes first. Otherwise the
   * round's starting player (state.turn) plays on.
   * Returns { state, events, flow }. */
  function applyOpening(state, h1, h2) {
    if (!state.opening) throw new Error('not in opening phase');
    for (const [p, h] of [[P1, h1], [P2, h2]]) {
      if (state.burnt[p][h]) throw new Error('hole is burnt');
      if (state.houses[p][h] <= 0) throw new Error('hole is empty');
    }
    const s = clone(state);
    const events = [];

    const r1 = simulateTurn(s, h1, P1);
    events.push(...r1.events);
    let cur = r1.state;

    // P1's scoop may have emptied P2's chosen hole (a capture landing
    // exactly there) — in that case P2's opening scoop simply has no
    // seeds to sow.
    let r2 = null;
    if (cur.houses[P2][h2] > 0) {
      r2 = simulateTurn(cur, h2, P2);
      events.push(...r2.events);
      cur = r2.state;
    }

    cur.opening = false;

    let flow;
    if (housesEmpty(cur, P1) || housesEmpty(cur, P2)) {
      flow = { kind: 'round', ...endRound(cur) };
    } else {
      cur.turn = r1.extraTurn ? P1 : (r2 && r2.extraTurn ? P2 : state.turn);
      flow = { kind: 'play' };
    }
    return { state: cur, events, flow };
  }

  return {
    P1, P2, other, newGame, applyMove, applyOpening, legalMoves, simulateTurn,
    housesEmpty, sumHoles, totalSeeds, ringToPos, holeRing,
    STORE_RING, SEEDS_PER_HOLE,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CG;