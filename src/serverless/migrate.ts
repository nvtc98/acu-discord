import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { ensureSchema, type Sql } from "./sql";

export interface MigrateSources {
  dataFile: string;
  logDir: string;
  /** Replace players the database already has. Off by default: they may be newer than the file. */
  overwrite?: boolean;
}

export interface MigrateResult {
  players: number;
  logs: number;
  skippedLines: number;
}

const LOG_FILE = /^(game|messages)-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const BATCH = 500;

async function optional<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Copies the long-running bot's files into the database. Safe to run again. */
export async function migrate(sql: Sql, sources: MigrateSources): Promise<MigrateResult> {
  await ensureSchema(sql);
  const result: MigrateResult = { players: 0, logs: 0, skippedLines: 0 };

  const saved = await optional(readFile(sources.dataFile, "utf8"));
  const conflict = sources.overwrite ? "DO UPDATE SET data = EXCLUDED.data" : "DO NOTHING";
  for (const [id, player] of Object.entries(saved ? JSON.parse(saved).players : {})) {
    const written = await sql(
      `INSERT INTO players (id, data) VALUES ($1, $2::jsonb) ON CONFLICT (id) ${conflict} RETURNING id`,
      [id, JSON.stringify(player)],
    );
    result.players += written.length;
  }

  for (const file of (await optional(readdir(sources.logDir))) ?? []) {
    const match = LOG_FILE.exec(file);
    if (!match) continue;
    const marker = `imported:${file}`;
    const done = await sql("SELECT 1 FROM settings WHERE key = $1", [marker]);
    if (done.length > 0) continue;

    const rows: object[] = [];
    for (const line of (await readFile(join(sources.logDir, file), "utf8")).split("\n")) {
      if (!line.trim()) continue;
      try {
        const { ts, type, ...data } = JSON.parse(line);
        rows.push({ ts, type, data });
      } catch {
        result.skippedLines++;
      }
    }
    for (let i = 0; i < rows.length; i += BATCH) {
      await sql(
        `INSERT INTO logs (ts, stream, day, type, data)
         SELECT r.ts, $2, $3, r.type, r.data
         FROM jsonb_to_recordset($1::jsonb) AS r(ts timestamptz, type text, data jsonb)`,
        [JSON.stringify(rows.slice(i, i + BATCH)), match[1], match[2]],
      );
    }
    await sql("INSERT INTO settings (key, value) VALUES ($1, 'yes')", [marker]);
    result.logs += rows.length;
  }
  return result;
}
