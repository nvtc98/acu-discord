import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CardView } from "../src/activity/types";
import { CARD_INDEX } from "../src/data/cards";

const sound = vi.hoisted(() => vi.fn());
vi.mock("../src/activity/sound", () => ({ sound }));

const card = (id: string) => ({ def: CARD_INDEX.get(id)! }) as CardView;
const small = card("bo-sieu-phan-ong-cap-1");
const large = card("bo-sieu-phan-ong-cap-3");

describe("the voices of the Bò Tuôi", () => {
  let cows: typeof import("../src/activity/cows");
  beforeEach(async () => {
    vi.resetModules();
    sound.mockClear();
    vi.spyOn(performance, "now").mockReturnValue(1000);
    cows = await import("../src/activity/cows");
  });

  it("lets every Bò Tuôi card moo at its own size, and no other card", () => {
    for (const id of ["bo-tuoi", "bo-sieu-phan-ong-cap-1", "bo-sieu-phan-ong-cap-2", "bo-sieu-phan-ong-cap-3"]) cows.moo(card(id), "moo");
    cows.moo(card("ocean-eyes"), "moo");
    const sizes = sound.mock.calls.map(([, , size]) => size);
    expect(sizes).toHaveLength(4);
    expect(new Set(sizes).size).toBe(4);
  });

  it("lets a herd answer one after another, and stops before it drags on", () => {
    for (let i = 0; i < 9; i++) cows.moo(small, "moo");
    const delays = sound.mock.calls.map(([, delay]) => delay as number);
    expect(delays).toEqual([0, 150, 300, 450]);
  });

  it("boasts when a cow grows, not when undo makes it small again", () => {
    cows.grown(large, small);
    expect(sound).not.toHaveBeenCalled();
    cows.grown(small, large);
    expect(sound).toHaveBeenCalledWith("moo-up", 0, 3);
  });
});
