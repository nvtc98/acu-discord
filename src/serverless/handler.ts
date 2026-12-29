import {
  Client,
  ClientApplication,
  ClientUser,
  Events,
  InteractionContextType,
  MessageFlags,
  Partials,
  Routes,
  type Interaction,
  type RESTOptions,
} from "discord.js";
import {
  CARDS,
  CARD_INDEX,
  COLLECTIBLE_CARDS,
  COLLECTIBLE_CARD_INDEX,
} from "../data/cards";
import { sessions } from "../discord/battle-session";
import { OPEN_ACTIVITY } from "../discord/activity-invite";
import type { AppContext } from "../discord/command";
import { getLiveGate, setLiveGate } from "../discord/commands/story";
import { handleInteraction, reportInteractionError } from "../discord/dispatch";
import { hydrateStorySession } from "../discord/story-battle";
import { autoAck } from "./auto-ack";
import { DbLogger } from "./db-logger";
import { rememberDmChannel, syncDmChannel, type DmMessage, type FetchMessages } from "./dm-sync";
import { PgPlayerRepo } from "./pg-repo";
import { stayOnline, type ConnectPresence } from "./presence";
import { ensureSchema, type Sql } from "./sql";
import {
  acquireUserLock,
  dbContinueGate,
  deleteSession,
  loadLiveGate,
  loadSession,
  saveLiveGate,
  saveSession,
} from "./stores";
import { discordPublicKey, verifyRequest } from "./verify";

export interface HandlerOptions {
  sql: Sql;
  token: string;
  publicKey: string;
  timezone: string;
  logContent: boolean;
  /** Loads the image renderer. Called once the acknowledgement timer runs, since loading takes a while. */
  images(): Promise<AppContext["images"]>;
  /** Whether battles are played in the Activity. */
  activity?: boolean;
  /** Keeps the function alive for work that outlasts the HTTP response. */
  waitUntil(work: Promise<unknown>): void;
  /** The function's time limit. */
  maxDurationMs?: number;
  /** How long to wait for the same user's previous request before giving up. */
  lockWaitMs?: number;
  rest?: Partial<RESTOptions>;
  /** Given, the bot shows as online for a while after each command or press. */
  connectPresence?: ConnectPresence;
  sleep?: (ms: number) => Promise<unknown>;
}

/**
 * Answer on the command's behalf if it has not by then. Counted from when Discord sent the interaction,
 * as its 3 s limit is: a cold start can use up most of that before this code even runs.
 */
const ACK_AFTER_MS = 1500;
/** Time kept back from the tutorial wait to finish the turn and save. */
const WRAP_UP_MS = 45_000;
/** How long the bot stays online after being used. */
const ONLINE_MS = 300_000;
/** Time kept back to close that connection before the function is stopped. */
const CLOSE_MS = 10_000;
const CONTINUE_PRESS = "story:tut:continue";
const BUSY = "⏳ I am still answering thy last deed. A moment (or press **Continue** if I await it).";

export function createClient(token: string, rest?: Partial<RESTOptions>): Client<true> {
  const client = new Client({ intents: [], partials: [Partials.Channel], rest });
  client.token = token;
  client.rest.setToken(token);
  return client as Client<true>;
}

export const channelHistory =
  (client: Client): FetchMessages =>
  async (channelId, after) =>
    (await client.rest.get(Routes.channelMessages(channelId), {
      query: new URLSearchParams({ after, limit: "100" }),
    })) as DmMessage[];

/**
 * Normally filled in by the gateway's ready event; DM lookup, owner checks and entitlements read them.
 * A bot's user id is its application id.
 */
export function introduce(client: Client<true>, applicationId: string): void {
  client.user ??= new (ClientUser as any)(client, { id: applicationId, bot: true });
  client.application ??= new (ClientApplication as any)(client, { id: applicationId });
}

/** Turns a raw payload into the same interaction object the gateway would have produced. */
function toInteraction(client: Client<true>, data: any): Interaction | null {
  introduce(client, data.application_id);
  let interaction: Interaction | null = null;
  const capture = (created: Interaction) => (interaction = created);
  client.on(Events.InteractionCreate, capture);
  (client as any).actions.InteractionCreate.handle(data); // synchronous
  client.off(Events.InteractionCreate, capture);
  return interaction;
}

const isPublicReply = (data: any): boolean =>
  ["card", "say", "daily"].includes(data.data?.name) ||
  (data.data?.name === "invite" && !data.data.options?.length);

