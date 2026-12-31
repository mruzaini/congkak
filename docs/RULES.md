# Congkak — Rules

This document describes the rule set of the game, based on the authoritative record of
**Congkak** by JKKN (Jabatan Kebudayaan dan Kesenian Negara / National Department for Culture
and Arts, Malaysia): <https://pemetaanbudaya.jkkn.gov.my/senibudaya/detail/1344>. It then maps
that rule set onto the exact geometry and edge cases implemented by `logic.js`.

> Congkak belongs to the Southeast Asian *mancala* family, but these are its own distinctive
> rules — **not** African mancala (Kalah / Oware). JKKN highlights two differences that matter:
> both players begin **simultaneously** on the first turn, and sowing runs **clockwise**
> (many related games run counterclockwise).

## Board and terminology (JKKN)

- The board is elongated and boat-shaped, carved from hardwood (cengal or merbau), about
  80 cm × 18 cm. Variations exist with 5, 7 or 9 village holes; **seven is the Malaysian
  standard** — the board implemented here.
- The small holes are called **kampung** ("villages"); the two large end holes are the
  **rumah** ("houses"), also called **ibu** ("mothers"). Each player's rumah sits at their
  far left.
- The seeds (*biji congkak*) are glass marbles, red saga seeds, rubber seeds or any small
  rounded object; traditionally **7 per hole** (5 or 9 in other variations).
- On screen, the top player is **Player 2 (P2)** and the bottom player is **Player 1 (P1)**:

```
        T0  T1  T2  T3  T4  T5  T6      <- P2 holes (top row)
   W  [.............................]  E
        B0  B1  B2  B3  B4  B5  B6      <- P1 holes (bottom row)

   W (west, left end)   = P1's Rumah
   E (east, right end)  = P2's Rumah
```

- P1 sits at the bottom, so P1's rumah is on P1's far left (the west end, `W`); P2's far
  left is the east end (`E`).

Sowing is **clockwise**. The 16 positions form a ring; starting at P1's leftmost hole `B0`:

```
 0:B0  1:W  2:T0  3:T1  4:T2  5:T3  6:T4  7:T5  8:T6  9:E
 10:B6  11:B5  12:B4  13:B3  14:B2  15:B1   (back to 0:B0)
```

A player sows into **their own Rumah** but **skips the opponent's Rumah**.

## Setup

- 7 seeds in every hole → **98 seeds** total. Both Rumah start empty.
- The game starts in the **opening** phase (see below).

## Your turn

Take **all** seeds from any one kampung on your side and sow them **clockwise**, one seed per
hole. You drop a seed into your own Rumah when you pass it, but you skip your opponent's Rumah
entirely. If your turn comes but none of your kampungs holds seeds, your turn passes
automatically to the opponent (JKKN general rule).

### Where the last seed lands

JKKN's "special movement rules", mapped onto the engine:

| Last seed lands in | Result |
|--------------------|--------|
| **Your own Rumah** | **Extra turn** — play again from any of your holes that still holds seeds. |
| **A hole that already held seeds** (either side) | **Chain**: pick up everything in that hole and keep sowing from the next position — possibly several times. |
| **An empty hole on your side, after a full round** (your sowing passed your own Rumah and came back to your side) | **Capture — *tembak***: take every seed from the hole **directly opposite**, plus your last seed, into your own Rumah. Turn ends. |
| **An empty hole on your side, without a full round** | ***Mati* ("dead")** — the turn simply ends; no capture. |
| **An empty hole on the opponent's side** | Turn ends; nothing is captured (*mati di kawasan lawan*). |

Captures only ever happen into an empty hole on **your own** side, and — per JKKN — only after
a full round. The engine tracks this with a `passedOwnStore` flag that is set as soon as any
seed of the turn (including chain re-sowings) lands in the mover's own Rumah.

### Chains (implied by the *mati* rule)

JKKN never spells chains out, but its *mati* rule supports them: *mati* fires only when the
last seed lands in an **empty** hole on your side without a full round. The careful word
"empty" implies the complement — a last seed landing in a hole that **already held seeds**
is not *mati*, and the turn stays alive. This implementation takes that reading: **chain** —
pick up everything in that hole and keep sowing from the next position, possibly chaining
several times. A chain that ends in your own Rumah grants an extra turn; a chain that ends
in an empty hole on your side captures as above (the full-round flag stays set once the
Rumah was passed). Chains are also a familiar feature of kampung play.

## Simultaneous opening

JKKN: the game begins with **both players simultaneously** selecting one kampung on their own
side and picking up all its seeds. Every round of this game begins the same way:

- Both players choose a hole on their own side **at the same time**; both scoops resolve.
- The two scoops resolve one after the other on the live board (as would physically happen
  when two people sow at the same moment). Chains and captures inside a scoop work as usual.
- If P1's scoop empties P2's chosen hole (a capture landing exactly there), P2's opening
  scoop simply has no seeds to sow.
- If an opening scoop ends in that player's own Rumah, they may play again. **If both earn an
  extra turn, Player 1 goes first.** Otherwise the round's starting player continues.

In the UI this is presented as both players picking a hole; in 2‑player and LAN modes the
picks resolve together once both are in.

## Rounds and burnt holes

- A **round** ends when a player has **no seeds left in their holes**. The remaining seeds on
  the board are awarded to the **opponent** of the player who ran out.
- A **new round** starts: each player refills their kampungs with **7 seeds each from their
  own Rumah**, working from their own left.
  - Holes that **cannot be filled to 7** are **burnt** (*terbakar*): they are empty, skipped
    while sowing, and unusable for that round. JKKN: a kampung that cannot be filled "is
    considered burnt and may no longer be used in subsequent rounds".
  - Leftover seeds stay in the Rumah.
- The player who **ran out first** starts the next round, and each new round again begins with
  the simultaneous opening.

## Ending the game (JKKN scoring)

JKKN: the game continues **until one player no longer has enough seeds to fill even one
kampung** — i.e. at refill time their Rumah holds fewer than 7 seeds. Then:

- the seeds inside each **Rumah** are counted;
- the player with **more seeds in their Rumah** wins;
- if the Rumah counts tie, the player with **more burnt kampungs** is considered the loser
  (if the burnt counts also tie, the game is a draw).

In the engine this is the `stuck` check in `endRound`: as soon as either player's Rumah holds
fewer than 7 seeds at a round transition, the game ends, the board is cleared, and the winners
are decided by Rumah contents with the burnt-hole tiebreak. Note that the seeds resting in
holes at that moment do **not** count — only the Rumah contents, per JKKN.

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

## Source

- JKKN (National Department for Culture and Arts, Malaysia), *Pemetaan Budaya* —
  ["Congkak", Permainan Tradisional](https://pemetaanbudaya.jkkn.gov.my/senibudaya/detail/1344).
  Compiled by Amsalib bin Pisali (Fakulti Muzik dan Seni Persembahan, UPSI). Used here for the
  terminology (kampung/rumah/ibu, mati, tembak, terbakar), the simultaneous opening, the
  clockwise sowing direction, the full-round capture condition, the burnt-hole refill rule and
  the Rumah-only end scoring.