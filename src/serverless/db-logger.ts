import { todayKey } from "../game/gacha";
import type { Logger } from "../log/logger";
import type { Sql } from "./sql";

type Data = Record<string, unknown>;

/** The two log streams as rows of one table. A failed write only warns: logging never breaks the bot. */
export class DbLogger implements Logger {
  private pending: Promise<void> = Promise.resolve();

  constructor(
    private readonly sql: Sql,
    private readonly timezone: string,
    readonly logContent = true,
    private readonly now: () => Date = () => new Date(),
  ) {}

  game(type: string, data: Data = {}): void {
    this.write("game", type, data);
  }

  message(type: string, data: Data = {}): void {
    this.write("messages", type, data);
  }

  text(content: string | null | undefined): string | undefined {
    if (content === null || content === undefined) return undefined;
    return this.logContent ? content : `[hidden, ${content.length} chars]`;
  }

  flush(): Promise<void> {
    return this.pending;
  }

  private write(stream: "game" | "messages", type: string, data: Data): void {
    const at = this.now();
    this.pending = this.pending
      .then(async () => {
        await this.sql(
          "INSERT INTO logs (ts, stream, day, type, data) VALUES ($1, $2, $3, $4, $5::jsonb)",
          [at.toISOString(), stream, todayKey(at, this.timezone), type, JSON.stringify(data)],
        );
      })
      .catch((error: Error) => console.warn(`Could not write ${stream} log: ${error.message}`));
  }
}
