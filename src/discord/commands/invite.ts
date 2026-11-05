import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  DiscordAPIError,
  MessageFlags,
  RESTJSONErrorCodes,
} from "discord.js";
import { GATE } from "../../story/prologue";
import { sanitizeDisplay } from "../../story/names";
import { slash, type Command } from "../command";
import { clearLiveButtons, gateMessage, recordLive, resolveDm } from "./story";

const CLOSED_DM =
  "❌ I couldn't reach that player. A bot may only DM someone who shares a server with it and allows DMs " +
  "from server members. Either invite them to a server I'm in, or run `/invite` with no user inside your chat " +
  "with them and I will ask them to add me to their account.";

/** Discord's install link for adding the app to a user's own account (User Install: no server needed). */
const installUrl = (applicationId: string): string =>
  `https://discord.com/oauth2/authorize?client_id=${applicationId}&integration_type=1&scope=applications.commands`;

export const inviteCommand: Command = {
  // Anyone may invite someone to meet the stranger — this is NOT owner-gated.
  data: slash(
    "invite",
    "Invite another player to meet the stranger",
  ).addUserOption((o) =>
    o
      .setName("user")
      .setDescription(
        "Who to invite. Leave empty to speak up in this chat instead",
      ),
  ),

  async execute(interaction, ctx) {
    const inviter = interaction.user;
    const reply = (content: string) =>
      interaction.reply({
        content,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });

    const target = interaction.options.getUser("user");
    if (!target) {
      // No user given: speak up in the chat the command was typed in (typically the DM with the person to
      // invite). That person has not added the app, so we cannot DM them or offer buttons that call back
      // into the bot; a link button to the install page needs neither.
      const link = interaction.applicationId
        ? new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel(GATE.addAppButton)
            .setURL(installUrl(interaction.applicationId))
        : null;
      await interaction.reply({
        content: GATE.addAppLine(sanitizeDisplay(inviter.displayName)),
        components: link
          ? [new ActionRowBuilder<ButtonBuilder>().addComponents(link)]
          : [],
        allowedMentions: { parse: [] },
      });
      ctx.log.game("story_invite", {
        inviterId: inviter.id,
        targetId: null,
        ok: true,
        mode: "chat",
      });
      return;
    }
    if (target.bot) {
      await reply("You can't invite a bot.");
      return;
    }
    if (target.id === inviter.id) {
      await reply("You can start the story yourself with `/story`.");
      return;
    }

    const dm = await resolveDm(target, ctx.log);
    if (!dm) {
      ctx.log.game("story_invite", {
        inviterId: inviter.id,
        targetId: target.id,
        ok: false,
      });
      await reply(CLOSED_DM);
      return;
    }

    // Which gate the invitee sees only depends on whether they already have progress.
    // The gate buttons (story:gate:*) route to storyCommand.component, which re-derives
    // begin-vs-resume from the live player.story — so we don't duplicate the story flow here.
    const player = ctx.repo.get(target.id);
    const gate = player.story
      ? gateMessage(
          GATE.inviteResumeLine(sanitizeDisplay(inviter.displayName)),
          GATE.resumeYes,
          "story:gate:resume",
          GATE.resumeNo,
        )
      : gateMessage(
          GATE.readyLine,
          GATE.readyYes,
          "story:gate:begin",
          GATE.readyNo,
        );
    // Clear any still-live gate/scene in the invitee's DM before posting this invite gate, then record
    // the new one, so the invite participates in the single-live-interaction dedup just like /story.
    // Opening a DM channel can succeed even when sending into it is refused (no shared server, DMs closed),
    // so a refusal at this point must be reported the same way as an unreachable player.
    let sentGate;
    try {
      await clearLiveButtons(dm, target.id, player);
      sentGate = await dm.send(gate);
    } catch (error) {
      if (
        !(error instanceof DiscordAPIError) ||
        error.code !== RESTJSONErrorCodes.CannotSendMessagesToThisUser
      )
        throw error;
      ctx.log.game("story_invite", {
        inviterId: inviter.id,
        targetId: target.id,
        ok: false,
      });
      await reply(CLOSED_DM);
      return;
    }
    // Track the gate id in the in-memory dedup map only (pass no player): the invite doesn't persist
    // the player, so writing player.story.liveMessageId here would be a mutation that's never saved.
    // The in-memory map covers in-process dedup; the invitee's resume flow re-derives from player.story.
    recordLive(target.id, sentGate.id);

    ctx.log.game("story_invite", {
      inviterId: inviter.id,
      targetId: target.id,
      ok: true,
    });
    await reply(`📬 I've sent an invite to <@${target.id}>.`);
  },
};
