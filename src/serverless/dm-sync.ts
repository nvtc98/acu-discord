import type { Logger } from "../log/logger";
import type { Sql } from "./sql";

/** Just the parts of a Discord message that the log keeps. */
export interface DmMessage {
  id: string;
  content: string;
  author: { id: string; username: string };
  attachments: { filename?: string }[];
  timestamp: string;
}

/** Up to 100 messages of a channel after a message id, in any order. */
export type FetchMessages = (channelId: string, after: string) => Promise<DmMessage[]>;

const DISCORD_EPOCH = 1420070400000n;
const PAGE = 100;
const MAX_PAGES = 5;

const snowflakeAt = (ms: number) => String((BigInt(ms) - DISCORD_EPOCH) << 22n);

/**
 * Starts following a DM. History before the first deployment is left alone: it is already in the
 * logs of the long-running bot.
 */
export async function rememberDmChannel(
  sql: Sql,
  channelId: string,
  userId: string,
  now: () => number = Date.now,
): Promise<void> {
  await sql(
    "INSERT INTO settings (key, value) VALUES ('dm_sync_since', $1) ON CONFLICT (key) DO NOTHING",
    [snowflakeAt(now())],
  );
  await sql(
    `INSERT INTO dm_channels (channel_id, user_id, last_message_id)
     SELECT $1, $2, value FROM settings WHERE key = 'dm_sync_since'
     ON CONFLICT (channel_id) DO NOTHING`,
    [channelId, userId],
  );
}

/**
 * Logs the DM messages that arrived since the last look. An HTTP-only bot is never told about them,
 * so it reads them back from the channel history.
 */
export async function syncDmChannel(
  sql: Sql,
  fetchMessages: FetchMessages,
  log: Logger,
  channelId: string,
): Promise<void> {
  const [row] = await sql<{ user_id: string; last_message_id: string }>(
    "SELECT user_id, last_message_id FROM dm_channels WHERE channel_id = $1",
    [channelId],
  );
  if (!row) return;

  let after = row.last_message_id;
  for (let page = 0; page < MAX_PAGES; page++) {
    const messages = await fetchMessages(channelId, after);
    messages.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
    for (const message of messages) {
      const incoming = message.author.id === row.user_id;
      log.message("dm_message", {
        direction: incoming ? "in" : "out",
        messageId: message.id,
        channelId,
        userId: row.user_id,
        username: incoming ? message.author.username : undefined,
        content: log.text(message.content),
        attachments: message.attachments.map((a) => a.filename),
        sentAt: message.timestamp,
      });
      after = message.id;
    }
    if (messages.length < PAGE) break;
  }
  if (after !== row.last_message_id) {
    await log.flush();
    await sql("UPDATE dm_channels SET last_message_id = $2 WHERE channel_id = $1", [channelId, after]);
  }
}
