/**
 * The battle table. Every card is one element that travels between hand, board and gone, so nothing
 * ever jumps. Pushes are worked out with the engine's own `pushInto`: what the player sees shoved is
 * what the rules shove, and a play can start moving before the server has answered.
 */
import { entryCell, pushInto } from "../engine/push";
import {
  LANE_NAMES,
  MAX_ENERGY,
  type CardInstance,
  type GameEvent,
  type LaneIndex,
  type Seat,
} from "../engine/types";
import * as api from "./api";
import { describe, face, portrait, READABLE, TINY } from "./card";
import { grown, moo } from "./cows";
import { avatar, button, el, emphasised } from "./dom";
import { hasEffect, prepare } from "./effects";
import type { Table } from "./cast";
import { logEntry, note } from "./log";
import { EASE, play, reduced, Sparks, still, wait } from "./motion";
import { setHeat, sound, soundButton } from "./sound";
import { Stage } from "./stage";
import type { BattleReply, BattleStep, BattleView, CardView } from "./types";

interface Spot {
  x: number;
  y: number;
  rot: number;
  scale: number;
}

/** A card on the table: `el` carries its place, `body` its tilt, squash and flip. */
interface Piece extends Spot {
  el: HTMLElement;
  body: HTMLElement;
  card: CardView;
  moving?: Animation;
}

const LANES: LaneIndex[] = [0, 1, 2];
const COLORS: Record<Seat, string[]> = {
  bottom: ["#8fb8f0", "#5b82b8", "#dfe9ff"],
  top: ["#ff8a93", "#c4485a", "#ffd9c9"],
};
const GOLD = ["#c9973a", "#f3d48b", "#fff3d0"];
/** Which way a seat pushes: the player up the screen, the enemy down. */
const towards = (seat: Seat): number => (seat === "bottom" ? -1 : 1);
const transform = (s: Spot): string =>
  `translate3d(${s.x}px, ${s.y}px, 0) rotate(${s.rot}deg) scale(${s.scale})`;
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
const signed = (n: number) => (n > 0 ? `+${n}` : `−${Math.abs(n)}`);

type Move = Exclude<Parameters<typeof api.battle>[0], { action: "start" }>;

/** How the table reaches the server: the bot's battles and duels between people each have their own way. */
export interface Link {
  ask(move: Move): Promise<BattleReply>;
  /** The battle as it stands now, or null when it is gone. */
  current(): Promise<BattleReply | null>;
  /** In a duel: what the other player has done, or null when there is no news (or `busy` by the time it comes). */
  watch?(busy: () => boolean): Promise<BattleReply | null>;
  /** In a duel: milliseconds left in the running turn. */
  left?(): number;
}

const BOT: Link = {
  ask: api.battle,
  async current() {
    const { battle } = await api.home();
    return battle && { battle, steps: [], result: null };
  },
};

/** How often to look for news in a duel: while the other player is to move, and while one is oneself. */
const WATCH_MS = { theirs: 1500, mine: 4000 };

export interface BattleExits {
  /** Back to the first screen. */
  leave(): void;
  /** Another battle like this one; null when there is none to be had. */
  again: (() => void) | null;
  /** Closes the whole game, back to the chat. */
  quit?(): void;
}

export class Battle {
  readonly root = el("div", "battle");
  private view: BattleView;
  private readonly pieces = new Map<number, Piece>();
  private readonly layer = el("div", "pieces");
  private readonly sparks = new Sparks();
  private readonly stage = new Stage();
  private readonly board = el("div", "board");
  private readonly cells: HTMLElement[][] = [];
  private readonly lanes: HTMLButtonElement[] = [];
  private readonly hand = el("div", "hand");
  private readonly inspector = el("div", "inspector");
  private readonly banner = el("div", "banner");
  private readonly log = el("ol", "log");
  private readonly hud: Record<"foeHand" | "foeDeck" | "foePower" | "myDeck" | "myPower" | "turn" | "myShare" | "foeShare", HTMLElement>;
  private readonly foe = el("section", "side foe");
  private readonly me = el("section", "side me");
  private readonly meter = el("div", "meter");
  private readonly pips = el("div", "pips");
  private readonly endButton: HTMLButtonElement;
  private readonly undoButton: HTMLButtonElement;
  private readonly forfeitButton: HTMLButtonElement;
  private readonly resizer: ResizeObserver;
  /** Card and step sizes in pixels, measured from the board. */
  private size = { w: 0, h: 0, step: 0 };
  private busy = true;
  private selected: number | null = null;
  private drag: { piece: Piece; x: number; y: number; lane: LaneIndex | null } | null = null;
  /** The work that has to finish before the next move can start. */
  private turn: Promise<void> = Promise.resolve();
  private inspectTimer = 0;
  /** Decided, or left. */
  private over = false;
  private readonly clock = el("b", "clock");
  private ticking = 0;
  /** The last entry of the log when the player's turn began. */
  private turnMark: Element | null = null;
  /** What the effects of single cards may see and touch. */
  private readonly table: Table = {
    stage: this.stage,
    actor: (uid) => this.pieces.get(uid),
    at: ({ el }) => this.place(el),
    cell: (lane, cell) => this.place(this.cells[lane][cell]),
    deck: (seat) => this.pile(seat, seat === "bottom" ? this.hud.myDeck : this.hud.foeDeck),
    hand: (seat) => (seat === "bottom" ? this.centre(this.hand) : this.pile(seat, this.hud.foeHand)),
    mark: () => this.centre(this.meter.querySelector(".mark")!),
    shake: (strength) => this.shake(strength),
    say: (text, at, kind) => this.float(text, at, kind),
  };

