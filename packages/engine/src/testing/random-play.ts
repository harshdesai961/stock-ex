// Test helper (not built into dist): plays a whole game with random legal moves and records the
// log, so property tests can check every state along the way.

import { COMPANIES } from '../config/companies.js';
import { DEFAULT_SETTINGS, type GameSettings } from '../config/settings.js';
import { applyAction, applyTimeout } from '../core/apply.js';
import { createGame } from '../core/create.js';
import { getLegalActions, waitingFor } from '../core/legal.js';
import { Rng } from '../core/rng.js';
import type { Action, EngineEvent, EngineResult, GameState, PlayerSetup } from '../core/types.js';
import type { LogEntry } from '../replay.js';

/** A random legal answer for whoever the game waits on, or (1 time in 8) the timer running out. */
export function randomMove(state: GameState, rng: Rng): { entry: LogEntry; result: EngineResult } {
  const waiting = waitingFor(state);
  const id = waiting?.playerIds[rng.int(waiting.playerIds.length)];
  if (id === undefined || rng.int(8) === 0) {
    return { entry: { kind: 'TIMEOUT' }, result: applyTimeout(state, state.version) };
  }
  const legal = getLegalActions(state, id);
  const companies = COMPANIES.map((c) => c.id);
  const anyCompany = () => companies[rng.int(companies.length)] ?? 'C1';
  const lots = (max: number) => rng.int(max / 1_000 + 1) * 1_000;
  let action: Action = { type: 'PASS' };
  switch (legal.kind) {
    case 'TRADE': {
      const companyId = anyCompany();
      const buy = new Map(Object.entries(legal.maxBuy)).get(companyId) ?? 0;
      const sell = new Map(Object.entries(legal.maxSell)).get(companyId) ?? 0;
      const windfall = legal.windfalls[0];
      const pick = rng.int(4);
      if (pick === 0 && buy > 0)
        action = { type: 'BUY', companyId, qty: Math.max(1_000, lots(buy)) };
      if (pick === 1 && sell > 0)
        action = { type: 'SELL', companyId, qty: Math.max(1_000, lots(sell)) };
      if (pick === 2 && windfall?.windfall === 'LOAN_STOCK_MATURED') {
        action = { type: 'PLAY_LOAN_STOCK', cardId: windfall.cardId };
      }
      if (pick === 2 && windfall?.windfall === 'DEBENTURE') {
        action = {
          type: 'PLAY_DEBENTURE',
          cardId: windfall.cardId,
          companyId: windfall.companies[0] ?? 'C1',
        };
      }
      if (pick === 2 && windfall?.windfall === 'RIGHTS_ISSUE') {
        const option = windfall.options[0];
        if (option) {
          action = {
            type: 'PLAY_RIGHTS_ISSUE',
            cardId: windfall.cardId,
            companyId: option.companyId,
            qty: lots(option.maxQty),
          };
        }
      }
      break;
    }
    case 'RIGHTS_OFFER':
      action = { type: 'RIGHTS_OFFER', qty: lots(legal.maxQty) };
      break;
    case 'PRIVILEGES': {
      const choice = legal.choices[0];
      if (!choice) break;
      const cardId = choice.cardIds[rng.int(choice.cardIds.length + 1)] ?? null;
      action = { type: 'PRIVILEGE', companyId: choice.companyId, cardId };
      break;
    }
    case 'SUSPENSION':
      action = { type: 'SUSPEND', companyId: rng.int(2) === 0 ? null : anyCompany() };
      break;
    case 'NONE':
      break;
  }
  return {
    entry: { kind: 'ACTION', playerId: id, action },
    result: applyAction(state, id, action, state.version),
  };
}

export function seatedPlayers(n: number): PlayerSetup[] {
  return [0, 1, 2, 3, 4, 5]
    .slice(0, n)
    .map((seat) => ({ id: `p${seat}`, seat, name: `P${seat}`, isBot: true }));
}

export interface PlayedGame {
  readonly settings: GameSettings;
  readonly players: readonly PlayerSetup[];
  readonly seed: string;
  /** Accepted moves only, in order. */
  readonly log: readonly LogEntry[];
  /** Every event, from GAME_STARTED to GAME_OVER. */
  readonly events: readonly EngineEvent[];
  readonly final: GameState;
}

/**
 * Plays to Game Over. `onState` sees every state, starting with the new game. Every move is built
 * from getLegalActions, so a refusal is a bug and throws.
 */
export function playRandomGame(
  seed: string,
  n: number,
  periods: number,
  onState: (state: GameState) => void = () => undefined,
): PlayedGame {
  const settings = { ...DEFAULT_SETTINGS, periods };
  const players = seatedPlayers(n);
  const created = createGame(settings, players, seed);
  if (!created.ok) throw new Error(created.error.message);
  let state = created.state;
  const events: EngineEvent[] = [...created.events];
  const log: LogEntry[] = [];
  const rng = Rng.fromSeed(seed);
  onState(state);
  for (let step = 0; state.phase.kind !== 'GAME_OVER'; step++) {
    if (step > 2_000) throw new Error('the game did not finish');
    const { entry, result } = randomMove(state, rng);
    if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
    state = result.state;
    events.push(...result.events);
    log.push(entry);
    onState(state);
  }
  return { settings, players, seed, log, events, final: state };
}
