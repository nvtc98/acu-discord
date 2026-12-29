import { describe, expect, it } from "vitest";
import { CARDS } from "../src/data/cards";
import { endTurn, legalPlays, newGame, playCard, totalPower } from "../src/engine/rules";
import type { GameEvent, GameState } from "../src/engine/types";
import { mirrorEvent, mirrorState } from "../src/game/mirror";
import { opponentDeck } from "../src/game/deck";
import { mulberry32 } from "../src/util/rng";

describe("a battle seen from the other side", () => {
  it("follows the same rules: a mirrored move gives the mirrored battle, for whole games", () => {
    let moves = 0;
    const kinds = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const rng = mulberry32(seed);
      let state: GameState = newGame({ bottom: opponentDeck(CARDS, rng), top: opponentDeck(CARDS, rng) }, seed % 2 ? "bottom" : "top", rng).state;
      const total = state.bottomStartHP + state.topStartHP;
      while (!state.winner && moves < 5000) {
        const plays = legalPlays(state);
        const play = plays.length && rng() < 0.8 ? plays[Math.floor(rng() * plays.length)] : null;
        const go = (from: GameState) =>
          play ? playCard(from, play.uid, play.lane, mulberry32(moves)) : endTurn(from, mulberry32(moves));
        const mirrored = mirrorState(state);
        expect(mirrorState(mirrored)).toEqual(state);
        expect(totalPower(mirrored, "top")).toBe(totalPower(state, "bottom"));
        // Random picks and the order of abilities may go by the board's top to bottom, so only plays compare exactly.
        const real = go(state);
        const there = real.events.map((e) => mirrorEvent(e, total));
        expect(there.map((e) => mirrorEvent(e, total))).toEqual(real.events);
        if (play && !real.events.some((e) => e.type === "ability" || e.type === "moved" || e.type === "cloned")) {
          const reflected = go(mirrored);
          expect(reflected.state).toEqual(mirrorState(real.state));
          expect(reflected.events).toEqual(there);
        }
        real.events.forEach((e: GameEvent) => kinds.add(e.type));
        state = real.state;
        moves++;
      }
    }
    expect([...kinds]).toEqual(expect.arrayContaining(["played", "moved", "tide_shifted", "game_over", "ability"]));
  });
});
