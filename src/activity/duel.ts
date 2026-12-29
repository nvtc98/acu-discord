/** Duels between people: the way in, and the line a running duel keeps open to the server. */
import * as api from "./api";
import type { Link } from "./battle";
import { avatar, button, el, keepFocus } from "./dom";
import type { DuelLobby, DuelReply } from "./types";

/** A duel's moves go through here, and the other player's come in. */
export class DuelLink implements Link {
  private version: number;
  /** When the running turn is up, on this page's own clock. */
  private endsAt = 0;

  constructor(
    private readonly duel: string,
    first: DuelReply,
  ) {
    this.version = first.version;
    this.take(first);
  }

  private take(reply: DuelReply): DuelReply {
    this.version = reply.version;
    this.endsAt = performance.now() + reply.left;
    return reply;
  }

  readonly ask: Link["ask"] = async (move) => {
    const which = { duel: this.duel, since: this.version };
    if (move.action === "play")
      return this.take(await api.duel({ action: "duel-play", ...which, uid: move.uid, lane: move.lane }));
    if (move.action === "end" || move.action === "forfeit")
      return this.take(await api.duel({ action: `duel-${move.action}`, ...which }));
    throw new Error(`A duel has no "${move.action}"`);
  };

  async current(): Promise<DuelReply | null> {
    try {
      return this.take(await api.duel({ action: "duel-watch", duel: this.duel, since: -1 }));
    } catch (error) {
      if (error instanceof api.ApiError && error.status === 410) return null;
      throw error;
    }
  }

  async watch(busy: () => boolean): Promise<DuelReply | null> {
    const since = this.version;
    const reply = await api.duel({ action: "duel-watch", duel: this.duel, since });
    // A move of one's own went out meanwhile. Its answer brings this news as well.
    if (busy() || this.version !== since) return null;
    this.take(reply);
    return reply.version === since ? null : reply;
  }

  left(): number {
    return Math.max(0, this.endsAt - performance.now());
  }
}

const LOOK_EVERY_MS = 2500;

/** The screen where people find each other. `enter` is called with the duel once there is one. */
export function lobbyView(
  instance: string,
  exits: { enter(duel: string): void; leave(): void; explain(failure: unknown): string },
): HTMLElement {
  const root = el("div", "lobby");
  const alert = el("p", "error");
  alert.setAttribute("role", "alert");
  const body = el("div", "lobby-body");
  let open = true;
  let busy = false;
  let drawn = "";
  let waiting = false;

  const send = async (request: Parameters<typeof api.lobby>[0], quiet = false) => {
    if (busy) return;
    busy = true;
    if (!quiet) root.setAttribute("aria-busy", "true");
    try {
      const lobby = await api.lobby(request);
      if (!open) return;
      alert.textContent = "";
      if (lobby.playing) {
        open = false;
        return exits.enter(lobby.playing);
      }
      draw(lobby);
    } catch (failure) {
      alert.textContent = exits.explain(failure);
    } finally {
      busy = false;
      root.removeAttribute("aria-busy");
    }
  };

  const draw = (lobby: DuelLobby) => {
    waiting = lobby.waiting;
    // Left alone while nothing changes, so that a press never lands on a button just replaced.
    if (drawn === JSON.stringify(lobby)) return;
    drawn = JSON.stringify(lobby);
    const own = lobby.waiting
      ? [el("p", "", "Waiting for someone to take your challenge…"), button("Withdraw", "", () => void send({ action: "duel-cancel", instance }))]
      : [button("Challenge anyone here", "primary", () => void send({ action: "duel-challenge", instance }))];
    own.at(-1)!.dataset.key = "own";
    const list = el("ul", "challengers");
    for (const { id, name, avatarUrl } of lobby.challenges) {
      const accept = button("Accept", "primary", () => void send({ action: "duel-accept", instance, duel: id }));
      accept.setAttribute("aria-label", `Accept the challenge of ${name}`);
      accept.dataset.key = id;
      list.append(el("li", "", avatar(name, avatarUrl), el("strong", "", name), accept));
    }
    keepFocus(body, () =>
      body.replaceChildren(
        el("div", "own", ...own),
        el("h2", "", "Open challenges"),
        lobby.challenges.length ? list : el("p", "note", "Nobody is asking for a duel right now."),
        el("p", "note", `Against other players you have won ${lobby.won} and lost ${lobby.lost}.`),
      ),
    );
  };

  const back = button("Back", "", () => {
    open = false;
    // Nobody should be able to start a duel with someone who has walked away.
    if (waiting) void api.lobby({ action: "duel-cancel", instance }).catch(() => undefined);
    exits.leave();
  });
  root.append(
    el("header", "", el("h1", "", "Duel a player"), back),
    el("p", "", "You both need to have the game open in the same channel. Each turn lasts a minute."),
    alert,
    body,
  );

  const look = async () => {
    if (!open) return;
    await send({ action: "duel-lobby", instance }, true);
    setTimeout(look, LOOK_EVERY_MS);
  };
  void look();
  return root;
}
