/** What the Activity page and its API say to each other. */
import type { Difficulty } from "../engine/ai";
import type { CardDef, GameEvent, LaneIndex, Seat } from "../engine/types";
import type { GrantResult, OwnedCard } from "../game/player";
import type { Outcome } from "../game/rewards";

/** The person who opened the page. */
export interface ActivityPlayer {
  name: string;
  avatarUrl: string | null;
  /** False for someone who has never used the bot. */
  started: boolean;
  coins: number;
  wins: number;
  losses: number;
  owned: number;
  collectible: number;
  /** Every card they own, by id: its variants, and the one it shows. */
  cards: Record<string, OwnedCard>;
  daily: "ready" | "claimed" | "locked" | "complete";
  /** The player's own cards they would battle with. */
  deck: { def: CardDef; variant: string }[];
  /** How many borrowed guest cards would fill the rest of the deck. */
  borrowed: number;
  /** Who waits for them in the story right now, or null. */
  duel: string | null;
  /** Whether they may start practice battles. */
  practice: boolean;
  /** Whether they may duel other people. Not open to players yet. */
  duels: boolean;
}

export interface CardView {
  uid: number;
  owner: Seat;
  def: CardDef;
  /** What it costs and is worth right now, abilities included. */
  cost: number;
  power: number;
  variant: string;
  /** For a card in hand: the lanes it can be played in now. */
  lanes: LaneIndex[];
}

/** A battle as the player may see it: nothing about the enemy's hand or either deck but their sizes. */
export interface BattleView {
  id: string;
  origin: "practice" | "story" | "duel";
  /** `portrait` names a picture of ours; `avatarUrl` is a person's own. */
  opponent: { name: string; portrait: string | null; avatarUrl: string | null; hand: number; deck: number; power: number };
  me: { hand: CardView[]; deck: number; energy: number; power: number };
  /** `lanes[lane][cell]`; cell 0 is the enemy's edge, cell 2 the player's. */
  lanes: (CardView | null)[][];
  /** The player's share of the meter, out of `total`; `even` is where it started. */
  balance: number;
  total: number;
  even: number;
  turn: number;
  maxTurns: number;
  active: Seat;
  winner: Seat | "draw" | null;
  canReset: boolean;
}

/** One thing that happened, and the battle right after it. Played back in order. */
export interface BattleStep {
  events: GameEvent[];
  view: BattleView;
  /** What the stranger has to say first. */
  say?: string[];
}

export interface BattleReply {
  battle: BattleView;
  steps: BattleStep[];
  /** Set once the battle is over. */
  result: { outcome: Outcome; coins: number } | null;
}

/** The way into duels between people in the same running Activity. */
export interface DuelLobby {
  /** The duel they are in. */
  playing: string | null;
  /** Whether their own challenge is waiting for someone. */
  waiting: boolean;
  challenges: { id: string; name: string; avatarUrl: string | null }[];
  won: number;
  lost: number;
}

export interface DuelReply extends BattleReply {
  /** Goes up with every move; sent back to be told only what came after. */
  version: number;
  /** Milliseconds left in the running turn. */
  left: number;
}

export type DuelRequest =
  | { action: "duel-lobby" | "duel-challenge" | "duel-cancel"; instance: string }
  | { action: "duel-accept"; instance: string; duel: string }
  | { action: "duel-play"; duel: string; since: number; uid: number; lane: LaneIndex }
  | { action: "duel-watch" | "duel-end" | "duel-forfeit"; duel: string; since: number };

export interface Home {
  player: ActivityPlayer;
  battle: BattleView | null;
}

export interface SignIn extends Home {
  /** Proves who is playing on later requests. */
  token: string;
}

export type BattleRequest =
  | { action: "home" }
  | { action: "start"; mode: "story" }
  | { action: "start"; mode: "practice"; difficulty: Difficulty }
  | { action: "play"; battle: string; uid: number; lane: LaneIndex }
  | { action: "end" | "reset" | "forfeit"; battle: string };

/** What a player can do between battles. */
export type ManageRequest =
  | { action: "daily" | "buy-card" }
  | { action: "buy-variant" | "use-variant"; card: string; variant: string }
  | { action: "set-deck"; cards: string[] };

/** A card received from a pack or the shop. */
export interface Granted {
  def: CardDef;
  kind: GrantResult["kind"];
  variant: string;
  /** Gold given instead, when they already had every variant. */
  refund: number;
}

export interface ManageReply {
  player: ActivityPlayer;
  granted: Granted[];
  /** True when the story went on because of this; its next scene is told in the chat. */
  storyMoved: boolean;
}
