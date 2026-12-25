/** Copies data/players.json and logs/ into Postgres. Needs DATABASE_URL. */
import { migrate } from "../src/serverless/migrate";
import { neonSql } from "../src/serverless/sql";
import { requireEnv } from "../src/config";

const args = process.argv.slice(2).filter((a) => a !== "--overwrite");
const result = await migrate(neonSql(requireEnv("DATABASE_URL")), {
  dataFile: args[0] ?? "data/players.json",
  logDir: args[1] ?? "logs",
  overwrite: process.argv.includes("--overwrite"),
});
console.log(
  `Copied ${result.players} players and ${result.logs} log lines (${result.skippedLines} unreadable lines skipped).`,
);