  constructor(
    reply: BattleReply,
    me: { name: string; avatarUrl: string | null },
    private readonly exits: BattleExits,
    private readonly link: Link = BOT,
  ) {
    const steps = reply.steps;
    this.view = steps[0]?.view ?? reply.battle;
    const { opponent } = this.view;

    const span = (name: string) => el("span", name);
    this.hud = {
      foeHand: span("count"),
      foeDeck: span("count"),
      foePower: span("strength"),
      myDeck: span("count"),
      myPower: span("strength"),
      turn: span("turn"),
      myShare: span("share mine"),
      foeShare: span("share theirs"),
    };
    const { hud } = this;
    this.foe.append(
      avatar(opponent.name, opponent.portrait ? portrait(opponent.portrait) : opponent.avatarUrl),
      el("div", "who", el("strong", "", opponent.name), el("span", "piles", "Hand ", hud.foeHand, " · Deck ", hud.foeDeck)),
      el("span", "power-total", "Power ", hud.foePower),
    );
    this.me.append(
      avatar(me.name, me.avatarUrl),
      el("div", "who", el("strong", "", me.name), el("span", "piles", "Deck ", hud.myDeck)),
      el("span", "power-total", "Power ", hud.myPower),
    );
    this.meter.append(el("div", "fill"), el("div", "even"), el("div", "mark"), hud.foeShare, hud.myShare);
    this.meter.title = "The Eyes Privilege: at the end of every turn it is pulled toward the side with the weaker board.";

    LANES.forEach((lane) => {
      const column = button("", "lane", () => this.playSelected(lane));
      column.append(el("span", "lip far"), el("span", "lip near"));
      this.cells[lane] = [0, 1, 2].map(() => el("span", "cell"));
      column.append(...this.cells[lane]);
      this.lanes[lane] = column;
      this.board.append(column);
    });

    this.endButton = button("End turn", "end", () => this.endTurn());
    this.undoButton = button("Undo", "quiet", () => this.request({ action: "reset", battle: this.view.id }));
    this.forfeitButton = button("Forfeit", "quiet", () => this.askForfeit());
    const leave = button("Leave", "quiet", () => {
      this.close();
      exits.leave();
    });
    leave.title = link.watch
      ? "Your time goes on running. Come back before it is up."
      : "The battle is saved. You can come back to it.";

    this.log.setAttribute("aria-live", "polite");
    this.root.append(
      this.foe,
      this.meter,
      this.me,
      this.board,
      el("div", "info", el("span", "turn-line", hud.turn, this.clock), this.pips),
      this.log,
      el("div", "controls", this.endButton, el("div", "small", ...(link.watch ? [] : [this.undoButton]), this.forfeitButton, soundButton(), leave)),
      this.hand,
      this.stage.behind,
      this.layer,
      this.stage.front,
      this.sparks.canvas,
      this.banner,
      this.inspector,
    );
    this.layer.addEventListener("pointerdown", this.onPress);
    this.layer.addEventListener("pointerover", this.onHover);
    this.layer.addEventListener("pointerout", (event) => event.pointerType === "mouse" && this.inspect(null));
    this.layer.addEventListener("keydown", this.onKey);
    this.root.addEventListener("pointerdown", (event) => {
      if ((event.target as Element).closest(".piece, .lane")) return;
      this.select(null);
      this.inspect(null);
    });
    this.resizer = new ResizeObserver(() => this.arrange());
    this.resizer.observe(this.root);

    this.turn = this.open(steps.slice(1), reply);
    if (link.watch) void this.follow();
  }

  close(): void {
    this.over = true;
    clearInterval(this.ticking);
    setHeat(0);
    this.resizer.disconnect();
    clearTimeout(this.inspectTimer);
  }

  // ---------------------------------------------------------------- layout

  /** Fits the table to the window: hand beside the board, below it in a squarer window, or stacked on a phone. */
  private arrange(): void {
    const { clientWidth: w, clientHeight: h } = this.root;
    if (!w || !h) return;
    const mode = w < h * 0.95 && w < 760 ? "tall" : w > h * 1.3 ? "side" : "wide";
    this.root.dataset.mode = mode;
    const gap = 8;
    const room =
      mode === "tall"
        ? Math.min((h - 198) / 4, ((w - 78) / 3 - 14) * 1.4)
        : mode === "side"
          ? Math.min((h - 44) / 3.1, ((w - 384) / 5.7) * 1.4)
          : Math.min((h - 80) / 4, ((w - 420) / 3 - gap) * 1.4);
    const ch = Math.floor(clamp(room, 58, 290));
    const cw = Math.floor(ch / 1.4);
    this.size = { w: cw, h: ch, step: ch + gap };
    this.root.style.setProperty("--cw", `${cw}px`);
    this.root.style.setProperty("--ch", `${ch}px`);
    this.root.style.setProperty("--gap", `${gap}px`);
    this.sparks.resize(w, h);
    this.stage.resize(w, h);
    this.settle(0);
  }

  /** An element's centre, in the table's own coordinates. */
  private centre(target: Element): { x: number; y: number } {
    const a = target.getBoundingClientRect();
    const b = this.root.getBoundingClientRect();
    return { x: a.left - b.left + a.width / 2, y: a.top - b.top + a.height / 2 };
  }

  private place(target: Element) {
    const { width: w, height: h } = target.getBoundingClientRect();
    return { ...this.centre(target), w, h };
  }

  /** Where a side's deck or hand is counted; its picture, where a phone has no room for the count. */
  private pile(seat: Seat, count: HTMLElement): { x: number; y: number } {
    const side = seat === "bottom" ? this.me : this.foe;
    return this.centre(count.offsetParent ? count : side.querySelector(".avatar")!);
  }

  private spot(x: number, y: number, rot = 0, scale = 1): Spot {
    return { x: x - this.size.w / 2, y: y - this.size.h / 2, rot, scale };
  }

  private middle(piece: Spot): { x: number; y: number } {
    return { x: piece.x + this.size.w / 2, y: piece.y + this.size.h / 2 };
  }

  private cellSpot(lane: number, cell: number): Spot {
    const { x, y } = this.centre(this.cells[lane][cell]);
    return this.spot(x, y);
  }

  private handSpot(index: number, count: number): Spot {
    const zone = this.hand.getBoundingClientRect();
    const { x, y } = this.centre(this.hand);
    const { w, h } = this.size;
    const beside = this.root.dataset.mode === "side";
    if (beside) {
      // One row or two, whichever leaves the cards larger and so easier to read.
      const fit = (rows: number) =>
        Math.min((zone.width + 4) / (Math.ceil(count / rows) * (w + 8)), (zone.height - 8) / (rows * (h + 8)));
      const rows = fit(2) > fit(1) ? 2 : 1;
      const scale = clamp(fit(rows), 0.8, 1.75);
      const perRow = Math.ceil(count / rows);
      const row = Math.floor(index / perRow);
      const inRow = Math.min(perRow, count - row * perRow);
      return this.spot(
        x + ((index % perRow) - (inRow - 1) / 2) * (w + 8) * scale,
        y + (row - (rows - 1) / 2) * (h + 8) * scale,
        0,
        scale,
      );
    }
    const step = Math.min(w + 8, (zone.width - w - 8) / Math.max(1, count - 1));
    const off = index - (count - 1) / 2;
    // A shallow fan: the outer cards sit lower and lean out.
    const top = y - zone.height / 2;
    return this.spot(x + off * step, top + h / 2 + 10 + off * off * 2.2, off * 1.8);
  }

  /** Puts every card where the current view says it belongs. */
  private settle(ms = 260): void {
    this.view.lanes.forEach((cells, lane) =>
      cells.forEach((card, cell) => {
        const piece = card && this.pieces.get(card.uid);
        if (piece) this.move(piece, this.cellSpot(lane, cell), ms);
      }),
    );
    this.view.me.hand.forEach((card, i, all) => {
      const piece = this.pieces.get(card.uid);
      if (!piece || piece === this.drag?.piece) return;
      piece.el.style.zIndex = String(20 + i);
      const spot = this.handSpot(i, all.length);
      if (this.selected === card.uid) {
        spot.y -= this.size.h * 0.16;
        spot.rot = 0;
      }
      this.move(piece, spot, ms, EASE.out);
    });
  }

