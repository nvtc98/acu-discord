import { neon } from "@neondatabase/serverless";

/** One parameterised query. The only thing the serverless code needs from a database. */
export type Sql = <T = Record<string, unknown>>(
  text: string,
  params?: unknown[],
) => Promise<T[]>;

/** Neon over HTTP: no connection to open or close, so it suits short-lived functions. */
export function neonSql(url: string): Sql {
  const query = neon(url);
  return async (text, params = []) => (await query.query(text, params)) as never;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS players (id text PRIMARY KEY, data jsonb NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS logs (
     id bigserial PRIMARY KEY,
     ts timestamptz NOT NULL,
     stream text NOT NULL,
     day text NOT NULL,
     type text NOT NULL,
     data jsonb NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS battle_sessions (user_id text PRIMARY KEY, data jsonb NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS live_gates (user_id text PRIMARY KEY, message_id text NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS user_locks (user_id text PRIMARY KEY, expires_at timestamptz NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS continue_presses (user_id text PRIMARY KEY, presses bigint NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS dm_channels (channel_id text PRIMARY KEY, user_id text NOT NULL, last_message_id text)`,
  `CREATE TABLE IF NOT EXISTS duels (
     id text PRIMARY KEY,
     instance text NOT NULL,
     host text NOT NULL,
     guest text,
     status text NOT NULL,
     winner text,
     version int NOT NULL DEFAULT 0,
     data jsonb NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now(),
     seen_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE UNIQUE INDEX IF NOT EXISTS duels_host ON duels (host) WHERE status <> 'over'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS duels_guest ON duels (guest) WHERE status <> 'over'`,
  `CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value text NOT NULL)`,
];

/** Creates whatever is missing. Safe to run on every cold start. */
export async function ensureSchema(sql: Sql): Promise<void> {
  for (const statement of SCHEMA) await sql(statement);
}
