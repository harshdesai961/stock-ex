import { COMPANIES, type CompanyId, type PlayerView, type SeatView } from '@stock-ex/engine';
import type { GameStateMessage, RoomView } from '@stock-ex/shared';
import type { CompanyView, TableView, TapeEntry, TraderView, TurnClock } from './table-view';

// The one place the server's game state becomes what the table draws (docs/WEB_APP_PLAN.md,
// principle 4). Pure: the same inputs always give the same table, so it is tested without React.

export interface TableSource {
  readonly code: string;
  readonly message: GameStateMessage;
  /** The room, for who is online and who is watching; null before the first `room:state`. */
  readonly room: RoomView | null;
  /** Newest first. */
  readonly tape: readonly TapeEntry[];
  /** Each trader's last move, by player id. */
  readonly lastMoves: Readonly<Record<string, string>>;
  /** Now and when this tab first saw the game, both on the server's clock (epoch ms). */
  readonly serverNow: number;
  readonly startedAt: number;
}

/** Players are seated members, so a player id is the member id the room lists. */
function connectedIds(room: RoomView | null): ReadonlySet<string> | null {
  if (!room) return null;
  return new Set(room.seats.flatMap((m) => (m?.connected ? [m.memberId] : [])));
}

function holdingsOf(seat: SeatView): Partial<Record<CompanyId, number>> {
  return Object.fromEntries(Object.entries(seat.holdings).filter(([, qty]) => qty > 0));
}

/** What the last settlement's price moves did to the shares held now. */
function settlementChange(seat: SeatView, view: PlayerView): number {
  const held = new Map(Object.entries(seat.holdings));
  return Object.values(view.companies).reduce((sum, { id, price, history }) => {
    const before = history.at(-2) ?? price;
    return sum + (held.get(id) ?? 0) * (price - before);
  }, 0);
}

function turnOf(source: TableSource): TurnClock | null {
  const { timer } = source.message;
  // The ring follows one trader; a wait on several (Chairmen deciding at once) shows no ring.
  const traderId = timer?.playerIds.length === 1 ? timer.playerIds[0] : undefined;
  if (!timer || traderId === undefined) return null;
  return {
    traderId,
    secondsLeft: Math.max(0, Math.ceil((timer.deadline - source.serverNow) / 1000)),
    totalSeconds: Math.max(1, Math.round(timer.totalSeconds)),
  };
}

function roundOf(view: PlayerView): number {
  const { phase } = view;
  if (phase.kind === 'TRADING') return phase.round;
  if (phase.kind === 'RIGHTS_ISSUE_OFFERS') return phase.resume.round;
  return 3;
}

export function toTableView(source: TableSource): TableView {
  const { view, control } = source.message;
  const online = connectedIds(source.room);
  const controlOf = new Map(Object.entries(control));
  const lastMoves = new Map(Object.entries(source.lastMoves));

  const traders: TraderView[] = view.players.map((seat) => ({
    id: seat.id,
    name: seat.name,
    seat: seat.seat,
    cash: seat.cash,
    netWorth: seat.netWorth,
    netWorthChange: settlementChange(seat, view),
    holdings: holdingsOf(seat),
    cardsInHand: seat.handSize,
    lastMove: lastMoves.get(seat.id) ?? null,
    connected: seat.isBot || online === null || online.has(seat.id),
    isBot: seat.isBot,
    afk: controlOf.get(seat.id) === 'afk',
  }));

  // In the board's fixed order, whatever order the message's keys arrived in.
  const byId = new Map(Object.values(view.companies).map((c) => [c.id, c]));
  const companies: CompanyView[] = COMPANIES.flatMap(({ id }) => {
    const company = byId.get(id);
    if (!company) return [];
    return [
      {
        id,
        price: company.price,
        history: company.history,
        bankShares: company.bank,
        chairmanId: company.chairmanId,
        directorId: company.directorId,
      },
    ];
  });

  const you = view.players.find((p) => p.id === view.viewerId);

  return {
    code: source.code,
    period: view.period,
    periods: view.settings.periods,
    round: roundOf(view),
    phase: view.phase.kind,
    turn: turnOf(source),
    traders,
    companies,
    youId: view.viewerId,
    hand: view.viewerId === null ? null : [...(you?.hand ?? [])],
    tape: source.tape,
    gameSeconds: Math.max(0, Math.floor((source.serverNow - source.startedAt) / 1000)),
    spectators: source.room?.spectators.map((s) => s.name) ?? [],
  };
}
