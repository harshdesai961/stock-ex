import { DECK, type EngineEvent } from '@stock-ex/engine';
import { describe, expect, it } from 'vitest';
import { buyC1, eventsMessage, newGame, roomView, stateMessage } from './game-fixtures.test-util';
import { createGameStore, TAPE_LIMIT, tableViewOf } from './game-store';
import { describeEvent } from './game-tape';

const NOW = 5_000_000;

function setup() {
  let clock = NOW;
  const store = createGameStore(() => clock);
  return {
    store,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe('game store', () => {
  const game = newGame();
  const bought = buyC1(game.state);

  it('keeps the newest state, and equal versions for control changes', () => {
    const { store } = setup();
    store.getState().receiveState(stateMessage(bought.state, 'asha'));
    store.getState().receiveState(stateMessage(game.state, 'asha'));
    expect(store.getState().message?.view.version).toBe(bought.state.version);

    const afk = stateMessage(bought.state, 'asha', {
      control: { asha: 'human', kabir: 'afk', 'bot-1': 'bot' },
    });
    store.getState().receiveState(afk);
    expect(store.getState().message?.control.kabir).toBe('afk');
    expect(store.getState().startedAt).toBe(NOW);
  });

  it('writes the tape newest first, once per batch, with each trader’s last move', () => {
    const { store, advance } = setup();
    // The opening batch arrives with GAME_STARTED, which carries the names.
    store.getState().receiveEvents(eventsMessage(game.events, null, game.state.version, 'asha'));
    store.getState().receiveState(stateMessage(game.state, 'asha'));
    advance(42_000);
    const batch = eventsMessage(bought.events, game.state.version, bought.state.version, 'asha');
    store.getState().receiveEvents(batch);
    store.getState().receiveEvents(batch);

    const { tape, lastMoves } = store.getState();
    const name =
      bought.buyer === 'asha' ? 'Asha' : bought.buyer === 'kabir' ? 'Kabir' : 'Medium bot';
    expect(tape.map((e) => e.text)).toEqual([
      `${name} bought 1,000 Sanjeevani Pharma @ ₹20`,
      'Period 1 dealt: 10 cards each',
      'The market opened with 3 traders',
    ]);
    expect(tape[0]?.atSeconds).toBe(42);
    expect(tape[0]?.tone).toBe('up');
    expect(new Set(tape.map((e) => e.id)).size).toBe(tape.length);
    expect(new Map(Object.entries(lastMoves)).get(bought.buyer)).toBe(
      'Bought 1,000 Sanjeevani Pharma @ ₹20',
    );
  });

  it('keeps at most TAPE_LIMIT lines', () => {
    const { store } = setup();
    const many: EngineEvent[] = Array.from({ length: TAPE_LIMIT + 20 }, () => ({
      type: 'PASSED',
      playerId: 'asha',
      timedOut: false,
    }));
    store.getState().receiveEvents({ fromVersion: 0, toVersion: 1, events: many });
    expect(store.getState().tape).toHaveLength(TAPE_LIMIT);
  });

  it('puts headlines on the tape, the model’s replacing the templates in place', () => {
    const { store, advance } = setup();
    store.getState().receiveState(stateMessage(game.state, 'asha'));
    const template = { companyId: 'C6' as const, text: 'Vidya Infotech soars (+38%)' };
    const second = { companyId: 'C1' as const, text: 'Sanjeevani Pharma slips (−25%)' };
    store.getState().receiveHeadlines({ period: 1, items: [template, second], source: 'template' });
    advance(3_000);
    store.getState().receiveThought({ playerId: 'bot-1', version: 9, thought: 'Buying the dip.' });
    store.getState().receiveHeadlines({
      period: 1,
      items: [
        { companyId: 'C6', text: 'Vidya Infotech rides the cloud' },
        { companyId: 'C1', text: 'Sanjeevani Pharma catches a cold' },
      ],
      source: 'model',
    });
    expect(store.getState().tape.map((e) => [e.text, e.atSeconds])).toEqual([
      ['Medium bot: “Buying the dip.”', 3],
      ['Headline: Vidya Infotech rides the cloud', 0],
      ['Headline: Sanjeevani Pharma catches a cold', 0],
    ]);
    // The same thought twice (a resend) is one line.
    store.getState().receiveThought({ playerId: 'bot-1', version: 9, thought: 'Buying the dip.' });
    expect(store.getState().tape).toHaveLength(3);
  });

  it('draws the table on the server’s clock', () => {
    const { store } = setup();
    expect(tableViewOf(store.getState(), 'ABCDE', null)).toBeNull();

    store.getState().receiveState(
      stateMessage(game.state, 'asha', {
        timer: { kind: 'TURN', playerIds: ['asha'], deadline: NOW + 30_000, totalSeconds: 45 },
      }),
    );
    // This computer's clock is 10 s behind the server's.
    store.getState().setOffset(10_000);
    const table = tableViewOf(store.getState(), 'ABCDE', roomView());
    expect(table?.turn?.secondsLeft).toBe(20);
    expect(table?.code).toBe('ABCDE');
  });
});

describe('describeEvent', () => {
  const nameOf = (id: string) => (id === 'asha' ? 'Asha' : 'Kabir');

  it('describes timeouts, withdrawals, settlements, currency and the winners', () => {
    const minus = DECK.find((c) => c.kind === 'price' && c.companyId === 'C2' && c.value === -10);
    if (!minus) throw new Error('No −10 Kuber Bank card');
    const texts = (event: EngineEvent) => describeEvent(event, nameOf).map((l) => l.text);

    expect(texts({ type: 'PASSED', playerId: 'asha', timedOut: true })).toEqual([
      'Asha ran out of time and passed',
    ]);
    expect(
      texts({
        type: 'CARD_WITHDRAWN',
        companyId: 'C2',
        playerId: 'kabir',
        role: 'CHAIRMAN',
        cardId: minus.id,
        fromPlayerId: 'asha',
        timedOut: false,
      }),
    ).toEqual(['Kabir, Chairman of Kuber Bank, withdrew a −10 card']);
    expect(
      texts({
        type: 'PRICES_SETTLED',
        changes: [
          { companyId: 'C1', from: 20, to: 35, movement: 15, frozen: false },
          { companyId: 'C3', from: 40, to: 40, movement: 0, frozen: true },
        ],
      }),
    ).toEqual(['Sanjeevani Pharma ▲ ₹20 → ₹35']);
    expect(texts({ type: 'CURRENCY_APPLIED', net: 0, percent: 0, adjustments: {} })).toEqual([
      'The currency cards cancelled out',
    ]);
    expect(
      texts({
        type: 'MOVEMENTS_COMPUTED',
        movements: { C1: 0, C2: 0, C3: 0, C4: 0, C5: 0, C6: 0 },
      }),
    ).toEqual([]);
    const result = (playerId: string, placement: number) => ({
      playerId,
      placement,
      cash: 0,
      holdingsValue: { C1: 0, C2: 0, C3: 0, C4: 0, C5: 0, C6: 0 },
      netWorth: 0,
    });
    expect(
      texts({ type: 'GAME_OVER', results: [result('asha', 1), result('kabir', 1)], seed: 'x' }),
    ).toEqual(['Game over: Asha and Kabir won']);
  });
});
