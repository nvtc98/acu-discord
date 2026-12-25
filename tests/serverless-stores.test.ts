import { beforeEach, describe, expect, it } from "vitest";
import { PgPlayerRepo } from "../src/serverless/pg-repo";
import { DbLogger } from "../src/serverless/db-logger";
import {
  acquireUserLock,
  loadSession,
  saveSession,
  deleteSession,
  loadLiveGate,
  saveLiveGate,
  dbContinueGate,
} from "../src/serverless/stores";
import type { Sql } from "../src/serverless/sql";
import type { Session } from "../src/discord/battle-session";
import { testSql } from "./serverless-helpers";

let sql: Sql;
beforeEach(async () => {
  sql = await testSql();
});

describe("PgPlayerRepo", () => {
  it("persists a saved player for the next request", async () => {
    const first = new PgPlayerRepo(sql);
    await first.load(["1"]);
    const player = first.get("1");
    player.coins = 42;
    await first.save(player);

    const second = new PgPlayerRepo(sql);
    await second.load(["1"]);
    expect(second.get("1").coins).toBe(42);
  });

  it("refuses to read a player that was not loaded, so real progress is never overwritten by a blank one", () => {
    expect(() => new PgPlayerRepo(sql).get("1")).toThrow(/not loaded/);
  });

  it("returns copies and lists everyone after loadAll", async () => {
    const repo = new PgPlayerRepo(sql);
    await repo.load(["1", "2"]);
    await repo.save(repo.get("1"));
    await repo.save(repo.get("2"));
    repo.get("1").coins = 999; // not saved

    const other = new PgPlayerRepo(sql);
    await other.loadAll();
    expect(other.all().map((p) => p.id).sort()).toEqual(["1", "2"]);
    expect(repo.get("1").coins).toBe(0);
  });
});

describe("DbLogger", () => {
  it("stores each event with its stream and day", async () => {
    const log = new DbLogger(sql, "Asia/Ho_Chi_Minh", false, () => new Date("2026-12-25T20:00:00Z"));
    log.game("daily_claimed", { userId: "1" });
    log.message("interaction", { content: log.text("secret") });
    await log.flush();

    const rows = await sql<{ stream: string; day: string; type: string; data: Record<string, unknown> }>(
      "SELECT stream, day, type, data FROM logs ORDER BY id",
    );
    expect(rows.map((r) => [r.stream, r.day, r.type])).toEqual([
      ["game", "2026-12-26", "daily_claimed"],
      ["messages", "2026-12-26", "interaction"],
    ]);
    expect(rows[1].data.content).toBe("[hidden, 6 chars]");
  });
});

describe("user lock", () => {
  it("lets only one request per user in until released", async () => {
    const release = await acquireUserLock(sql, "1", 60);
    expect(release).not.toBeNull();
    expect(await acquireUserLock(sql, "1", 60)).toBeNull();
    expect(await acquireUserLock(sql, "2", 60)).not.toBeNull();
    await release!();
    expect(await acquireUserLock(sql, "1", 60)).not.toBeNull();
  });

  it("frees a lock left behind by a request that died", async () => {
    await acquireUserLock(sql, "1", -1);
    expect(await acquireUserLock(sql, "1", 60)).not.toBeNull();
  });
});

describe("battle session store", () => {
  it("round-trips the data of a session without its live callbacks", async () => {
    const session = {
      id: "abc",
      userId: "1",
      origin: "story",
      state: { round: 3 },
      log: ["hi"],
      boardMessageId: "99",
      turnSnapshot: null,
      onStoryEnd: async () => {},
      onBeat: async () => {},
      dm: {},
      playerAvatarImage: {},
    } as unknown as Session;
    await saveSession(sql, session);

    const loaded = await loadSession(sql, "1");
    expect(loaded).toMatchObject({ id: "abc", state: { round: 3 }, boardMessageId: "99" });
    expect(loaded).not.toHaveProperty("onBeat");
    expect(loaded).not.toHaveProperty("dm");
    expect(loaded).not.toHaveProperty("playerAvatarImage");

    await deleteSession(sql, "1");
    expect(await loadSession(sql, "1")).toBeNull();
  });
});

describe("live gate store", () => {
  it("remembers the last interactive message per user", async () => {
    expect(await loadLiveGate(sql, "1")).toBeNull();
    await saveLiveGate(sql, "1", "10");
    await saveLiveGate(sql, "1", "11");
    expect(await loadLiveGate(sql, "1")).toBe("11");
  });
});

describe("database Continue gate", () => {
  it("wakes the waiting request when another request records the press", async () => {
    const end = Date.now() + 5_000;
    const gate = dbContinueGate(sql, { deadline: () => end, pollMs: 10 });
    const wait = await gate.register("1");
    let done = false;
    const waiting = wait.pressed().then(() => (done = true));
    await new Promise((r) => setTimeout(r, 50));
    expect(done).toBe(false);
    await dbContinueGate(sql, { deadline: () => 0 }).resolve("1");
    await waiting;
    expect(done).toBe(true);
  });

  it("gives up at the deadline so the battle carries on by itself", async () => {
    const end = Date.now() + 30;
    const gate = dbContinueGate(sql, { deadline: () => end, pollMs: 10 });
    const wait = await gate.register("1");
    await wait.pressed();
  });

  it("ignores a press that happened before the wait was registered", async () => {
    const end = Date.now() + 60;
    const gate = dbContinueGate(sql, { deadline: () => end, pollMs: 10 });
    await gate.resolve("1");
    const wait = await gate.register("1");
    const started = Date.now();
    await wait.pressed();
    expect(Date.now() - started).toBeGreaterThanOrEqual(10);
  });
});
