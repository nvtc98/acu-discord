import { MessageFlags, type Interaction } from "discord.js";
import { describeInteraction, instrument } from "../log/instrument";
import { OPEN_ACTIVITY } from "./activity-invite";
import type { AppContext } from "./command";
import { commandMap } from "./commands";
import { notifyInteractionError } from "./interaction-errors";
import { seenInteraction } from "./interaction-dedup";

async function route(interaction: Interaction, ctx: AppContext): Promise<void> {
  const received = describeInteraction(interaction, ctx.log);
  if (received) ctx.log.message("interaction", received);
  // Drop a redelivered interaction (same interaction.id) before it dispatches: the gateway can
  // deliver one InteractionCreate more than once on a resume/reconnect, and handling it twice would
  // advance + re-send a story scene a second time. interaction.id is stable across redeliveries.
  if (
    (interaction.isMessageComponent() ||
      interaction.isModalSubmit() ||
      interaction.isChatInputCommand()) &&
    seenInteraction(interaction.id)
  )
    return;
  if (interaction.isRepliable() && !interaction.isAutocomplete())
    instrument(interaction, ctx.log);

  if (interaction.isChatInputCommand()) {
    await commandMap.get(interaction.commandName)?.execute(interaction, ctx);
  } else if (interaction.isAutocomplete()) {
    await commandMap
      .get(interaction.commandName)
      ?.autocomplete?.(interaction, ctx);
  } else if (interaction.isMessageComponent() && interaction.customId === OPEN_ACTIVITY) {
    await interaction.launchActivity();
  } else if (interaction.isMessageComponent()) {
    const [name] = interaction.customId.split(":");
    await commandMap.get(name)?.component?.(interaction, ctx);
  } else if (interaction.isModalSubmit()) {
    const [name] = interaction.customId.split(":");
    await commandMap.get(name)?.modal?.(interaction, ctx);
  }
}

/** Tells the user something broke, and logs why. */
export async function reportInteractionError(
  interaction: Interaction,
  ctx: AppContext,
  error: unknown,
): Promise<void> {
  console.error("Error while handling interaction:", error);
  ctx.log.message("error", {
    interactionId: interaction.id,
    userId: interaction.user.id,
    error: error instanceof Error ? error.message : String(error),
  });
  if (interaction.isRepliable()) {
    const message = {
      content: "⚠️ Something hath gone amiss. I bid thee try once more.",
      flags: MessageFlags.Ephemeral,
    } as const;
    // notifyInteractionError acknowledges at most once and swallows benign ack errors
    // (10062/40060), so a primary ack failure is never amplified into a second blind reply.
    await notifyInteractionError(interaction, message, ctx.log).catch(
      () => undefined,
    );
  }
}

/** Runs one interaction through its command. Never throws. */
export async function handleInteraction(
  interaction: Interaction,
  ctx: AppContext,
): Promise<void> {
  try {
    await route(interaction, ctx);
  } catch (error) {
    await reportInteractionError(interaction, ctx, error);
  }
}
