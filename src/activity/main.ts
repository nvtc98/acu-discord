/** The page inside Discord: asks Discord who is playing, then lets them battle. */
import { DiscordSDK } from "@discord/embedded-app-sdk";
import * as api from "./api";
import { Battle } from "./battle";
import { listenForSound } from "./sound";
import type { BattleReply, Home } from "./types";
import { homeView, messageView } from "./view";

/** True only in `npm run dev:activity`, where there is no Discord to ask. */
declare const __DEV__: boolean;

const app = document.getElementById("app")!;

async function signIn(): Promise<Home> {
  if (__DEV__) return api.signIn(new URLSearchParams(location.search).get("as") ?? "owner");
  const clientId = await api.clientId();
  const discord = new DiscordSDK(clientId);
  await discord.ready();
  const { code } = await discord.commands.authorize({
    client_id: clientId,
    response_type: "code",
    state: "",
    prompt: "none",
    scope: ["identify"],
  });
  return api.signIn(code);
}

function showHome(home: Home, error = ""): void {
  const begin = (request: Parameters<typeof api.battle>[0]) => async () => {
    for (const control of app.querySelectorAll("button")) control.disabled = true;
    try {
      showBattle(await api.battle(request), home, request);
    } catch (failure) {
      if (failure instanceof api.ApiError && failure.status === 401) return location.reload();
      console.error(failure);
      showHome(home, failure instanceof api.ApiError ? failure.message : "Could not reach the game. Try again.");
    }
  };
  app.className = "";
  app.replaceChildren(
    ...homeView(
      home,
      {
        resume: () => showBattle({ battle: home.battle!, steps: [], result: null }, home),
        story: () => void begin({ action: "start", mode: "story" })(),
        practice: (difficulty) => void begin({ action: "start", mode: "practice", difficulty })(),
      },
      error,
    ),
  );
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
    again:
      started?.action === "start"
        ? () =>
            void api.battle(started).then(
              (next) => showBattle(next, home, started),
              () => refresh(),
            )
        : null,
  });
  app.className = "playing";
  app.replaceChildren(battle.root);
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
