import { describe, expect, it } from 'vitest';
import type { CompanyId } from '../config/companies.js';
import { DEFAULT_SETTINGS } from '../config/settings.js';
import { createGame } from '../core/create.js';
import { cardById, type Card } from '../core/deck.js';
import { waitingFor } from '../core/legal.js';
import { Rng } from '../core/rng.js';
import { playerById, withHolding, withPlayer } from '../core/state.js';
import type { GameState, Phase, PlayerState } from '../core/types.js';
import { seatedPlayers } from '../testing/random-play.js';
import { projectForPlayer } from '../view/project.js';
import { BOT_LEVELS, chooseAction, type BotLevel } from './index.js';

const SEED = '0123456789abcdef0123456789abcdef';
const rng = () => Rng.fromSeed(SEED);

function cards(...ids: string[]): Card[] {
  return ids.map((id) => {
    const card = cardById(id);
    if (!card) throw new Error(`no card ${id}`);
    return card;
  });
}

/** A new 3-player game; returns it with the id of the player whose turn it is. */
function game(): { state: GameState; turn: string } {
  const created = createGame(DEFAULT_SETTINGS, seatedPlayers(3), SEED);
  if (!created.ok) throw new Error(created.error.message);
  const turn = waitingFor(created.state)?.playerIds[0];
  if (turn === undefined) throw new Error('nobody to move');
  return { state: created.state, turn };
}

function edit(
  state: GameState,
  id: string,
  hand: Card[],
  holdings: Partial<Record<CompanyId, number>> = {},
): GameState {
  const player = playerById(state, id);
  if (!player) throw new Error(`no player ${id}`);
  const held = Object.entries(holdings).reduce<PlayerState>(
    (p, [companyId, qty]) => withHolding(p, companyId as CompanyId, qty),
    { ...player, hand },
  );
  return withPlayer(state, held);
}

const act = (level: BotLevel, state: GameState, id: string) =>
  chooseAction(level, projectForPlayer(state, id), rng());

describe('every level', () => {
  it('has nothing to do when it is not its move', () => {
    const { state, turn } = game();
    const other = state.players.find((p) => p.id !== turn)?.id ?? '';
    for (const level of BOT_LEVELS) expect(act(level, state, other)).toBeNull();
  });

  it('repeats exactly with the same view and generator', () => {
    const { state, turn } = game();
    for (const level of BOT_LEVELS)
      expect(act(level, state, turn)).toEqual(act(level, state, turn));
  });
});

describe('Medium and Hard', () => {
  it('buy as much as they can of what their cards favour', () => {
    const { state, turn } = game();
    const s = edit(state, turn, cards('C6:+30:1', 'C6:+25:1'));
    for (const level of ['medium', 'hard'] as const) {
      expect(act(level, s, turn)).toMatchObject({ type: 'BUY', companyId: 'C6' });
    }
  });

  it('sell a holding their cards say will fall', () => {
    const { state, turn } = game();
    const s = edit(state, turn, cards('C1:-10:1', 'C1:-5:1'), { C1: 20_000 });
    for (const level of ['medium', 'hard'] as const) {
      expect(act(level, s, turn)).toEqual({ type: 'SELL', companyId: 'C1', qty: 20_000 });
    }
  });

  it('cash a Loan Stock card first', () => {
    const { state, turn } = game();
    const s = edit(state, turn, cards('WF:LOAN_STOCK_MATURED:1', 'C6:+30:1'));
    expect(act('medium', s, turn)).toEqual({
      type: 'PLAY_LOAN_STOCK',
      cardId: 'WF:LOAN_STOCK_MATURED:1',
    });
  });

  it('withdraw the most negative card they are offered', () => {
    const { state, turn } = game();
    const phase: Phase = {
      kind: 'PRIVILEGES',
      step: 'DIRECTORS',
      pending: [
        { companyId: 'C4', playerId: turn, role: 'DIRECTOR', options: ['C4:-5:1', 'C4:-20:1'] },
      ],
      withdrawn: [],
    };
    const s = { ...edit(state, turn, cards('C4:-5:1', 'C4:-20:1'), { C4: 60_000 }), phase };
    for (const level of ['medium', 'hard'] as const) {
      expect(act(level, s, turn)).toEqual({
        type: 'PRIVILEGE',
        companyId: 'C4',
        cardId: 'C4:-20:1',
      });
    }
  });

  it('freeze the company about to cost them most with Share Suspended', () => {
    const { state, turn } = game();
    const other = state.players.find((p) => p.id !== turn)?.id ?? '';
    const phase: Phase = {
      kind: 'SUSPENSIONS',
      queue: [{ playerId: turn, cardId: 'WF:SHARE_SUSPENDED:1' }],
      frozen: [],
    };
    let s = edit(state, turn, cards('WF:SHARE_SUSPENDED:1'), { C5: 50_000 });
    s = { ...edit(s, other, cards('C5:-25:1', 'C5:-20:1')), phase };
    for (const level of ['medium', 'hard'] as const) {
      expect(act(level, s, turn)).toEqual({ type: 'SUSPEND', companyId: 'C5' });
    }
  });
});
