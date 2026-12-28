# Congkak — Rules

This document describes the complete rule set as implemented by `logic.js`. It expands on the in‑game **Rules** modal with the exact geometry and edge cases the engine handles.

> Congkak belongs to the Southeast Asian *mancala* family, but these are its own distinctive rules — **not** African mancala (Kalah / Oware). The differences that matter: the simultaneous opening, capture‑into‑an‑opposite‑empty‑hole, and burnt holes.

## Board and geometry

The board is drawn with the top player as **Player 2 (P2)** and the bottom player as **Player 1 (P1)**:

```
        T0  T1  T2  T3  T4  T5  T6      <- P2 holes (top row)
   W  [.............................]  E
        B0  B1  B2  B3  B4  B5  B6      <- P1 holes (bottom row)

   W (west, left end)   = P1's Rumah
   E (east, right end)  = P2's Rumah
```

- Each player owns the row **nearer to them** and one **Rumah** (store).
- P1 sits at the bottom, so P1's Rumah is on P1's far left (the west end, `W`).
- P2 sits at the top, so P2's far left is the east end (`E`).

Sowing is **clockwise**. The 16 positions form a ring; starting at P1's leftmost hole `B0`, the ring order is:

```
 0:B0  1:W  2:T0  3:T1  4:T2  5:T3  6:T4  7:T5  8:T6  9:E
 10:B6  11:B5  12:B4  13:B3  14:B2  15:B1   (back to 0:B0)
```

A player sows into **their own Rumah** but **skips the opponent's Rumah**.

## Setup

- 7 seeds in every hole → **98 seeds** total.
- Both Rumah start empty.
- The game starts in the **opening** phase (see below).

## Your turn

Take **all** seeds from any one hole on your side and sow them **clockwise**, one seed per hole. You drop a seed into your own Rumah when you pass it, but you skip your opponent's Rumah entirely (it never receives a seed from you).

### Where the last seed lands

After sowing, resolve the hole/receiving position that received the **final** seed:

| Last seed lands in | Result |
|--------------------|--------|
| **Your own Rumah** | **Extra turn** — you play again (if you still have seeds on the board). |
| **A hole that already had seeds** (either side) | **Chain** — pick up everything in that hole and keep sowing from the next position. This can chain several times. |
| **An empty hole on your side** | **Capture** — take the seeds in the hole **directly opposite** yours, *plus your last seed*, into your own Rumah. Your turn ends. |
| **An empty hole on the opponent's side** | Turn ends; the seed stays in that hole. |

A chain that ends in your own Rumah grants an extra turn as above. Captures only happen into an empty hole on **your own** side.

## Simultaneous opening

Every round begins with the **simultaneous opening**: both players choose a hole on their own side **at the same time**, and both scoops resolve.

- The two scoops resolve one after the other on the live board (as would physically happen when two people sow at the same moment). Chains and captures inside a scoop work as usual.
- If P1's scoop empties P2's chosen hole (a capture landing exactly there), P2's opening scoop simply has no seeds to sow.
- If an opening scoop ends in that player's own Rumah, they may play again. **If both earn an extra turn, Player 1 goes first.** Otherwise the round's starting player continues.

In the UI this is presented as both players picking a hole; in 2‑player and LAN modes the picks resolve together once both are in.

## Rounds and burnt holes

- A **round** ends when a player has **no seeds left in their holes**. The remaining seeds on the board are awarded to the **opponent** of the player who ran out.
- A **new round** starts: each player refills their holes with **7 seeds each from their own Rumah**, working from their own left.
  - Holes that **cannot be filled to 7** are **burnt**: they are empty, skipped while sowing, and unusable by either player for that round.
  - Leftover seeds stay in the Rumah.
- The player who **ran out first** starts the next round.
- Each new round again begins with the simultaneous opening.

## Ending the game

The game ends when a player's side is **completely burnt out** — they cannot refill even one hole (their Rumah had fewer than 7 seeds at refill time).

- If only one side is fully burnt, that side loses.
- If both sides are fully burnt, the winner is the player with more seeds (Rumah contents plus seeds still in holes); a tie is a draw.

## Engine API (for reference)

The rules live in `logic.js` as the `CG` module. Key functions:

| Function | Purpose |
|----------|---------|
| `CG.newGame()` | Returns a fresh game state (98 seeds, opening phase). |
| `CG.applyMove(state, holeIdx)` | Applies a normal turn for `state.turn`. Returns `{ state, events, extraTurn, flow }`. Throws during the opening phase. |
| `CG.applyOpening(state, h1, h2)` | Resolves the simultaneous opening (`h1` = P1's pick, `h2` = P2's pick). |
| `CG.simulateTurn(state, holeIdx, asPlayer)` | Simulates one full turn without mutating the input; `asPlayer` overrides whose turn it is (used for the opening). |
| `CG.legalMoves(state)` | List of legal hole indices for `state.turn`. |
| `CG.housesEmpty(state, p)` | Whether player `p` has no seeds in their holes. |
| `CG.totalSeeds(state)` | Total seeds across holes and both Rumah. |

`flow` from `applyMove` is one of:
- `{ kind: 'extra' }` — the mover plays again,
- `{ kind: 'switch', next }` — turn passes to `next`,
- `{ kind: 'round', loser, winner, over }` — the round ended (and possibly the game).

The state object shape is:

```js
{
  houses: { p1: number[7], p2: number[7] },
  stores: { p1: number, p2: number },
  burnt:  { p1: boolean[7], p2: boolean[7] },
  turn: 'p1' | 'p2',
  round: number,
  opening: boolean,
  over: boolean,
  winner: 'p1' | 'p2' | null,
}
```