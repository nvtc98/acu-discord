import { describe, expect, it } from "vitest";
import { DbLogger } from "../src/serverless/db-logger";
import { syncDmChannel, rememberDmChannel } from "../src/serverless/dm-sync";
import { testSql } from "./serverless-helpers";

const snowflake = (ms: number) => String((BigInt(ms) - 1420070400000n) << 22n);

describe("DM history catch-up", () => {
  it("logs each message once, oldest first, in both directions", async () => {
    const sql = await testSql();
    const log = new DbLogger(sql, "Asia/Ho_Chi_Minh");
    await rememberDmChannel(sql, "dm", "7", () => 1_800_000_000_000);
    const typed = snowflake(1_800_000_001_000);
    const answered = snowflake(1_800_000_002_000);
    const message = (id: string, author: string, content: string) => ({
      id, content, author: { id: author, username: `name${author}` }, attachments: [], timestamp: "2027-01-15T08:00:00.000Z",
    });
    const asked: string[] = [];
    const fetch = async (_channel: string, after: string) => {
      asked.push(after);
      return BigInt(after) < BigInt(answered) ? [message(answered, "bot", "hello"), message(typed, "7", "hi")] : [];
    };

    await syncDmChannel(sql, fetch, log, "dm");
    await syncDmChannel(sql, fetch, log, "dm");
    await log.flush();

    const rows = await sql<{ data: any }>("SELECT data FROM logs ORDER BY id");
    expect(rows.map((r) => [r.data.direction, r.data.content])).toEqual([["in", "hi"], ["out", "hello"]]);
    expect(asked).toEqual([snowflake(1_800_000_000_000), answered]);
  });
});
