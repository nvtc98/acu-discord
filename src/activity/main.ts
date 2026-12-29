/** The page inside Discord: asks Discord who is playing, then lets them battle. */
import { DiscordSDK, RPCCloseCodes } from "@discord/embedded-app-sdk";
import { DAILY_COINS } from "../game/gacha";
import * as api from "./api";
import { Battle } from "./battle";
import { DuelLink, lobbyView } from "./duel";
import { keepFocus } from "./dom";
import { openCard, openCards, openDeck, openReceived, openShop, type Game } from "./panels";
import { listenForSound } from "./sound";
import type { BattleReply, Home } from "./types";
import { homeView, messageView } from "./view";

/** True only in `npm run dev:activity`, where there is no Discord to ask. */
declare const __DEV__: boolean;

const app = document.getElementById("app")!;

/** Which running Activity this is. People who share it can duel. */
let instance = new URLSearchParams(location.search).get("instance") ?? "dev";

/** Closes the Activity. Without Discord there is nothing to close. */
let quit = () => console.log("In Discord, the game would close here.");

async function signIn(): Promise<Home> {
  if (__DEV__) return api.signIn(new URLSearchParams(location.search).get("as") ?? "owner");
  const clientId = await api.clientId();
  const discord = new DiscordSDK(clientId);
  await discord.ready();
  instance = discord.instanceId;
  // With a reason, as in Discord's own example: the game stayed open when it was empty.
  quit = () => discord.close(RPCCloseCodes.CLOSE_NORMAL, "The story goes on in the chat");
  const { code } = await discord.commands.authorize({
    client_id: clientId,
    response_type: "code",
    state: "",
    prompt: "none",
    scope: ["identify"],
  });
  return api.signIn(code);
}

/** Words fit for the player. A session that ran out starts over. */
function explain(failure: unknown): string {
  if (failure instanceof api.ApiError) {
    if (failure.status === 401) location.reload();
    return failure.message;
  }
  console.error(failure);
  return "Could not reach the game. Try again.";
}

/** Goes up with every change of screen, so that work begun for an earlier one can tell. */
let shown = 0;
const LOOK_EVERY_MS = 4000;
/** About ten minutes; someone who left the page open is not waiting for a duel. */
const LOOKS = 150;

function showHome(home: Home, error = ""): void {
  const screen = ++shown;
  let busy = false;
  /** One request at a time; its failure is shown on the first screen. */
  const attempt = (work: () => Promise<void>) => async () => {
    if (busy) return;
    busy = true;
    app.setAttribute("aria-busy", "true");
    try {
      await work();
    } catch (failure) {
      draw(explain(failure));
    } finally {
      busy = false;
      app.removeAttribute("aria-busy");
    }
  };
  const begin = (request: Parameters<typeof api.battle>[0]) =>
    void attempt(async () => showBattle(await api.battle(request), home, request))();

  const game: Game = {
    player: () => home.player,
    async send(request) {
      const reply = await api.manage(request).catch((failure) => {
        throw new Error(explain(failure));
      });
      home = { ...home, player: reply.player };
      draw();
      return reply;
    },
  };
  const claim = attempt(async () => {
    const reply = await api.manage({ action: "daily" });
    home = { ...home, player: reply.player };
    draw();
    const refunded = reply.granted.reduce((sum, card) => sum + card.refund, 0);
    openReceived(game, "Your daily pack", reply, `+${DAILY_COINS + refunded} gold`);
  });

  const draw = (error = "") => {
    const scrolled = app.querySelector(".strip")?.scrollLeft ?? 0;
    app.className = "at-home";
    keepFocus(app, () =>
      app.replaceChildren(
        ...homeView(
          home,
          {
            resume: () => showBattle({ battle: home.battle!, steps: [], result: null }, home),
            story: () => begin({ action: "start", mode: "story" }),
            practice: (difficulty) => begin({ action: "start", mode: "practice", difficulty }),
            duel: () => showLobby(home),
            open: (feature) => {
              if (feature === "daily") void claim();
              else if (feature === "shop") openShop(game);
              else if (feature === "deck") openDeck(game);
              else openCards(game, feature);
            },
            inspect: (id) => openCard(game, home.player.deck.find((card) => card.def.id === id)!.def),
          },
          error,
        ),
      ),
    );
    const strip = app.querySelector(".strip");
    if (strip) strip.scrollLeft = scrolled;
  };
  draw(error);

  // The chat may be about to open a duel (its "Try again", say), which should then show here by itself.
  if (home.battle || home.player.duel || !home.player.started) return;
  let looks = 0;
  const look = async () => {
    if (screen !== shown || ++looks > LOOKS) return;
    if (!document.hidden && !busy) {
      const next = await api.home().catch(() => null);
      if (screen !== shown) return;
      if (next && !busy && (next.battle || next.player.duel)) {
        home = next;
        return draw();
      }
    }
    setTimeout(look, LOOK_EVERY_MS);
  };
  setTimeout(look, LOOK_EVERY_MS);
}

async function refresh(): Promise<void> {
  try {
    showHome(await api.home());
  } catch (error) {
    if (error instanceof api.ApiError && error.status === 401) return location.reload();
    console.error(error);
    app.className = "";
    app.replaceChildren(...messageView("Could not reach the game.", () => void refresh()));
  }
}

function showBattle(reply: BattleReply, home: Home, started?: Parameters<typeof api.battle>[0]): void {
  const battle = new Battle(reply, home.player, {
    leave: () => void refresh(),
    quit: () => quit(),
    again:
      started?.action === "start"
        ? () =>
            void api.battle(started).then(
              (next) => showBattle(next, home, started),
              () => refresh(),
            )
        : null,
  });
  shown++;
  app.className = "playing";
  app.replaceChildren(battle.root);
}

function showLobby(home: Home): void {
  shown++;
  app.className = "at-lobby";
  app.replaceChildren(
    lobbyView(instance, {
      leave: () => void refresh(),
      enter: (duel) => void showDuel(duel, home),
      explain,
    }),
  );
}

async function showDuel(duel: string, home: Home): Promise<void> {
  try {
    const reply = await api.duel({ action: "duel-watch", duel, since: -1 });
    const battle = new Battle(reply, home.player, { leave: () => void refresh(), again: null }, new DuelLink(duel, reply));
    app.className = "playing";
    app.replaceChildren(battle.root);
  } catch (failure) {
    showHome(home, explain(failure));
  }
}

async function start(): Promise<void> {
  // Discord adds this to the address; without it there is nobody to ask who is playing.
  if (!__DEV__ && !new URLSearchParams(location.search).has("frame_id")) {
    app.replaceChildren(...messageView("This game runs inside Discord. Open it from the App Launcher there."));
    return;
  }
  app.replaceChildren(...messageView("Signing you in…"));
  try {
    showHome(await signIn());
  } catch (error) {
    console.error("Sign-in failed:", error);
    // A reload keeps the address, and the SDK expects to be set up once per page.
    app.replaceChildren(...messageView("Could not sign you in.", () => location.reload()));
  }
}

listenForSound();
void start();
