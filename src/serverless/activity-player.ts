/** What players do in the Activity between battles: the daily pack, the shop, their deck and their cards' colours. */
import type { ActivityPlayer, Granted, ManageRequest } from "../activity/types";
import { CARD_INDEX, COLLECTIBLE_CARDS, COLLECTIBLE_CARD_INDEX } from "../data/cards";
import { DEFAULT_VARIANT } from "../data/variants";
import { DECK_SIZE } from "../engine/types";
import { claimDaily } from "../game/gacha";
import { receivable, switchVariant, type GrantResult, type Player } from "../game/player";
import { buyCard, buyVariant, SHOP_CARD_PRICE, SHOP_VARIANT_PRICE } from "../game/shop";
import type { Logger } from "../log/logger";
import { advanceParkedDaily } from "../story/engine";
import type { Rng } from "../util/rng";
import type { ActivityUser } from "./activity-token";
import { Refusal } from "./refusal";

const ACTIONS: readonly string[] = ["daily", "buy-card", "buy-variant", "use-variant", "set-deck"] satisfies ManageRequest["action"][];
export const isManageRequest = (request: { action: string }): request is ManageRequest =>
  ACTIONS.includes(request.action);

export function dailyState(player: Player, today: string): ActivityPlayer["daily"] {
  if (!player.story?.starterClaimed) return "locked";
  if (player.lastDaily === today) return "claimed";
  return receivable(player, COLLECTIBLE_CARDS).length ? "ready" : "complete";
}

const granted = ({ card, kind, variant, refund }: GrantResult): Granted => ({
  def: card,
  kind,
  variant: variant ?? DEFAULT_VARIANT,
  refund: refund ?? 0,
});

/** Changes the player, and returns what they received. Refuses before changing anything. */
export function manage(
  player: Player,
  user: ActivityUser,
  request: ManageRequest,
  { rng, today, log }: { rng: Rng; today: string; log: Logger },
): { granted: Granted[]; storyMoved: boolean } {
  const who = { userId: user.id, username: user.name, place: "activity" };
  const collectible = (id: unknown) => {
    const card = COLLECTIBLE_CARD_INDEX.get(String(id));
    if (!card) throw new Refusal(400, "No card by that name.");
    return card;
  };

  switch (request.action) {
    case "daily": {
      if (!player.story?.starterClaimed)
        throw new Refusal(409, "Your story hasn't started yet. Use /story with the bot first.");
      const result = claimDaily(player, COLLECTIBLE_CARDS, today, rng);
      if (!result.ok)
        throw new Refusal(
          409,
          result.reason === "already-claimed"
            ? "You've already claimed your pack today. Come back tomorrow."
            : "Your collection is complete, so there's nothing left to receive.",
        );
      log.game("daily_claimed", {
        ...who,
        grants: result.grants.map((g) => ({ card: g.card.id, result: g.kind, variant: g.variant, refund: g.refund })),
        coinsAwarded: result.coins,
        coinsTotal: player.coins,
      });
      // The scene that follows is told in the chat, as after a duel.
      const storyMoved = advanceParkedDaily(player, {
        rng,
        cards: COLLECTIBLE_CARDS,
        cardIndex: COLLECTIBLE_CARD_INDEX,
      });
      return { granted: result.grants.map(granted), storyMoved };
    }
    case "buy-card": {
      const result = buyCard(player, COLLECTIBLE_CARDS, rng);
      if (!result.ok)
        throw new Refusal(
          409,
          result.reason === "insufficient-coins"
            ? `You need ${SHOP_CARD_PRICE} gold to buy a card. You have ${player.coins}.`
            : "Your collection is complete, so there's nothing left to buy.",
        );
      log.game("shop_card", {
        ...who,
        card: result.grant.card.id,
        result: result.grant.kind,
        variant: result.grant.variant,
        refund: result.grant.refund,
        coinsSpent: result.coinsSpent,
        coinsTotal: player.coins,
      });
      return { granted: [granted(result.grant)], storyMoved: false };
    }
    case "buy-variant": {
      const card = collectible(request.card);
      const result = buyVariant(player, card, request.variant);
      if (!result.ok)
        throw new Refusal(
          409,
          {
            "insufficient-coins": `You need ${SHOP_VARIANT_PRICE} gold to buy a variant. You have ${player.coins}.`,
            "not-owned": `You don't own ${card.name} yet.`,
            "already-owned": `You already own that variant of ${card.name}.`,
            "not-purchasable": "That variant can't be bought.",
          }[result.reason],
        );
      log.game("shop_variant", {
        ...who,
        card: card.id,
        variant: result.variant,
        coinsSpent: result.coinsSpent,
        coinsTotal: player.coins,
      });
      return { granted: [], storyMoved: false };
    }
    case "use-variant": {
      const card = collectible(request.card);
      if (!switchVariant(player, card.id, request.variant))
        throw new Refusal(409, `You don't own that variant of ${card.name}.`);
      log.game("variant_used", { ...who, card: card.id, variant: request.variant });
      return { granted: [], storyMoved: false };
    }
    case "set-deck": {
      const chosen = [...new Set(Array.isArray(request.cards) ? request.cards : [])].filter(
        (id) => typeof id === "string" && Object.hasOwn(player.cards, id) && CARD_INDEX.has(id),
      );
      if (chosen.length !== DECK_SIZE) throw new Refusal(400, `A deck needs ${DECK_SIZE} different cards you own.`);
      player.deck = chosen;
      log.game("deck_set", { ...who, deck: chosen });
      return { granted: [], storyMoved: false };
    }
  }
}