  private move(piece: Piece, to: Spot, ms: number, easing: string = EASE.out, delay = 0): Promise<void> {
    const from = getComputedStyle(piece.el).transform;
    piece.moving?.cancel();
    Object.assign(piece, { x: to.x, y: to.y, rot: to.rot, scale: to.scale });
    piece.el.style.transform = transform(to);
    const width = to.scale * this.size.w;
    piece.el.classList.toggle("compact", width < READABLE);
    piece.el.classList.toggle("tiny", width < TINY);
    piece.el.style.setProperty("--scale", String(to.scale));
    if (!ms || still()) return Promise.resolve();
    const moving = piece.el.animate(
      [{ transform: from === "none" ? transform(to) : from }, { transform: transform(to) }],
      { duration: ms, easing, delay, fill: "backwards" },
    );
    piece.moving = moving;
    return moving.finished.then(
      () => undefined,
      () => undefined,
    );
  }

  // ---------------------------------------------------------------- cards

  private add(card: CardView, at: Spot, faceDown = false): Piece {
    const body = el("div", "body", face(card));
    if (faceDown) body.append(el("div", "backside"));
    const node = el("div", "piece", body);
    node.dataset.uid = String(card.uid);
    const piece: Piece = { el: node, body, card, ...at };
    node.style.transform = transform(at);
    this.pieces.set(card.uid, piece);
    this.layer.append(node);
    this.dress(piece, card);
    return piece;
  }

  /** Brings a card's numbers and state up to date, and shows a change of power. */
  private dress(piece: Piece, card: CardView, tell = false): void {
    const before = piece.card;
    piece.card = card;
    if (before.def.id !== card.def.id) {
      if (tell) grown(before, card);
      const change = () => piece.body.querySelector(".front")!.replaceWith(face(card));
      if (tell && !still()) {
        void play(piece.body, [{ transform: "scaleX(1)" }, { transform: "scaleX(0)", filter: "brightness(3)" }], { duration: 170, easing: EASE.in, fill: "none" }).then(() => {
          change();
          this.dress(piece, card);
          const { x, y } = this.middle(piece);
          this.sparks.burst(x, y, { count: 26, colors: COLORS[card.owner], spread: Math.PI * 2, width: this.size.w });
          return play(piece.body, [{ transform: "scaleX(0)", filter: "brightness(3)" }, { transform: "scaleX(1)" }], { duration: 260, easing: EASE.back });
        });
        return;
      }
      change();
    }
    const inHand = this.view.me.hand.some((c) => c.uid === card.uid);
    piece.el.classList.toggle("mine", card.owner === "bottom");
    piece.el.classList.toggle("theirs", card.owner === "top");
    piece.el.classList.toggle("in-hand", inHand);
    piece.el.classList.toggle("ready", inHand && card.lanes.length > 0 && !this.busy);
    piece.el.classList.toggle("spent", inHand && card.lanes.length === 0);
    piece.el.classList.toggle("raised", card.power > card.def.power);
    piece.el.classList.toggle("lowered", card.power < card.def.power);
    piece.el.classList.toggle("cheaper", inHand && card.cost < card.def.cost);
    piece.body.querySelector(".cost")!.textContent = String(card.cost);
    const power = piece.body.querySelector(".power")!;
    power.textContent = String(card.power);
    piece.el.setAttribute("role", inHand ? "button" : "img");
    piece.el.setAttribute("aria-label", describe(card));
    piece.el.tabIndex = inHand ? 0 : -1;
    if (tell && before.def.id === card.def.id && before.power !== card.power) {
      const change = card.power - before.power;
      void play(power, [{ transform: "scale(1)" }, { transform: "scale(1.75)" }, { transform: "scale(1)" }], { duration: 420, easing: EASE.out });
      this.float(signed(change), this.middle(piece), change > 0 ? "gain" : "loss");
    }
  }

  private drop(piece: Piece): void {
    piece.el.remove();
    if (this.pieces.get(piece.card.uid) === piece) this.pieces.delete(piece.card.uid);
  }

  private float(text: string, at: { x: number; y: number }, kind: string): void {
    if (still()) return;
    const note = el("span", `float ${kind}`, text);
    note.style.left = `${at.x}px`;
    note.style.top = `${at.y}px`;
    this.root.append(note);
    void play(
      note,
      [
        { transform: "translate(-50%, 10%) scale(.6)", opacity: 0 },
        { transform: "translate(-50%, -60%) scale(1.15)", opacity: 1, offset: 0.25 },
        { transform: "translate(-50%, -90%) scale(1)", opacity: 1, offset: 0.7 },
        { transform: "translate(-50%, -150%) scale(1)", opacity: 0 },
      ],
      { duration: 1000, easing: "ease-out" },
    ).then(() => note.remove());
  }

  private shake(strength: number): void {
    const s = strength;
    const frames = [0, -s, s * 0.7, -s * 0.45, s * 0.2, 0].map((y) => ({ transform: `translateY(${y}px)` }));
    void play(this.board, frames, { duration: 260 });
    void play(this.layer, frames, { duration: 260 });
  }

