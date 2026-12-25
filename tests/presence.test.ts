import { beforeEach, describe, expect, it } from "vitest";
import { stayOnline } from "../src/serverless/presence";
import type { Sql } from "../src/serverless/sql";
import { testSql } from "./serverless-helpers";

let sql: Sql;
let events: string[];
let clock: number;

beforeEach(async () => {
  sql = await testSql();
  events = [];
  clock = 1_000_000;
});

const connect = (name: string) => async () => {
  events.push(`${name} online`);
  return async () => void events.push(`${name} offline`);
};

/** A stay whose wait only ends when the test says so. */
function stay(name: string, forMs = 290_000) {
  let wake = () => {};
  let slept: number | null = null;
  const done = stayOnline({
    sql,
    connect: connect(name),
    until: clock + forMs,
    now: () => clock,
    sleep: (ms) => {
      slept = ms;
      return new Promise<void>((resolve) => (wake = resolve));
    },
  });
  return { done, wake: () => wake(), slept: () => slept };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("stayOnline", () => {
  it("goes online until the deadline, then offline", async () => {
    const first = stay("first");
    await settled();
    expect(events).toEqual(["first online"]);
    expect(first.slept()).toBe(290_000);
    first.wake();
    await first.done;
    expect(events).toEqual(["first online", "first offline"]);
  });

  it("does not open a second connection while the first has a while to go", async () => {
    const first = stay("first");
    await settled();
    clock += 60_000;
    await stay("second").done;
    expect(events).toEqual(["first online"]);
    first.wake();
    await first.done;
  });

  it("takes over when the first connection is about to end", async () => {
    const first = stay("first");
    await settled();
    clock += 200_000;
    const second = stay("second");
    await settled();
    expect(events).toEqual(["first online", "second online"]);
    first.wake();
    second.wake();
    await Promise.all([first.done, second.done]);
  });

  it("does not connect when there is hardly any time left", async () => {
    await stay("late", 10_000).done;
    expect(events).toEqual([]);
  });

  it("lets the next command try again when connecting fails", async () => {
    await stayOnline({
      sql,
      until: clock + 290_000,
      now: () => clock,
      connect: async () => {
        throw new Error("no gateway");
      },
    });
    const next = stay("next");
    await settled();
    expect(events).toEqual(["next online"]);
    next.wake();
    await next.done;
  });
});
