import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createPlayer } from "../src/game/player";
import { migrate } from "../src/serverless/migrate";
import { PgPlayerRepo } from "../src/serverless/pg-repo";
import { testSql } from "./serverless-helpers";

describe("moving the NAS data into the database", () => {
  it("copies players and logs once, and never rolls a player back on a second run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "migrate-"));
    const dataFile = join(dir, "players.json");
    const logDir = join(dir, "logs");
    await mkdir(logDir);
    await writeFile(dataFile, JSON.stringify({ players: { "1": { ...createPlayer("1"), coins: 5 } } }));
    await writeFile(
      join(logDir, "messages-2026-12-01.jsonl"),
      `{"ts":"2026-12-01T01:00:00.000Z","type":"dm_message","content":"hi"}\n\nnot json\n`,
    );

    const sql = await testSql();
    const first = await migrate(sql, { dataFile, logDir });
    expect(first).toEqual({ players: 1, logs: 1, skippedLines: 1 });

    const repo = new PgPlayerRepo(sql);
    await repo.load(["1"]);
    const player = repo.get("1");
    player.coins = 50;
    await repo.save(player);

    expect(await migrate(sql, { dataFile, logDir })).toEqual({ players: 0, logs: 0, skippedLines: 0 });
    await repo.load(["1"]);
    expect(repo.get("1").coins).toBe(50);
    const rows = await sql("SELECT stream, day, type, data FROM logs");
    expect(rows).toEqual([{ stream: "messages", day: "2026-12-01", type: "dm_message", data: { content: "hi" } }]);
  });
});
