import { normalizePlayer } from "../db/json-repo";
import type { PlayerRepo } from "../db/repository";
import type { Player } from "../game/player";
import type { Sql } from "./sql";

/**
 * Players in Postgres, for one request. `PlayerRepo.get` is synchronous, so the players a request
 * touches are loaded up front; reading any other one is an error rather than a blank player, which a
 * later `save` would write over real progress.
 */
export class PgPlayerRepo implements PlayerRepo {
  private readonly cache = new Map<string, unknown>();
  private pending: Promise<unknown> = Promise.resolve();

  constructor(private readonly sql: Sql) {}

  async load(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const rows = await this.sql<{ id: string; data: unknown }>(
      "SELECT id, data FROM players WHERE id = ANY($1::text[])",
      [ids],
    );
    for (const id of ids) this.cache.set(id, undefined);
    for (const row of rows) this.cache.set(row.id, row.data);
  }

  /** Every player, for the owner's admin view. */
  async loadAll(): Promise<void> {
    const rows = await this.sql<{ id: string; data: unknown }>("SELECT id, data FROM players");
    for (const row of rows) this.cache.set(row.id, row.data);
  }

  get(id: string): Player {
    if (!this.cache.has(id)) throw new Error(`Player ${id} was not loaded for this request`);
    return normalizePlayer(id, this.cache.get(id));
  }

  save(player: Player): Promise<void> {
    const copy = structuredClone(player);
    this.cache.set(copy.id, copy);
    const next = this.pending.then(async () => {
      await this.sql(
        `INSERT INTO players (id, data) VALUES ($1, $2::jsonb)
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
        [copy.id, JSON.stringify(copy)],
      );
    });
    this.pending = next.catch(() => undefined);
    return next;
  }

  all(): Player[] {
    return [...this.cache.keys()]
      .filter((id) => this.cache.get(id) !== undefined)
      .map((id) => this.get(id));
  }

  async flush(): Promise<void> {
    await this.pending;
  }
}
