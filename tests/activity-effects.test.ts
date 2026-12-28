import { beforeAll, describe, expect, it, vi } from "vitest";
import type { BattleView } from "../src/activity/types";
import { CARD_INDEX, CARDS } from "../src/data/cards";
import { endTurn, playCard } from "../src/engine/rules";
import type { GameEvent, GameState, Seat } from "../src/engine/types";
import { viewOf } from "../src/serverless/activity-battle";
import { mulberry32 } from "../src/util/rng";
import { emptyGame, instance } from "./engine-helpers";

let effects: typeof import("../src/activity/effects");
beforeAll(async () => {
  // The page's modules look at the browser as they load.
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("document", { hidden: false, createElement: () => ({ append() {}, setAttribute() {}, addEventListener() {}, classList: { add() {} } }) });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
  effects = await import("../src/activity/effects");
});

const card = (id: string, seat: Seat) => instance(CARD_INDEX.get(id)!, seat);
const see = (state: GameState): BattleView =>
  viewOf({ id: "b", state, difficulty: "easy", variants: {}, origin: "practice", opponentName: "Bot", opponentPortrait: null, turnSnapshot: state } as unknown as Parameters<typeof viewOf>[0]);
const table = (seat: Seat) => {
  const state = emptyGame(seat, CARDS.slice(0, 12));
  state.players[seat].energy = 9;
  return state;
};
const casts = (before: GameState, result: { state: GameState; events: GameEvent[] }) =>
  effects.castsOf(result.events, see(before), see(result.state));

describe("effects of single cards", () => {
  it("covers every eternal and bargain card with an ability, and nothing else", () => {
    const wanted = CARDS.filter((c) => c.ability && (c.rarity === "eternal" || c.rarity === "bargain")).map((c) => c.id);
    expect(Object.keys(effects.EFFECTS).sort()).toEqual(wanted.sort());
  });

  it("keeps eternal effects within 1.2 seconds, bargain ones lighter, and the three flights within 1.5", () => {
    const flights = ["moonlit-eyes", "starlit-eyes", "sunlit-eyes"];
    for (const [id, { hit, ms }] of Object.entries(effects.EFFECTS)) {
      expect(ms, id).toBeLessThanOrEqual(flights.includes(id) ? 1500 : CARD_INDEX.get(id)!.rarity === "eternal" ? 1200 : 650);
      expect(hit, id).toBeLessThan(ms);
    }
  });

  it.each(["bottom", "top"] as const)("finds the ability of a card played by %s", (seat) => {
    const state = table(seat);
    const nexus = card("nexus-eyes", seat);
    state.players[seat].hand = [nexus];
    expect(casts(state, playCard(state, nexus.uid, 1, mulberry32(1)))).toMatchObject([{ id: "nexus-eyes", seat, self: [nexus.uid] }]);
  });

  it("shows two copies of a card as one effect, from both cards", () => {
    const state = table("bottom");
    const copies = [card("venom-eyes", "bottom"), card("venom-eyes", "bottom")];
    copies.forEach((c, lane) => (state.lanes[lane][2] = c));
    const venom = casts(state, endTurn(state, mulberry32(1))).filter((c) => c.id === "venom-eyes");
    expect(venom).toHaveLength(1);
    expect(venom[0].self).toEqual(copies.map((c) => c.uid));
  });

  it("puts Cosmic Eyes before the turn's pull and the others after it", () => {
    const state = table("bottom");
    state.lanes[0][2] = card("cosmic-eyes", "bottom");
    state.lanes[1][2] = card("ocean-eyes", "bottom");
    const found = casts(state, endTurn(state, mulberry32(1)));
    expect(found.map((c) => [c.id, c.early])).toEqual([["cosmic-eyes", true], ["ocean-eyes", false]]);
  });
});
