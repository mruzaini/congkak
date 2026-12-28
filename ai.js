/* Computer opponent with adjustable difficulty (1..5).
 *
 * Difficulty controls three things:
 *   depth   — how many plies of the rules engine the search looks ahead
 *   jitter  — random noise added to move scores (more = weaker, more varied)
 *   blunder — chance of simply playing a random legal move
 *
 * The search walks the real rules engine (CG.applyMove), so extra turns,
 * captures, round transitions and burnt holes are all handled naturally.
 * Scores are always from the root player's (state.turn's) perspective. */
const CGAI = (() => {
  'use strict';

  // difficulty -> { depth, jitter, blunder }
  const LEVELS = {
    1: { depth: 1, jitter: 2.6, blunder: 0.45 },
    2: { depth: 2, jitter: 1.1, blunder: 0.18 },
    3: { depth: 2, jitter: 0.5, blunder: 0.00 },
    4: { depth: 3, jitter: 0.15, blunder: 0.00 },
    5: { depth: 4, jitter: 0.00, blunder: 0.00 },
  };
  const DEFAULT_LEVEL = 3;

  /* Static evaluation of a position, from `me`'s point of view.
   * Rumah contents dominate; seeds resting in holes count a little,
   * own holes positively, opponent holes negatively. */
  function leaf(s, me) {
    const opp = CG.other(me);
    const mine = s.stores[me] + 0.25 * CG.sumHoles(s, me);
    const theirs = s.stores[opp] + 0.25 * CG.sumHoles(s, opp);
    return mine - theirs;
  }

  /* Alpha-beta search over real engine moves. `me` is fixed (the root
   * player) even when the turn passes to the opponent mid-line. */
  function search(s, depth, alpha, beta, me) {
    if (s.over) {
      if (s.winner === me) return 1000 + s.stores[me];
      if (s.winner === null) return leaf(s, me);
      return -1000 - s.stores[CG.other(me)];
    }
    // a round transition inside the line re-opens the simultaneous-opening
    // phase, which cannot be searched as a single move — evaluate statically
    if (s.opening) return leaf(s, me);
    const moves = CG.legalMoves(s);
    if (moves.length === 0) return leaf(s, me);
    if (depth <= 0) return leaf(s, me);

    const maximizing = s.turn === me;
    let best = maximizing ? -Infinity : Infinity;
    for (const m of moves) {
      const val = search(CG.applyMove(s, m).state, depth - 1, alpha, beta, me);
      if (maximizing) {
        if (val > best) best = val;
        if (best > alpha) alpha = best;
      } else {
        if (val < best) best = val;
        if (best < beta) beta = best;
      }
      if (alpha >= beta) break;
    }
    return best;
  }

  /* Pick the best move for state.turn at the given difficulty.
   * difficulty is optional (default 3 = Medium). */
  function bestMove(state, difficulty) {
    if (state.opening) return null; // simultaneous opening — use bestOpening()
    const lvl = LEVELS[difficulty] || LEVELS[DEFAULT_LEVEL];
    const moves = CG.legalMoves(state);
    if (moves.length === 0) return null;

    if (lvl.blunder > 0 && Math.random() < lvl.blunder) {
      return moves[Math.floor(Math.random() * moves.length)];
    }

    let bestVal = -Infinity, best = [];
    for (const m of moves) {
      let val = search(CG.applyMove(state, m).state, lvl.depth - 1,
                       -Infinity, Infinity, state.turn);
      val += (Math.random() * 2 - 1) * lvl.jitter;
      if (val > bestVal + 1e-9) { bestVal = val; best = [m]; }
      else if (Math.abs(val - bestVal) <= 1e-9) best.push(m);
    }
    return best[Math.floor(Math.random() * best.length)];
  }

  /* Pick the AI's simultaneous-opening hole for `player`.
   * A single-scoop heuristic is enough here: prefer bigger Rumah gains,
   * extra turns, and long chains; blunder chance follows the difficulty. */
  function bestOpening(state, player, difficulty) {
    const lvl = LEVELS[difficulty] || LEVELS[DEFAULT_LEVEL];
    const legal = [];
    for (let i = 0; i < 7; i++) {
      if (!state.burnt[player][i] && state.houses[player][i] > 0) legal.push(i);
    }
    if (legal.length === 0) return null;
    if (lvl.blunder > 0 && Math.random() < lvl.blunder) {
      return legal[Math.floor(Math.random() * legal.length)];
    }
    const view = JSON.parse(JSON.stringify(state));
    view.turn = player;
    let bestVal = -Infinity, best = [];
    for (const m of legal) {
      const r = CG.simulateTurn(view, m);
      let val = 2 * (r.state.stores[player] - state.stores[player]);
      if (r.extraTurn) val += 2;
      val += (Math.random() * 2 - 1) * (lvl.jitter + 0.3);
      if (val > bestVal + 1e-9) { bestVal = val; best = [m]; }
      else if (Math.abs(val - bestVal) <= 1e-9) best.push(m);
    }
    return best[Math.floor(Math.random() * best.length)];
  }

  return { bestMove, bestOpening, LEVELS };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CGAI;