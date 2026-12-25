import type { Session } from "../discord/battle-session";
import type { ContinueGate } from "../discord/command";
import type { Sql } from "./sql";

/** Returns a release function, or null when another request of this user is still running. */
export async function acquireUserLock(
  sql: Sql,
  userId: string,
  ttlSeconds: number,
): Promise<(() => Promise<void>) | null> {
  const rows = await sql(
    `INSERT INTO user_locks (user_id, expires_at) VALUES ($1, now() + make_interval(secs => $2))
     ON CONFLICT (user_id) DO UPDATE SET expires_at = EXCLUDED.expires_at
     WHERE user_locks.expires_at < now()
     RETURNING user_id`,
    [userId, ttlSeconds],
  );
  if (rows.length === 0) return null;
  return async () => {
    await sql("DELETE FROM user_locks WHERE user_id = $1", [userId]);
  };
}

/** Saves a battle without its live parts (callbacks, DM handle, decoded avatar); those are rebuilt per request. */
export async function saveSession(sql: Sql, session: Session): Promise<void> {
  const { onStoryEnd, onBeat, dm, playerAvatarImage, ...data } = session;
  await sql(
    `INSERT INTO battle_sessions (user_id, data) VALUES ($1, $2::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data`,
    [session.userId, JSON.stringify(data)],
  );
}

export async function loadSession(sql: Sql, userId: string): Promise<Session | null> {
  const [row] = await sql<{ data: Session }>(
    "SELECT data FROM battle_sessions WHERE user_id = $1",
    [userId],
  );
  return row?.data ?? null;
}

export async function deleteSession(sql: Sql, userId: string): Promise<void> {
  await sql("DELETE FROM battle_sessions WHERE user_id = $1", [userId]);
}

export async function loadLiveGate(sql: Sql, userId: string): Promise<string | null> {
  const [row] = await sql<{ message_id: string }>(
    "SELECT message_id FROM live_gates WHERE user_id = $1",
    [userId],
  );
  return row?.message_id ?? null;
}

export async function saveLiveGate(sql: Sql, userId: string, messageId: string): Promise<void> {
  await sql(
    `INSERT INTO live_gates (user_id, message_id) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET message_id = EXCLUDED.message_id`,
    [userId, messageId],
  );
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The tutorial's "Continue" wait when the press arrives in a different request: the press bumps a
 * counter, the waiting request polls it. At the deadline the wait ends by itself, because a function
 * cannot outlive its maximum duration.
 */
export function dbContinueGate(
  sql: Sql,
  options: { deadline: () => number; pollMs?: number },
): ContinueGate {
  const count = async (userId: string): Promise<number> => {
    const [row] = await sql<{ presses: string }>(
      "SELECT presses FROM continue_presses WHERE user_id = $1",
      [userId],
    );
    return Number(row?.presses ?? 0);
  };
  return {
    async register(userId) {
      const before = await count(userId);
      return {
        async pressed() {
          while (Date.now() < options.deadline()) {
            await sleep(options.pollMs ?? 1000);
            if ((await count(userId)) > before) return;
          }
        },
      };
    },
    async resolve(userId) {
      await sql(
        `INSERT INTO continue_presses (user_id, presses) VALUES ($1, 1)
         ON CONFLICT (user_id) DO UPDATE SET presses = continue_presses.presses + 1`,
        [userId],
      );
    },
  };
}
