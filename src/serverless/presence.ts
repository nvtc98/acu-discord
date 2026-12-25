/**
 * Shows the bot as online for a few minutes after it is used. Being online only needs an open gateway
 * connection; commands still arrive over HTTP.
 */
import { Client } from "discord.js";
import type { Sql } from "./sql";

/** Opens the connection and returns what closes it. */
export type ConnectPresence = () => Promise<() => Promise<void>>;

/**
 * A new connection is opened only when the current one ends sooner than this. It keeps the bot online
 * through steady use while staying far below Discord's limit of 1000 logins a day.
 */
const RENEW_BEFORE_MS = 150_000;
/** Not worth a login for less. */
const MIN_STAY_MS = 30_000;
const KEY = "presence_until";

export function gatewayPresence(token: string): ConnectPresence {
  return async () => {
    const client = new Client({ intents: [], presence: { status: "online" } });
    try {
      await client.login(token);
    } catch (error) {
      await client.destroy();
      throw error;
    }
    return () => client.destroy();
  };
}

export async function stayOnline(options: {
  sql: Sql;
  connect: ConnectPresence;
  /** When this function instance has to let go. */
  until: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
}): Promise<void> {
  const { sql, connect, until } = options;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  if (until - now() < MIN_STAY_MS) return;

  // One statement, so two commands arriving together cannot both claim it.
  const claimed = await sql(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value WHERE settings.value::bigint < $3::bigint
     RETURNING key`,
    [KEY, String(until), String(now() + RENEW_BEFORE_MS)],
  );
  if (!claimed.length) return;

  let disconnect: () => Promise<void>;
  try {
    disconnect = await connect();
  } catch (error) {
    console.warn("Could not show the bot online:", (error as Error).message);
    await sql("DELETE FROM settings WHERE key = $1 AND value = $2", [KEY, String(until)]);
    return;
  }
  try {
    await sleep(Math.max(0, until - now()));
  } finally {
    await disconnect();
  }
}
