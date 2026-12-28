/** The page inside Discord: asks Discord who is playing, then shows what the bot knows about them. */
import { DiscordSDK } from "@discord/embedded-app-sdk";
import type { ActivityPlayer } from "./types";
import { messageView, playerView } from "./view";

const app = document.getElementById("app")!;

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error(`${response.url} answered ${response.status}`);
  return response.json();
}

async function signIn(): Promise<ActivityPlayer> {
  const { clientId } = await json<{ clientId: string }>(await fetch("/api/activity"));
  const discord = new DiscordSDK(clientId);
  await discord.ready();
  const { code } = await discord.commands.authorize({
    client_id: clientId,
    response_type: "code",
    state: "",
    prompt: "none",
    scope: ["identify"],
  });
  return json(
    await fetch("/api/activity", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
    }),
  );
}

async function start(): Promise<void> {
  // Discord adds this to the address; without it there is nobody to ask who is playing.
  if (!new URLSearchParams(location.search).has("frame_id")) {
    app.replaceChildren(...messageView("This game runs inside Discord. Open it from the App Launcher there."));
    return;
  }
  app.replaceChildren(...messageView("Signing you in…"));
  try {
    app.replaceChildren(...playerView(await signIn()));
  } catch (error) {
    console.error("Sign-in failed:", error);
    // A reload keeps the address, and the SDK expects to be set up once per page.
    app.replaceChildren(...messageView("Could not sign you in.", () => location.reload()));
  }
}

void start();
