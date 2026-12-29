/**
 * Lets what happens in the Activity go on in the player's DM with the bot. This pulls in the whole bot
 * (discord.js, the scenes), so the Activity's API loads it only when there is something to say.
 */
import type { RESTOptions, User } from "discord.js";
import { CARDS, CARD_INDEX, COLLECTIBLE_CARDS, COLLECTIBLE_CARD_INDEX } from "../data/cards";
import type { AppContext } from "../discord/command";
import { deliverScene, getLiveGate, resolveDm, setLiveGate } from "../discord/commands/story";
import type { StoryChat } from "./activity-battle";
import { DbLogger } from "./db-logger";
import { createClient, introduce } from "./handler";
import type { Sql } from "./sql";
import { loadLiveGate, saveLiveGate } from "./stores";

export function createStoryChat(options: {
  sql: Sql;
  token: string;
  applicationId: string;
  timezone: string;
  rest?: Partial<RESTOptions>;
}): StoryChat {
  const { sql, timezone } = options;
  const client = createClient(options.token, options.rest);
  introduce(client, options.applicationId);
  /** Null when the player no longer takes messages from the bot. */
  const dmWith = (userId: string, log: DbLogger) =>
    resolveDm({ createDM: () => client.users.createDM(userId) } as unknown as User, log);

  return {
    async lesson(userId, lines) {
      const dm = await dmWith(userId, new DbLogger(sql, timezone));
      // Without the chat's typing pauses: the player reads these in the game, and this is the record.
      for (const content of lines) await dm?.send({ content, allowedMentions: { parse: [] } });
    },

    async scene(user, player) {
      const log = new DbLogger(sql, timezone);
      try {
        const dm = await dmWith(user.id, log);
        if (!dm) return;
        const ctx: AppContext = {
          // The player may be busy in the Activity meanwhile, so this older copy is never stored.
          repo: { get: () => player, save: async () => {}, all: () => [player], flush: async () => {} },
          cards: CARDS,
          cardIndex: CARD_INDEX,
          collectibleCards: COLLECTIBLE_CARDS,
          collectibleCardIndex: COLLECTIBLE_CARD_INDEX,
          rng: Math.random,
          timezone,
          images: null,
          activity: true,
          log,
        };
        setLiveGate(user.id, await loadLiveGate(sql, user.id));
        await deliverScene(ctx, user, player, dm);
        const live = getLiveGate(user.id);
        if (live) await saveLiveGate(sql, user.id, live);
      } finally {
        await log.flush();
      }
    },
  };
}
