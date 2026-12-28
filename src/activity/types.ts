/** What the Activity page shows about the person who opened it. Shared by the page and its API. */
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
  /** The player's own cards they would battle with. */
  deck: { name: string; cost: number; power: number }[];
  /** How many borrowed guest cards would fill the rest of the deck. */
  borrowed: number;
}
