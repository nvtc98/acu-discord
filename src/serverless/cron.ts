import type { RESTOptions } from "discord.js";
import { DbLogger } from "./db-logger";
import { syncDmChannel } from "./dm-sync";
import { channelHistory, createClient } from "./handler";
import { ensureSchema, type Sql } from "./sql";
import { acquireUserLock } from "./stores";

/** Catches up on DMs from people who have not pressed anything lately. Returns how many were read. */
export async function syncAllDms(options: {
  sql: Sql;
  token: string;
  timezone: string;
  logContent: boolean;
  rest?: Partial<RESTOptions>;
}): Promise<number> {
  const { sql } = options;
  await ensureSchema(sql);
  const fetchMessages = channelHistory(createClient(options.token, options.rest));
  const log = new DbLogger(sql, options.timezone, options.logContent);
  const channels = await sql<{ channel_id: string; user_id: string }>(
    "SELECT channel_id, user_id FROM dm_channels",
  );
  let synced = 0;
  for (const { channel_id, user_id } of channels) {
    const release = await acquireUserLock(sql, user_id, 60);
    if (!release) continue; // that player's own request reads it
    try {
      await syncDmChannel(sql, fetchMessages, log, channel_id);
      synced++;
    } catch (error) {
      console.warn(`Could not read DM ${channel_id}: ${(error as Error).message}`);
    } finally {
      await release();
    }
  }
  await log.flush();
  return synced;
}
