import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";

/** Pressing this opens the Activity (the web page inside Discord). Handled in dispatch.ts. */
export const OPEN_ACTIVITY = "activity:open";

/**
 * Offers a battle in the Activity first; `chatId` is the button that plays it as images in the chat.
 * `underway` is for a battle that has already begun.
 */
export function activityInvite(chatId: string, underway = false) {
  return {
    content: underway
      ? "**Your duel is still going.** Continue in the game, or here in the chat."
      : "**A duel awaits.** Open the game, or play it here in the chat.",
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(OPEN_ACTIVITY)
          .setLabel("Open the game")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(chatId)
          .setLabel("Play in chat")
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}