export function createInteractionHandler(options: HandlerOptions) {
  const { sql } = options;
  const publicKey = discordPublicKey(options.publicKey);
  const client = createClient(options.token, options.rest);
  const maxDurationMs = options.maxDurationMs ?? 300_000;
  let schema: Promise<void> | null = null;

  async function lock(userId: string) {
    const until = Date.now() + (options.lockWaitMs ?? 8000);
    for (;;) {
      const release = await acquireUserLock(sql, userId, maxDurationMs / 1000);
      if (release || Date.now() >= until) return release;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  /** Loads everything the commands expect to find in memory, runs the command, then stores it again. */
  async function withState(
    interaction: Interaction,
    data: any,
    ctx: AppContext,
    repo: PgPlayerRepo,
  ): Promise<void> {
    const userId = interaction.user.id;
    // Anyone the payload names (options, customIds) may be read by the command.
    const named: string[] = JSON.stringify(data.data).match(/\d{17,20}/g) ?? [];
    await repo.load([...new Set([userId, ...named])]);
    if (String(data.data.name ?? data.data.custom_id).startsWith("admin")) await repo.loadAll();

    const gateUsers = [userId, ...Object.keys(data.data.resolved?.users ?? {})];
    const gates = new Map<string, string | null>();
    for (const id of gateUsers) {
      gates.set(id, await loadLiveGate(sql, id));
      setLiveGate(id, gates.get(id)!);
    }

    const stored = await loadSession(sql, userId);
    sessions.delete(userId);
    if (stored) {
      sessions.set(userId, stored);
      if (
        stored.origin === "story" &&
        interaction.isMessageComponent() &&
        interaction.customId.startsWith("battle:")
      )
        hydrateStorySession(ctx, stored, interaction);
    }

    try {
      await handleInteraction(interaction, ctx);
    } finally {
      const session = sessions.get(userId);
      if (session) await saveSession(sql, session);
      else if (stored) await deleteSession(sql, userId);
      for (const id of gateUsers) {
        const now = getLiveGate(id);
        if (now && now !== gates.get(id)) await saveLiveGate(sql, id, now);
      }
      await repo.flush();
    }
  }

  const ready = () =>
    (schema ??= ensureSchema(sql).catch((error) => {
      schema = null;
      throw error;
    }));

  async function showOnline(connect: ConnectPresence, started: number): Promise<void> {
    await ready();
    const until = started + Math.min(ONLINE_MS, maxDurationMs) - CLOSE_MS;
    await stayOnline({ sql, connect, until, sleep: options.sleep });
  }

  async function run(interaction: Interaction, data: any, started: number): Promise<void> {
    const log = new DbLogger(sql, options.timezone, options.logContent);
    const repo = new PgPlayerRepo(sql);
    const ctx: AppContext = {
      repo,
      cards: CARDS,
      cardIndex: CARD_INDEX,
      collectibleCards: COLLECTIBLE_CARDS,
      collectibleCardIndex: COLLECTIBLE_CARD_INDEX,
      rng: Math.random,
      timezone: options.timezone,
      images: null,
      activity: options.activity,
      log,
      continueGate: dbContinueGate(sql, {
        deadline: () => started + maxDurationMs - WRAP_UP_MS,
      }),
    };
    try {
      if (interaction.isAutocomplete()) return await handleInteraction(interaction, ctx);
      if (data.data.custom_id === OPEN_ACTIVITY) {
        // Needs no player data and cannot follow a deferral, so it goes before anything slow.
        await handleInteraction(interaction, ctx);
        return await ready(); // for the log
      }
      await ready();
      ctx.images = await options.images();
      // The press that ends a tutorial wait must get through while the waiting request holds the lock.
      if (data.data.custom_id === CONTINUE_PRESS) return await handleInteraction(interaction, ctx);

      const release = await lock(interaction.user.id);
      if (!release) {
        if (interaction.isRepliable())
          await interaction.reply({ content: BUSY, flags: MessageFlags.Ephemeral });
        return;
      }
      try {
        await withState(interaction, data, ctx, repo);
        if (data.context === InteractionContextType.BotDM && data.channel_id) {
          await rememberDmChannel(sql, data.channel_id, interaction.user.id);
          await syncDmChannel(sql, channelHistory(client), log, data.channel_id).catch((error) =>
            console.warn("Could not read DM history:", error.message),
          );
        }
      } finally {
        await release();
      }
    } catch (error) {
      await reportInteractionError(interaction, ctx, error);
    } finally {
      await log.flush();
    }
  }

  return async function handle(request: Request): Promise<Response> {
    const started = Date.now();
    const body = await request.text();
    if (
      !verifyRequest(
        publicKey,
        body,
        request.headers.get("x-signature-ed25519"),
        request.headers.get("x-signature-timestamp"),
      )
    )
      return new Response("invalid request signature", { status: 401 });

    const data = JSON.parse(body);
    if (data.type === 1) return Response.json({ type: 1 });

    const interaction = toInteraction(client, data);
    if (!interaction) return new Response("unsupported interaction", { status: 400 });

    // Neither a form nor the Activity can be opened after a deferral, and an autocomplete cannot be deferred at all.
    const customId = data.data.custom_id ?? "";
    const opens = customId === OPEN_ACTIVITY || /^story:[^:]+:input$/.test(customId);
    const age = started - interaction.createdTimestamp;
    if (age > ACK_AFTER_MS) console.warn(`Slow start: reached the bot ${age} ms after Discord sent it`);
    // Clamped, because the two clocks may disagree.
    const ackAfterMs = Math.min(ACK_AFTER_MS, Math.max(0, ACK_AFTER_MS - age));
    const ack = autoAck(interaction, {
      afterMs: opens || interaction.isAutocomplete() ? undefined : ackAfterMs,
      ephemeral: !isPublicReply(data),
    });
    const work = run(interaction, data, started)
      .catch((error) => console.error("Interaction failed:", error))
      .finally(ack.cancel);
    options.waitUntil(work);
    // Not for autocomplete: it fires on every keystroke and its command follows anyway.
    if (options.connectPresence && !interaction.isAutocomplete())
      options.waitUntil(
        showOnline(options.connectPresence, started).catch((error) =>
          console.warn("Online status failed:", error.message),
        ),
      );
    // Discord expects the 202 once it has the answer; the rest carries on in the background.
    await Promise.race([ack.acked, work]);
    return new Response(null, { status: 202 });
  };
}
