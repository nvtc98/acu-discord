import { PGlite } from "@electric-sql/pglite";
import { ensureSchema, type Sql } from "../src/serverless/sql";

/** A real Postgres (in-process), behind the same seam the Neon driver uses. */
export async function testSql(): Promise<Sql> {
  const db = new PGlite();
  const sql: Sql = async (text, params = []) =>
    (await db.query(text, params)).rows as never;
  await ensureSchema(sql);
  return sql;
}
