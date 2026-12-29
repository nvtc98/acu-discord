/**
 * A battle seen from the other side of the table. The page (and all that words a battle for it) takes
 * the viewer to sit at the bottom, so whoever sits at the top is given the mirrored battle.
 */
import {
  CELLS,
  opponentOf,
  type CardInstance,
  type GameEvent,
  type GameState,
  type Seat,
} from "../engine/types";

const flipCard = (card: CardInstance): CardInstance => ({ ...card, owner: opponentOf(card.owner) });
const flipCell = (cell: number): number => CELLS - 1 - cell;
const flipWinner = (winner: Seat | "draw"): Seat | "draw" => (winner === "draw" ? winner : opponentOf(winner));

export function mirrorState(state: GameState): GameState {
  const { bottom, top } = state.players;
  const player = (p: typeof bottom) => ({ ...p, hand: p.hand.map(flipCard) });
  return {
    ...state,
    lanes: state.lanes.map((cells) => cells.map((c) => c && flipCard(c)).reverse()),
    players: { bottom: player(top), top: player(bottom) },
    first: opponentOf(state.first),
    active: opponentOf(state.active),
    bottomStartHP: state.topStartHP,
    topStartHP: state.bottomStartHP,
    balance: state.bottomStartHP + state.topStartHP - state.balance,
    winner: state.winner && flipWinner(state.winner),
  };
}

/** `total` is what both sides' HP add up to. */
export function mirrorEvent(event: GameEvent, total: number): GameEvent {
  switch (event.type) {
    case "tide_shifted":
      // `0 -` and not a minus sign, which would make a -0 of nothing.
      return { ...event, delta: 0 - event.delta, rawDelta: 0 - event.rawDelta, balance: total - event.balance };
    case "game_over":
      return { ...event, winner: flipWinner(event.winner) };
    case "played":
      return {
        ...event,
        seat: opponentOf(event.seat),
        destroyed: event.destroyed && { ...event.destroyed, owner: opponentOf(event.destroyed.owner) },
      };
    case "moved":
      return {
        ...event,
        seat: opponentOf(event.seat),
        from: { ...event.from, cell: flipCell(event.from.cell) },
        to: { ...event.to, cell: flipCell(event.to.cell) },
      };
    case "cloned":
      return { ...event, seat: opponentOf(event.seat), cell: flipCell(event.cell) };
    default:
      return { ...event, seat: opponentOf(event.seat) };
  }
}
