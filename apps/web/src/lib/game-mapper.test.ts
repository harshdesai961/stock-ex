import { describe, expect, it } from 'vitest';
import { toTableView, type TableSource } from './game-mapper';
import { buyC1, newGame, roomView, stateMessage, turnPlayer } from './game-fixtures.test-util';
import type { GameStateMessage } from '@stock-ex/shared';

const NOW = 1_000_000;

function source(message: GameStateMessage, extra: Partial<TableSource> = {}): TableSource {
  return {
    code: 'ABCDE',
    message,
    room: roomView(),
    tape: [],
    lastMoves: {},
    serverNow: NOW,
    startedAt: NOW,
    ...extra,
  };
}

describe('toTableView', () => {
  const { state } = newGame();

  it('shows a player their own hand and everyone’s public facts', () => {
    const table = toTableView(source(stateMessage(state, 'asha')));
    const asha = state.players.find((p) => p.id === 'asha');

    expect(table.youId).toBe('asha');
    expect(table.hand).toEqual(asha?.hand);
    expect(table.phase).toBe('TRADING');
    expect([table.period, table.periods, table.round]).toEqual([1, 5, 1]);
    expect(table.traders.map((t) => t.id)).toEqual(['asha', 'kabir', 'bot-1']);
    expect(table.traders.every((t) => t.cardsInHand === 10)).toBe(true);
    expect(table.traders[0]).toMatchObject({ holdings: {}, netWorthChange: 0, isBot: false });
    expect(table.companies.map((c) => c.id)).toEqual(['C1', 'C2', 'C3', 'C4', 'C5', 'C6']);
    expect(table.companies[0]).toMatchObject({ price: 20, bankShares: 2_00_000, history: [20] });
  });

  it('gives a spectator no hand', () => {
    const table = toTableView(source(stateMessage(state, null)));
    expect(table.youId).toBeNull();
    expect(table.hand).toBeNull();
  });

  it('counts the turn ring down to the server’s deadline', () => {
    const traderId = turnPlayer(state);
    const timer = (ms: number, ids = [traderId]) =>
      stateMessage(state, 'asha', {
        timer: { kind: 'TURN', playerIds: ids, deadline: NOW + ms, totalSeconds: 45 },
      });

    expect(toTableView(source(timer(12_300))).turn).toEqual({
      traderId,
      secondsLeft: 13,
      totalSeconds: 45,
    });
    expect(toTableView(source(timer(-5_000))).turn?.secondsLeft).toBe(0);
    // Several Chairmen deciding at once: no single trader to ring.
    expect(toTableView(source(timer(5_000, ['asha', 'kabir']))).turn).toBeNull();
    expect(toTableView(source(stateMessage(state, 'asha'))).turn).toBeNull();
  });

  it('marks who is offline, who has a bot standing in, and who is watching', () => {
    const message = stateMessage(state, 'asha', {
      control: { asha: 'human', kabir: 'afk', 'bot-1': 'bot' },
    });
    const table = toTableView(
      source(message, { room: roomView(['kabir', 'bot-1'], ['Meera', 'Dev']) }),
    );
    const [asha, kabir, bot] = table.traders;

    expect(asha).toMatchObject({ connected: true, afk: false });
    expect(kabir).toMatchObject({ connected: false, afk: true });
    // A bot never "drops".
    expect(bot).toMatchObject({ connected: true, isBot: true, afk: false });
    expect(table.spectators).toEqual(['Meera', 'Dev']);

    // Before the first room:state nobody is shown offline.
    const early = toTableView(source(message, { room: null }));
    expect(early.traders.every((t) => t.connected)).toBe(true);
    expect(early.spectators).toEqual([]);
  });

  it('shows holdings, the last settlement’s effect, last moves and the game clock', () => {
    const { buyer, state: after } = buyC1(state);
    const message = stateMessage(after, buyer);
    // Pretend the last settlement took Sanjeevani Pharma from ₹15 to ₹20.
    const view = {
      ...message.view,
      companies: {
        ...message.view.companies,
        C1: { ...message.view.companies.C1, history: [15, 20] },
      },
    };
    const table = toTableView(
      source(
        { ...message, view },
        { lastMoves: { [buyer]: 'Bought 1,000 Sanjeevani Pharma @ ₹20' }, serverNow: NOW + 75_900 },
      ),
    );
    const trader = table.traders.find((t) => t.id === buyer);

    expect(trader?.holdings).toEqual({ C1: 1_000 });
    expect(trader?.netWorthChange).toBe(5_000);
    expect(trader?.lastMove).toBe('Bought 1,000 Sanjeevani Pharma @ ₹20');
    expect(table.traders.filter((t) => t.id !== buyer).map((t) => t.lastMove)).toEqual([
      null,
      null,
    ]);
    expect(table.companies[0]?.bankShares).toBe(1_99_000);
    expect(table.gameSeconds).toBe(75);
  });
});
