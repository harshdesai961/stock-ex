// Bot-vs-bot games in one process. Pure apart from the caller's progress callback: the same
// options always give the same report.

import { BOT_LEVELS, chooseAction, type BotLevel } from '../bots/index.js';
import { COMPANIES, type CompanyId } from '../config/companies.js';
import { DEFAULT_SETTINGS } from '../config/settings.js';
import { applyAction, applyTimeout } from '../core/apply.js';
import { createGame } from '../core/create.js';
import { waitingFor } from '../core/legal.js';
import { Rng } from '../core/rng.js';
import type { EngineEvent, GameState, PlayerResult } from '../core/types.js';
import { projectForPlayer } from '../view/project.js';

export interface SimOptions {
  readonly games: number;
  readonly players: number;
  readonly periods: number;
  /** Assigned round the table, shifted by one seat each game so no level keeps a seat. */
  readonly bots: readonly BotLevel[];
  /** 32 hex characters; every game seed is drawn from it. */
  readonly seed: string;
}

export interface LevelStats {
  readonly seats: number;
  /** Placements of 1, shared ones included. */
  readonly wins: number;
  readonly totalNetWorth: number;
  readonly totalPlacement: number;
}

export interface SimReport {
  readonly options: SimOptions;
  readonly levels: Readonly<Partial<Record<BotLevel, LevelStats>>>;
  /** Hard vs Easy, every pair of seats in the same game: how often Hard finished richer. */
  readonly hardBeatsEasy: { readonly pairs: number; readonly hardAhead: number };
  readonly windfallsPlayed: Readonly<Record<string, number>>;
  readonly finalPrices: Readonly<Record<CompanyId, { min: number; max: number; total: number }>>;
  readonly insolvencies: number;
  /** Moves the engine refused (a bot bug) and games that failed; both should be empty. */
  readonly errors: readonly string[];
}

const hex = (rng: Rng) =>
  Array.from({ length: 4 }, () => rng.nextUint32().toString(16).padStart(8, '0')).join('');

interface GameOutcome {
  readonly results: readonly PlayerResult[];
  readonly levels: ReadonlyMap<string, BotLevel>;
  readonly events: readonly EngineEvent[];
  readonly final: GameState;
  readonly errors: readonly string[];
}

/**
 * One game; a refused bot move is recorded and replaced by the timeout default. Bots draw from
 * `botSeed`, kept apart from the game seed so their choices never correlate with the shuffle.
 */
export function playBotGame(
  seed: string,
  botSeed: string,
  levelsBySeat: readonly BotLevel[],
  players: number,
  periods: number,
  shift = 0,
): GameOutcome {
  const levels = new Map<string, BotLevel>();
  const setup = Array.from({ length: players }, (_, seat) => {
    const level = levelsBySeat[(seat + shift) % levelsBySeat.length] ?? 'easy';
    levels.set(`p${seat}`, level);
    return { id: `p${seat}`, seat, name: `${level} ${seat}`, isBot: true };
  });
  const created = createGame({ ...DEFAULT_SETTINGS, periods }, setup, seed);
  if (!created.ok) throw new Error(created.error.message);
  let state = created.state;
  const events: EngineEvent[] = [...created.events];
  const errors: string[] = [];
  const bots = Rng.fromSeed(botSeed);
  const botRng = new Map(setup.map((p) => [p.id, Rng.fromSeed(hex(bots))]));

  for (let step = 0; state.phase.kind !== 'GAME_OVER'; step++) {
    if (step > 5_000) throw new Error(`game ${seed} did not finish`);
    const id = waitingFor(state)?.playerIds[0];
    const level = id === undefined ? undefined : levels.get(id);
    const rng = id === undefined ? undefined : botRng.get(id);
    const action =
      id !== undefined && level && rng
        ? chooseAction(level, projectForPlayer(state, id), rng)
        : null;
    let result =
      id !== undefined && action
        ? applyAction(state, id, action, state.version)
        : applyTimeout(state, state.version);
    if (!result.ok) {
      errors.push(`${seed} ${level ?? '?'} ${JSON.stringify(action)}: ${result.error.code}`);
      result = applyTimeout(state, state.version);
      if (!result.ok) throw new Error(`${seed}: timeout refused: ${result.error.code}`);
    }
    state = result.state;
    events.push(...result.events);
  }
  return { results: state.phase.results, levels, events, final: state, errors };
}

export function runSimulation(
  options: SimOptions,
  onGame: (done: number) => void = () => undefined,
): SimReport {
  const master = Rng.fromSeed(options.seed);
  const levels = new Map<BotLevel, LevelStats>();
  const windfalls = new Map<string, number>();
  const prices = new Map(COMPANIES.map((c) => [c.id, { min: Infinity, max: 0, total: 0 }]));
  const hardBeatsEasy = { pairs: 0, hardAhead: 0 };
  const errors: string[] = [];
  let insolvencies = 0;

  for (let g = 0; g < options.games; g++) {
    const seed = hex(master);
    const botSeed = hex(master);
    let game: GameOutcome;
    try {
      game = playBotGame(seed, botSeed, options.bots, options.players, options.periods, g);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
      continue;
    }
    errors.push(...game.errors);
    const levelOf = (r: PlayerResult) => game.levels.get(r.playerId) ?? 'easy';
    for (const r of game.results) {
      const s = levels.get(levelOf(r)) ?? {
        seats: 0,
        wins: 0,
        totalNetWorth: 0,
        totalPlacement: 0,
      };
      levels.set(levelOf(r), {
        seats: s.seats + 1,
        wins: s.wins + (r.placement === 1 ? 1 : 0),
        totalNetWorth: s.totalNetWorth + r.netWorth,
        totalPlacement: s.totalPlacement + r.placement,
      });
    }
    for (const hard of game.results.filter((r) => levelOf(r) === 'hard')) {
      for (const easy of game.results.filter((r) => levelOf(r) === 'easy')) {
        hardBeatsEasy.pairs += 1;
        if (hard.netWorth > easy.netWorth) hardBeatsEasy.hardAhead += 1;
      }
    }
    for (const e of game.events) {
      if (e.type === 'WINDFALL_PLAYED')
        windfalls.set(e.windfall, (windfalls.get(e.windfall) ?? 0) + 1);
      if (e.type === 'INSOLVENCY_CHANGED' && e.insolvent) insolvencies += 1;
    }
    for (const c of COMPANIES) {
      const p = prices.get(c.id);
      const final = new Map(Object.entries(game.final.companies)).get(c.id)?.price ?? 0;
      if (p)
        prices.set(c.id, {
          min: Math.min(p.min, final),
          max: Math.max(p.max, final),
          total: p.total + final,
        });
    }
    onGame(g + 1);
  }

  return {
    options,
    levels: Object.fromEntries(
      BOT_LEVELS.flatMap((l) => {
        const s = levels.get(l);
        return s ? [[l, s]] : [];
      }),
    ),
    hardBeatsEasy,
    windfallsPlayed: Object.fromEntries(windfalls),
    finalPrices: Object.fromEntries(prices) as SimReport['finalPrices'],
    insolvencies,
    errors,
  };
}