  /**
   * A card shoved over the edge. It is thrown clear of its lane and tumbles down in front of the
   * table: past the edge itself there is often no room left in the window to see it go.
   * Resolves once the card is clear, while it is still falling, so that play goes on.
   */
  private fall(piece: Piece, direction: number, ms: number, delay: number): Promise<void> {
    const { step, w } = this.size;
    const { x, y } = this.middle(piece);
    const lane = this.laneAt(x) ?? 1;
    const side = lane === 0 ? -1 : lane === 2 ? 1 : Math.random() < 0.5 ? -1 : 1;
    const start: Spot = { x: piece.x, y: piece.y, rot: piece.rot, scale: piece.scale };
    const at = (dx: number, dy: number, rot: number, scale: number): string =>
      transform({ x: start.x + side * dx * w, y: start.y + dy * step, rot: side * rot, scale });
    const down = direction > 0;
    piece.el.classList.add("falling");
    piece.el.style.removeProperty("z-index");
    this.pieces.delete(piece.card.uid);
    setTimeout(() => {
      const edge = clamp(y + direction * this.size.h * 0.5, 4, this.root.clientHeight - 4);
      sound("fall");
      moo(piece.card, "moo-fall");
      this.sparks.burst(x, edge, { count: 40, colors: [...COLORS[piece.card.owner], "#ffb45e", "#ffe0a8"], angle: Math.PI * (down ? 0.5 : -0.5), spread: 3, speed: 260, width: w });
      const lip = this.lanes[lane].querySelector(down ? ".near" : ".far")!;
      void play(lip, [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 0 }], { duration: 800 });
      this.shake(6);
    }, still() ? 0 : delay + ms * 0.35);
    void play(
      piece.el,
      [
        { transform: transform(start), easing: EASE.shove },
        { transform: at(0, direction * 0.5, 5, 1.06), filter: "brightness(1.6)", offset: 0.24, easing: "ease-out" },
        { transform: at(0.65, down ? 0.4 : -0.6, 42, 1.14), filter: "brightness(1.15)", offset: 0.46, easing: "ease-in" },
        { transform: at(1.2, down ? 0.8 : 0.15, 125, 0.9), filter: "brightness(.8)", opacity: 1, offset: 0.74, easing: "linear" },
        { transform: at(1.5, down ? 2 : 1.7, 215, 0.4), filter: "brightness(.25)", opacity: 0 },
      ],
      { duration: ms * 2.9, delay, fill: "both" },
    ).then(() => this.drop(piece));
    return wait(delay + ms * 1.5);
  }

  /** A card destroyed where it stands. */
  private shatter(piece: Piece): Promise<void> {
    const { x, y } = this.middle(piece);
    this.pieces.delete(piece.card.uid);
    sound("shatter");
    moo(piece.card, "moo-hurt");
    this.sparks.burst(x, y, { count: 40, colors: [...COLORS[piece.card.owner], "#fff"], spread: Math.PI * 2, speed: 240, width: this.size.w * 0.8 });
    return play(
      piece.body,
      [
        { transform: "scale(1)", filter: "brightness(1)" },
        { transform: "scale(1.1) rotate(2deg)", filter: "brightness(3.2) saturate(.3)", offset: 0.3 },
        { transform: "scale(.72) rotate(-5deg)", filter: "brightness(.5) blur(5px)", opacity: 0 },
      ],
      { duration: 380, fill: "both" },
    ).then(() => this.drop(piece));
  }

  // ---------------------------------------------------------------- playing a card

  /**
   * Shows a card entering a lane. It rams the entry cell; each card in its way takes the blow a
   * moment after the one before it, and the last goes over the edge if there is no gap to stop it.
   */
  private async ram(piece: Piece, lane: LaneIndex, seat: Seat): Promise<void> {
    const way = towards(seat);
    const before = this.view.lanes[lane];
    const entry = entryCell(seat);
    // The page's cards carry every field pushInto reads (uid, owner, def).
    const pushed = pushInto(before as unknown as CardInstance[], piece.card as unknown as CardInstance, seat);
    const after = pushed.lane.map((c) => c && (c.uid === piece.card.uid ? piece.card : before.find((b) => b?.uid === c.uid)!));
    const chain = before
      .map((card, cell) => ({ card, cell }))
      .filter(({ card, cell }) => card && after[cell]?.uid !== card.uid)
      .sort((a, b) => (b.cell - a.cell) * -way);
    const target = this.cellSpot(lane, entry);
    piece.el.style.zIndex = "60";
    piece.el.classList.add("lifted");

    // Wind up just outside the board, touching the first card in the way.
    const reach = !chain.length ? 0.45 : this.root.dataset.mode === "side" ? 0.7 : 1.04;
    const outside = { ...target, y: target.y - way * this.size.step * reach, scale: 1.04 };
    await this.move(piece, outside, 170, EASE.out);
    const hit = this.middle(target);
    const edge = hit.y - way * this.size.h * 0.5;

    if (!chain.length) {
      const landing = this.move(piece, target, 190, EASE.in);
      await landing;
      piece.el.classList.remove("lifted");
      sound("land");
      moo(piece.card, "moo", 60);
      this.sparks.ring(hit.x, hit.y, this.size.w * 0.95, COLORS[seat][0]);
      this.sparks.burst(hit.x, hit.y + this.size.h * 0.45, { count: 16, colors: COLORS[seat], spread: 2.6, speed: 150, width: this.size.w });
      this.shake(2.5);
      this.commit(piece, lane, seat, after);
      await this.squash(piece, way, 0.94);
      return;
    }

    // Lean back, then drive in.
    void play(piece.body, [{ transform: "none" }, { transform: `translateY(${-way * 9}px) scale(1.03, .97)` }], { duration: 110, easing: "ease-out", fill: "none" });
    await wait(100);
    const ms = 400;
    const jobs: Promise<void>[] = [this.move(piece, target, ms, EASE.shove)];
    jobs.push(this.squash(piece, way, 0.9, 40));
    sound("ram");
    moo(piece.card, "moo", 90);
    this.sparks.burst(hit.x, edge + way * this.size.h * 0.02, { count: 24, colors: [...GOLD, ...COLORS[seat]], angle: (way * Math.PI) / 2, spread: 2.9, speed: 230, width: this.size.w * 0.9 });
    this.shake(3 + chain.length);
    chain.forEach(({ card, cell }, i) => {
      const other = this.pieces.get(card!.uid);
      if (!other) return;
      const delay = 26 + i * 48;
      sound("knock", delay, i);
      other.el.style.zIndex = String(40 - i);
      jobs.push(this.squash(other, way, 0.88, delay));
      const to = after.findIndex((c) => c?.uid === card!.uid);
      if (to < 0) jobs.push(this.fall(other, way, ms, delay));
      else jobs.push(this.move(other, this.cellSpot(lane, to), ms, EASE.shove, delay));
      const { x, y } = this.middle(this.cellSpot(lane, cell));
      setTimeout(() => this.sparks.burst(x, y - way * this.size.h * 0.5, { count: 10, colors: GOLD, angle: (way * Math.PI) / 2, spread: 3, speed: 150, width: this.size.w * 0.8 }), delay);
    });
    this.commit(piece, lane, seat, after);
    await Promise.all(jobs);
    piece.el.classList.remove("lifted");
  }

  /** A card giving under a blow, against the side it was struck from. */
  private squash(piece: Piece, way: number, amount: number, delay = 0): Promise<void> {
    const origin = way < 0 ? "50% 0" : "50% 100%";
    return play(
      piece.body,
      [
        { transform: "scale(1)", transformOrigin: origin, filter: "brightness(1)" },
        { transform: `scale(${2 - amount - 0.04}, ${amount})`, transformOrigin: origin, filter: "brightness(1.55)", offset: 0.28 },
        { transform: "scale(.99, 1.02)", transformOrigin: origin, offset: 0.62 },
        { transform: "scale(1)", transformOrigin: origin, filter: "brightness(1)" },
      ],
      { duration: 360, delay, easing: "ease-out", fill: "none" },
    );
  }

  /** Records a play in the local view, before the server confirms the rest of it. */
  private commit(piece: Piece, lane: LaneIndex, seat: Seat, cells: (CardView | null)[]): void {
    const { me, opponent } = this.view;
    this.view = {
      ...this.view,
      lanes: this.view.lanes.map((old, i) => (i === lane ? cells : old)),
      me:
        seat === "bottom"
          ? { ...me, energy: me.energy - piece.card.cost, hand: me.hand.filter((c) => c.uid !== piece.card.uid) }
          : me,
      opponent: seat === "top" ? { ...opponent, hand: Math.max(0, opponent.hand - 1) } : opponent,
    };
    this.dress(piece, { ...piece.card, lanes: [] });
    this.showNumbers();
    if (seat === "bottom") this.settle();
  }

  /** The enemy's card comes from its side face down, turns over long enough to be read, then goes in. */
  private async enemyPlays(event: Extract<GameEvent, { type: "played" }>, next: BattleView): Promise<void> {
    sound("reveal");
    const from = this.centre(this.foe);
    const variant = next.lanes.flat().find((c) => c?.uid === event.uid)?.variant ?? "metal";
    const card: CardView = { uid: event.uid, owner: "top", def: event.card, cost: event.card.cost, power: event.card.power, variant, lanes: [] };
    const piece = this.add(card, this.spot(from.x, from.y, -8, 0.35), true);
    piece.el.style.zIndex = "60";
    piece.el.classList.add("lifted");
    const show = this.cellSpot(event.lane, 1);
    const flip = play(
      piece.body,
      [{ transform: "perspective(700px) rotateY(180deg)" }, { transform: "perspective(700px) rotateY(180deg)", offset: 0.35 }, { transform: "perspective(700px) rotateY(0deg)" }],
      { duration: 480, easing: EASE.inOut },
    );
    await Promise.all([this.move(piece, { ...show, scale: 1.22 }, 460, EASE.out), flip]);
    piece.body.querySelector(".backside")?.remove();
    await wait(event.card.ability ? 620 : 380);
    await this.ram(piece, event.lane, "top");
  }

  // ---------------------------------------------------------------- showing what happened

  private async open(steps: BattleStep[], reply: BattleReply): Promise<void> {
    await new Promise(requestAnimationFrame);
    this.arrange();
    this.view.lanes.forEach((cells, lane) => cells.forEach((card, cell) => card && this.add(card, this.cellSpot(lane, cell))));
    this.showNumbers();
    const deck = this.centre(this.me);
    const { hand } = this.view.me;
    hand.forEach((card, i) => {
      const piece = this.add(card, this.spot(deck.x, deck.y, 0, 0.4));
      piece.el.style.zIndex = String(20 + i);
      sound("draw", i * 80);
      void this.move(piece, this.handSpot(i, hand.length), 420, EASE.out, i * 80);
    });
    await wait(420 + hand.length * 80);
    await this.playBack(steps, reply);
  }

  private async playBack(steps: BattleStep[], reply: BattleReply, own = false): Promise<void> {
    for (const step of steps) {
      if (step.say) await this.speak(step.say);
      const played = step.events.find((e) => e.type === "played");
      if (step.view.active === "top" && this.view.active === "bottom") {
        await this.showStep(step);
        if (!step.view.winner) await this.announce(`${this.view.opponent.name}'s turn`, "theirs");
        continue;
      }
      if (played?.type === "played" && !(own && played.seat === "bottom")) await this.enemyPlays(played, step.view);
      await this.showStep(step);
    }
    // Too far behind to be shown each move.
    if (!steps.length && this.link.watch) await this.change(reply.battle);
    this.view = reply.battle;
    if (reply.result) return this.finish(reply);
    if (steps.length && this.view.active === "bottom" && !own) await this.announce("Your turn", "mine");
    if (!own) this.turnMark = this.log.lastElementChild;
    this.release();
  }

  /** Keeps up with the other player for as long as the duel lasts. */
  private async follow(): Promise<void> {
    this.ticking = window.setInterval(() => this.tick(), 500);
    this.tick();
    while (!this.over) {
      const theirs = this.view.active === "top" || !this.link.left!();
      await new Promise((resolve) => setTimeout(resolve, theirs ? WATCH_MS.theirs : WATCH_MS.mine));
      const occupied = () => this.over || this.busy || this.drag !== null;
      if (occupied()) continue;
      try {
        const news = await this.link.watch!(occupied);
        if (!news) continue;
        this.busy = true;
        this.select(null);
        this.turn = this.playBack(news.steps, news);
        await this.turn;
      } catch (error) {
        // A lost connection is simply tried again.
        if (error instanceof api.ApiError && error.status < 500) await this.recover(error);
      }
    }
  }

  private tick(): void {
    const seconds = Math.ceil(this.link.left!() / 1000);
    this.clock.textContent = this.view.winner ? "" : `${seconds}s`;
    this.clock.classList.toggle("short", seconds <= 10);
  }

  /** The stranger teaches: one thought at a time, each read before play goes on. */
  private async speak(lines: string[]): Promise<void> {
    const words = el("p");
    const count = el("span", "count");
    let read = () => {};
    const next = button("Continue", "primary", () => read());
    const box = el("section", "lesson", words, el("div", "", count, next));
    box.setAttribute("aria-label", "The stranger");
    words.setAttribute("aria-live", "polite");
    this.root.append(box);
    for (const [i, line] of lines.entries()) {
      words.replaceChildren(...emphasised(line));
      count.textContent = lines.length > 1 ? `${i + 1} / ${lines.length}` : "";
      next.focus({ preventScroll: true });
      await new Promise<void>((resolve) => (read = resolve));
    }
    box.remove();
  }

  private release(): void {
    this.busy = false;
    for (const piece of this.pieces.values()) this.dress(piece, piece.card);
    this.showNumbers();
    this.settle();
  }

  private async showStep({ events, view }: BattleStep): Promise<void> {
    const effects = prepare(this.table, events, this.view, view);
    for (const event of events) {
      const line = logEntry(event);
      if (line) this.write(line);
      if (event.type === "ability" && !hasEffect(event.card.id)) {
        sound("ability");
        this.glow(event.card.id, event.seat);
      }
    }
    // The first pull is the turn's own; any others come from abilities.
    const [turn, ...more] = events.filter((e) => e.type === "tide_shifted");
    let read: Promise<void> | undefined;
    if (turn) {
      await effects.early();
      await this.clash();
      read = this.pull(turn.rawDelta, turn.balance);
    }
    await effects.late();
    if (more.length) read = this.pull(more.reduce((sum, e) => sum + e.rawDelta, 0), view.balance);
    await this.change(view, effects.leaving);
    await Promise.all([read, effects.over()]);
  }

  /** Moves the meter and says by how much. Resolves when there was time to read it. */
  private pull(by: number, balance: number): Promise<void> {
    this.view = { ...this.view, balance };
    this.showNumbers();
    if (by) {
      sound(by > 0 ? "tide-good" : "tide-bad");
      this.float(String(Math.abs(by)), this.centre(this.meter.querySelector(".mark")!), by > 0 ? "gain big" : "loss big");
    }
    return wait(520);
  }

  /** The end of a turn: both boards flare before the meter moves. */
  private async clash(): Promise<void> {
    const jobs = [...this.pieces.values()]
      .filter((p) => !this.view.me.hand.some((c) => c.uid === p.card.uid))
      .map((p) => play(p.body, [{ transform: "none" }, { transform: `translateY(${towards(p.card.owner) * 7}px) scale(1.04)`, filter: "brightness(1.35)" }, { transform: "none" }], { duration: 340, easing: "ease-in-out" }));
    if (jobs.length) await Promise.all(jobs);
  }

  private glow(id: string, seat: Seat): void {
    for (const piece of this.pieces.values())
      if (piece.card.def.id === id && piece.card.owner === seat && !piece.el.classList.contains("in-hand"))
        void play(piece.body, [{ boxShadow: "0 0 0 0 #f3d48b" }, { boxShadow: "0 0 26px 6px #f3d48b", filter: "brightness(1.4)" }, { boxShadow: "0 0 0 0 #f3d48b00" }], { duration: 620 });
  }

  /**
   * Moves the table from the current view to `next`: losses, shoves, moves between lanes, arrivals.
   * Cards in `leaving` are already on their way out by an effect of their own.
   */
  private async change(next: BattleView, leaving?: Map<number, Promise<void>>): Promise<void> {
    const places = (view: BattleView) => {
      const map = new Map<number, { lane: number; cell: number; card: CardView }>();
      view.lanes.forEach((cells, lane) => cells.forEach((card, cell) => card && map.set(card.uid, { lane, cell, card })));
      return map;
    };
    const old = places(this.view);
    const now = places(next);
    const nextHand = new Set(next.me.hand.map((c) => c.uid));
    const jobs: Promise<void>[] = [];

    /** Whether a lane slid one step this way, which is what throws a card off its end. */
    const slid = (lane: number, way: number) =>
      [...old.entries()].some(([uid, at]) => {
        const to = now.get(uid);
        return at.lane === lane && to?.lane === lane && Math.sign(to.cell - at.cell) === way;
      });
    let broken = false;
    for (const [uid, at] of old) {
      if (now.has(uid) || nextHand.has(uid)) continue;
      const piece = this.pieces.get(uid);
      if (!piece) continue;
      const exit = leaving?.get(uid);
      if (exit) {
        moo(piece.card, "moo-hurt");
        jobs.push(exit.then(() => this.drop(piece)));
        continue;
      }
      const way = at.cell === 0 && slid(at.lane, -1) ? -1 : at.cell === 2 && slid(at.lane, 1) ? 1 : 0;
      if (way) jobs.push(this.fall(piece, way, 380, 0));
      else {
        broken = true;
        jobs.push(this.shatter(piece));
      }
    }
    for (const card of this.view.me.hand)
      if (!nextHand.has(card.uid) && !now.has(card.uid)) {
        const piece = this.pieces.get(card.uid);
        if (piece) jobs.push(leaving?.get(card.uid)?.then(() => this.drop(piece)) ?? this.shatter(piece));
      }
    if (broken) await wait(200);

    const held = new Set(this.view.me.hand.map((c) => c.uid));
    this.view = next;
    for (const [uid, { lane, cell, card }] of now) {
      const spot = this.cellSpot(lane, cell);
      const piece = this.pieces.get(uid);
      if (!piece) {
        const born = this.add(card, spot);
        moo(card, "moo");
        const { x, y } = this.middle(spot);
        this.sparks.ring(x, y, this.size.w, COLORS[card.owner][0]);
        jobs.push(play(born.body, [{ transform: "scale(.3)", opacity: 0, filter: "brightness(3)" }, { transform: "none", opacity: 1, filter: "none" }], { duration: 380, easing: EASE.back }));
        continue;
      }
      this.dress(piece, card, true);
      const from = old.get(uid);
      if (!from || held.has(uid)) jobs.push(this.move(piece, spot, 420, EASE.inOut));
      else if (from.lane === lane && from.cell !== cell) {
        jobs.push(this.move(piece, spot, 380, EASE.shove));
        jobs.push(this.squash(piece, Math.sign(cell - from.cell), 0.9));
      } else if (from.lane !== lane) {
        piece.el.style.zIndex = "50";
        jobs.push(this.move(piece, spot, 460, EASE.inOut));
        jobs.push(play(piece.body, [{ transform: "none" }, { transform: "scale(1.16)" }, { transform: "none" }], { duration: 460, easing: "ease-in-out" }));
      } else void this.move(piece, spot, 0);
    }

    const deck = this.centre(this.me);
    let drawn = 0;
    next.me.hand.forEach((card, i, all) => {
      const piece = this.pieces.get(card.uid);
      if (piece) return this.dress(piece, card, true);
      sound("draw", drawn * 90);
      const born = this.add(card, this.spot(deck.x, deck.y, 0, 0.35));
      jobs.push(this.move(born, this.handSpot(i, all.length), 460, EASE.out, drawn * 90));
      jobs.push(play(born.body, [{ transform: "perspective(700px) rotateY(90deg)" }, { transform: "perspective(700px) rotateY(0)" }], { duration: 420, delay: drawn * 90, easing: EASE.out }));
      drawn++;
    });
    this.showNumbers();
    this.view.me.hand.forEach((card, i, all) => {
      const piece = this.pieces.get(card.uid)!;
      piece.el.style.zIndex = String(20 + i);
      if (held.has(card.uid) || old.has(card.uid)) jobs.push(this.move(piece, this.handSpot(i, all.length), 320));
    });
    await Promise.all(jobs);
    for (const { card } of now.values()) this.pieces.get(card.uid)?.el.style.removeProperty("z-index");
  }

  private showNumbers(): void {
    const { view, hud } = this;
    const set = (target: HTMLElement, value: string | number) => {
      const text = String(value);
      if (target.textContent !== text) target.textContent = text;
    };
    set(hud.foeHand, view.opponent.hand);
    set(hud.foeDeck, view.opponent.deck);
    set(hud.foePower, view.opponent.power);
    set(hud.myDeck, view.me.deck);
    set(hud.myPower, view.me.power);
    if (!view.winner) setHeat(view.turn > view.maxTurns - 4 ? 1 : view.turn > 5 ? 0.6 : 0.3);
    set(hud.turn, `Turn ${view.turn} / ${view.maxTurns}`);
    set(hud.myShare, view.balance);
    set(hud.foeShare, view.total - view.balance);
    this.meter.style.setProperty("--share", String(view.balance / view.total));
    this.meter.style.setProperty("--even-at", String(view.even / view.total));
    this.meter.setAttribute("role", "img");
    this.meter.setAttribute("aria-label", `The Eyes Privilege: you hold ${view.balance} of ${view.total}`);
    const mine = view.active === "bottom" && !this.busy;
    const energy = view.active === "bottom" ? view.me.energy : 0;
    this.pips.replaceChildren(
      ...Array.from({ length: Math.max(MAX_ENERGY, energy) }, (_, i) => el("i", i < energy ? "lit" : "")),
      el("b", "", String(energy)),
    );
    this.pips.setAttribute("role", "img");
    this.pips.setAttribute("aria-label", `${energy} energy`);
    this.root.classList.toggle("my-turn", view.active === "bottom");
    this.endButton.disabled = !mine;
    this.endButton.textContent = view.active === "bottom" ? "End turn" : this.link.watch ? "Their turn" : "Enemy turn";
    this.endButton.classList.toggle("nudge", mine && view.me.hand.every((c) => !c.lanes.length));
    this.undoButton.disabled = !mine || !view.canReset;
    this.forfeitButton.disabled = !mine;
  }

  private write(line: HTMLElement | string): void {
    this.log.append(typeof line === "string" ? note(line) : line);
    while (this.log.children.length > 40) this.log.firstChild!.remove();
    this.log.scrollTop = this.log.scrollHeight;
  }

  /** Takes back what the log says about the turn that was just undone. */
  private forgetTurn(): void {
    while (this.log.lastElementChild && this.log.lastElementChild !== this.turnMark) this.log.lastElementChild.remove();
  }

  private async announce(text: string, kind: string): Promise<void> {
    sound(kind === "mine" ? "my-turn" : "foe-turn");
    if (reduced.matches) return this.write(text);
    this.banner.className = `banner ${kind}`;
    this.banner.textContent = text;
    await play(
      this.banner,
      [
        { opacity: 0, transform: "translate(-50%, -50%) scaleX(.6)" },
        { opacity: 1, transform: "translate(-50%, -50%) scaleX(1)", offset: 0.22 },
        { opacity: 1, transform: "translate(-50%, -50%) scaleX(1)", offset: 0.74 },
        { opacity: 0, transform: "translate(-50%, -50%) scaleX(1.1)" },
      ],
      { duration: 820, easing: "ease-out" },
    );
  }

  private finish({ result, battle }: BattleReply): void {
    this.over = true;
    this.busy = true;
    if (this.link.watch) this.tick();
    this.select(null);
    this.showNumbers();
    const { outcome, coins } = result!;
    setHeat(0);
    sound(outcome === "won" ? "won" : "lost");
    const title = { won: "Victory", lost: "Defeat", draw: "Draw" }[outcome];
    const { exits } = this;
    const leave = () => {
      this.close();
      exits.leave();
    };
    const again = battle.origin === "practice" ? exits.again : null;
    const actions = el("div", "actions");
    if (again)
      actions.append(
        button("Battle again", "primary", () => {
          this.close();
          again();
        }),
      );
    // The next scene is already on its way to the chat. The battle stays up in case Discord does not close.
    const where = el("p", "", "The story goes on in your messages with the bot.");
    where.setAttribute("role", "status");
    const quit = battle.origin === "story" ? exits.quit : undefined;
    if (quit) {
      const go = button("Continue the story", "primary", () => {
        go.disabled = true;
        go.textContent = "Closing…";
        quit();
        // Discord never answers. Still being here is the only sign that it did not close.
        setTimeout(() => {
          go.remove();
          where.textContent = "Discord did not close the game. Close it yourself: the story goes on in your messages with the bot.";
        }, 2500);
      });
      actions.append(go);
    }
    actions.append(button(quit ? "Stay in the game" : "Close", again || quit ? "quiet" : "primary", leave));
    const panel = el("div", `result ${outcome}`, el("h2", "", title));
    if (battle.origin !== "duel") panel.append(el("p", "gold", `+${coins} gold`));
    if (battle.origin === "story") panel.append(where);
    panel.append(actions);
    this.root.append(panel);
    actions.querySelector("button")!.focus();
    if (outcome === "won") {
      const { clientWidth: w, clientHeight: h } = this.root;
      for (let i = 0; i < 6; i++)
        setTimeout(() => this.sparks.burst(w * (0.2 + Math.random() * 0.6), h * (0.25 + Math.random() * 0.4), { count: 44, colors: GOLD, spread: Math.PI * 2, speed: 320 }), i * 190);
    }
  }

  // ---------------------------------------------------------------- the player's moves

  /** Runs one move at a time. `ahead` is what can be shown before the server answers. */
  private run(ask: Move, ahead?: () => Promise<void>): void {
    this.busy = true;
    this.select(null);
    for (const piece of this.pieces.values()) piece.el.classList.remove("ready");
    this.showNumbers();
    this.turn = (async () => {
      const answer = this.link.ask(ask);
      answer.catch(() => undefined); // handled below, once the movement is over
      try {
        await ahead?.();
        const reply = await answer;
        if (ask.action === "reset") this.forgetTurn();
        await this.playBack(reply.steps, reply, ask.action === "play" || ask.action === "reset");
      } catch (error) {
        await this.recover(error);
      }
    })();
  }

  private request(ask: Move): void {
    if (!this.busy) this.run(ask);
  }

  /** Something went wrong: show why, and go back to what the server says is true. */
  private async recover(error: unknown): Promise<void> {
    console.error(error);
    this.write(error instanceof api.ApiError ? error.message : "The connection was lost. Trying again…");
    for (let wait = 500; ; wait = Math.min(wait * 2, 8000)) {
      try {
        const now = await this.link.current();
        if (this.over) return;
        if (!now) {
          this.close();
          return this.exits.leave();
        }
        await this.change(now.battle);
        return now.result ? this.finish(now) : this.release();
      } catch (again) {
        if (again instanceof api.ApiError && again.status === 401) return location.reload();
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  }

  private endTurn(): void {
    this.request({ action: "end", battle: this.view.id });
  }

  private askForfeit(): void {
    const { forfeitButton } = this;
    if (forfeitButton.classList.contains("sure")) return this.request({ action: "forfeit", battle: this.view.id });
    forfeitButton.classList.add("sure");
    forfeitButton.textContent = "Really forfeit?";
    setTimeout(() => {
      forfeitButton.classList.remove("sure");
      forfeitButton.textContent = "Forfeit";
    }, 3000);
  }

  private playCard(piece: Piece, lane: LaneIndex): void {
    this.run({ action: "play", battle: this.view.id, uid: piece.card.uid, lane }, () => this.ram(piece, lane, "bottom"));
  }

  private whyNot(card: CardView): string {
    if (card.cost > this.view.me.energy) return `${card.def.name} costs ${card.cost}. You have ${this.view.me.energy} energy.`;
    return `${card.def.name} can't be played there right now.`;
  }

  // ---------------------------------------------------------------- picking up and dropping

  private pieceOf(target: EventTarget | null): Piece | undefined {
    const node = (target as Element | null)?.closest<HTMLElement>(".piece");
    return node ? this.pieces.get(Number(node.dataset.uid)) : undefined;
  }

  private laneAt(x: number): LaneIndex | null {
    let best: LaneIndex | null = null;
    for (const lane of LANES) if (Math.abs(this.centre(this.lanes[lane]).x - x) <= this.lanes[lane].offsetWidth / 2 + 6) best = lane;
    return best;
  }

  private readonly onPress = (event: PointerEvent): void => {
    const piece = this.pieceOf(event.target);
    if (!piece || event.button !== 0) return;
    const box = this.root.getBoundingClientRect();
    const start = { x: event.clientX - box.left, y: event.clientY - box.top };
    if (!piece.el.classList.contains("in-hand")) {
      const lane = this.laneAt(start.x);
      if (this.selected !== null && lane !== null) return this.playSelected(lane);
      if (event.pointerType !== "mouse") this.inspect(piece, 0);
      return;
    }
    event.preventDefault();
    piece.el.setPointerCapture(event.pointerId);
    const touch = event.pointerType !== "mouse";
    // A finger hides what it holds, so the card rides above it.
    const lift = touch ? this.size.h * 0.45 : 0;
    const grab = { x: this.middle(piece).x - start.x, y: this.middle(piece).y - start.y };
    let at = start;
    let frame = 0;
    let started = false;

    const follow = () => {
      if (!this.drag) return;
      const goal = this.spot(at.x + grab.x * 0.35, at.y + grab.y * 0.35 - lift);
      const dx = goal.x - piece.x;
      const dy = goal.y - piece.y;
      const pace = still() ? 1 : 0.34;
      Object.assign(piece, { x: piece.x + dx * pace, y: piece.y + dy * pace, rot: 0, scale: piece.scale + (1.07 - piece.scale) * 0.25 });
      piece.el.style.transform = transform(piece);
      piece.body.style.transform = `perspective(700px) rotateY(${clamp(dx * 0.35, -20, 20)}deg) rotateX(${clamp(-dy * 0.35, -20, 20)}deg) rotateZ(${clamp(dx * 0.06, -7, 7)}deg)`;
      frame = requestAnimationFrame(follow);
    };
    const move = (e: PointerEvent) => {
      at = { x: e.clientX - box.left, y: e.clientY - box.top };
      if (!started) {
        if (Math.hypot(at.x - start.x, at.y - start.y) < 6) return;
        started = true;
        sound("pick");
        piece.el.blur();
        this.select(null);
        this.inspect(null);
        piece.moving?.cancel();
        piece.el.style.zIndex = "70";
        piece.el.classList.add("lifted", "held");
        this.drag = { piece, ...at, lane: null };
        this.root.classList.add("dragging");
        this.showLanes(piece.card);
        frame = requestAnimationFrame(follow);
      }
      const board = this.board.getBoundingClientRect();
      const reach = this.size.step * 0.45;
      const inside = at.y - lift > board.top - box.top - reach && at.y - lift < board.bottom - box.top + reach * (this.root.dataset.mode === "side" ? 0.2 : 0.35);
      this.aim(piece.card, inside ? this.laneAt(at.x) : null);
    };
    const end = (e: PointerEvent) => {
      piece.el.removeEventListener("pointermove", move);
      piece.el.removeEventListener("pointerup", end);
      piece.el.removeEventListener("pointercancel", end);
      cancelAnimationFrame(frame);
      if (!started) {
        if (e.type === "pointerup") this.select(this.selected === piece.card.uid ? null : piece.card.uid);
        return;
      }
      const lane = e.type === "pointerup" ? this.drag!.lane : null;
      const tilt = piece.body.style.transform;
      piece.body.style.transform = "";
      void play(piece.body, [{ transform: tilt }, { transform: "perspective(700px) rotateY(0) rotateX(0) rotateZ(0)" }], { duration: 160, easing: "ease-out" });
      this.aim(piece.card, null);
      this.showLanes(null);
      this.root.classList.remove("dragging");
      piece.el.classList.remove("held");
      void this.dropAt(piece, lane);
    };
    piece.el.addEventListener("pointermove", move);
    piece.el.addEventListener("pointerup", end);
    piece.el.addEventListener("pointercancel", end);
  };

  /** Plays the dropped card, waiting for the move before it to finish; otherwise it goes back to the hand. */
  private async dropAt(piece: Piece, lane: LaneIndex | null): Promise<void> {
    if (lane !== null && this.busy && this.view.active === "bottom") await this.turn;
    this.drag = null;
    const card = this.view.me.hand.find((c) => c.uid === piece.card.uid);
    if (lane !== null && card && !this.busy && card.lanes.includes(lane)) return this.playCard(piece, lane);
    if (lane !== null && card && !this.busy) this.write(this.whyNot(card));
    piece.el.classList.remove("lifted");
    if (card) {
      sound("back");
      this.settle(320);
    }
  }

  /** Marks where the card may go. */
  private showLanes(card: CardView | null): void {
    for (const lane of LANES) {
      const can = card !== null && card.lanes.includes(lane) && this.view.active === "bottom";
      this.lanes[lane].classList.toggle("can", can);
      this.lanes[lane].classList.toggle("cannot", card !== null && !can);
      this.lanes[lane].tabIndex = can ? 0 : -1;
      this.lanes[lane].setAttribute("aria-label", can ? `Play ${card.def.name} in the ${LANE_NAMES[lane]} lane` : `${LANE_NAMES[lane]} lane`);
    }
  }

  /** While a card hangs over a lane, the cards it would push lean away, and one that would fall is marked. */
  private aim(card: CardView, lane: LaneIndex | null): void {
    if (this.drag) {
      if (this.drag.lane === lane) return;
      this.drag.lane = lane;
    }
    for (const piece of this.pieces.values()) {
      piece.el.classList.remove("doomed");
      piece.el.style.removeProperty("--lean");
    }
    LANES.forEach((l) => this.lanes[l].classList.toggle("over", l === lane && card.lanes.includes(l)));
    if (lane === null || !card.lanes.includes(lane)) return;
    const before = this.view.lanes[lane];
    const pushed = pushInto(before as unknown as CardInstance[], card as unknown as CardInstance, "bottom");
    before.forEach((other, cell) => {
      if (!other || pushed.lane[cell]?.uid === other.uid) return;
      const piece = this.pieces.get(other.uid);
      piece?.el.style.setProperty("--lean", `${-this.size.h * 0.09}px`);
      piece?.el.classList.toggle("doomed", pushed.destroyed?.uid === other.uid);
    });
  }

  private select(uid: number | null): void {
    if (this.selected === uid && uid === null) return;
    this.selected = uid;
    const piece = uid === null ? undefined : this.pieces.get(uid);
    for (const other of this.pieces.values()) other.el.classList.toggle("selected", other === piece);
    this.showLanes(piece && !this.busy ? piece.card : null);
    this.inspect(piece ?? null, 0);
    this.settle(180);
  }

  private playSelected(lane: LaneIndex): void {
    const piece = this.selected === null ? undefined : this.pieces.get(this.selected);
    if (!piece || this.busy) return;
    if (piece.card.lanes.includes(lane)) this.playCard(piece, lane);
    else this.write(this.whyNot(piece.card));
  }

  private readonly onKey = (event: KeyboardEvent): void => {
    const piece = this.pieceOf(event.target);
    if (!piece || !piece.el.classList.contains("in-hand")) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      this.select(this.selected === piece.card.uid ? null : piece.card.uid);
      if (this.selected !== null) this.lanes.find((l) => l.tabIndex === 0)?.focus();
    } else if (event.key === "Escape") this.select(null);
  };

  // ---------------------------------------------------------------- reading a card

  private readonly onHover = (event: PointerEvent): void => {
    if (event.pointerType === "mouse" && !this.drag) this.inspect(this.pieceOf(event.target) ?? null, 90);
  };

  /** Shows the whole card next to a small one. */
  private inspect(piece: Piece | null, delay = 0): void {
    clearTimeout(this.inspectTimer);
    piece ??= this.pieces.get(this.selected ?? -1) ?? null;
    if (!piece) return this.inspector.classList.remove("shown");
    this.inspectTimer = window.setTimeout(() => {
      if (this.drag || !piece.el.isConnected) return;
      this.inspector.replaceChildren(el("div", "whole", face(piece.card)));
      const { clientWidth: w, clientHeight: h } = this.root;
      const tall = this.root.dataset.mode === "tall";
      // On a phone it lies over the board, so it stays small while a lane is to be picked.
      const picking = tall && this.selected === piece.card.uid && piece.card.lanes.length > 0;
      const width = Math.min(picking ? 150 : 250, (h - 24) / 1.4, w * 0.6);
      const { x, y } = this.middle(piece);
      const half = (this.size.w * piece.scale) / 2 + 14;
      const inHand = piece.el.classList.contains("in-hand");
      let left = x + half + width < w ? x + half : x - half - width;
      let top = y - width * 0.7;
      if (left < 6 || (inHand && tall)) {
        // No room beside it: above the card, clear of the finger.
        left = x - width / 2;
        top = y - this.size.h * 0.75 - width * 1.4;
      }
      this.inspector.style.setProperty("--fw", `${width}px`);
      this.inspector.style.left = `${clamp(left, 6, w - width - 6)}px`;
      this.inspector.style.top = `${clamp(top, 6, h - width * 1.4 - 6)}px`;
      this.inspector.classList.add("shown");
    }, delay);
  }
}
