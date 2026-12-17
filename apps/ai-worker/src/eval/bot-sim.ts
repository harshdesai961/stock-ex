import { createHash } from 'node:crypto';
import {
  applyAction,
  applyTimeout,
  BOT_LEVELS,
  chooseAction,
  createGame,
  DEFAULT_SETTINGS,
  projectForPlayer,
  Rng,
  waitingFor,
  type BotLevel,
  type GameSettings,
  type LogEntry,
  type PlayerSetup,
} from '@stock-ex/engine';
import { PERSONAS, redactView } from '@stock-ex/shared';
import { buildBotGraph, decideMove } from '../bot/graph.js';
import type { ChatModel } from '../model/types.js';

// `pnpm ai:sim` (spec 9.5): AI bots against the heuristic bots, in one process, every move
// checked by the engine exactly as the server would. Reports what the done-when asks for.

export type SimLevel = BotLevel | 'llm';
export const SIM_LEVELS: readonly SimLevel[] = [...BOT_LEVELS, 'llm'];

export interface SimGame {
  readonly settings: GameSettings;
  readonly players: readonly PlayerSetup[];
  readonly seed: string;
  readonly log: readonly LogEntry[];
  readonly levels: ReadonlyMap<string, SimLevel>;
  readonly winners: readonly string[];
}

export interface AiSimReport {
  readonly games: number;
  readonly seats: Readonly<Record<string, { seats: number; wins: number }>>;
  readonly llmMoves: number;
  /** Proposals the worker's own check refused (each retried or replaced by Hard). */
  readonly illegalCaught: number;
  /** Moves the engine refused: must be 0 (done-when). */
  readonly illegalReachedEngine: number;
  readonly fallbacks: number;
  readonly modelCalls: number;
  readonly latencyMs: { readonly p50: number; readonly p95: number };
}

const seedFrom = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32);

const percentile = (values: readonly number[], p: number) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
};

export async function runAiSim(options: {
  games: number;
  players: number;
  periods: number;
  bots: readonly SimLevel[];
  model: ChatModel;
  seed?: string;
  onGame?: (game: SimGame) => void;
  now?: () => number;
}): Promise<AiSimReport> {
  const now = options.now ?? Date.now;
  const graph = buildBotGraph(options.model);
  const seats = new Map<SimLevel, { seats: number; wins: number }>();
  const latencies: number[] = [];
  let llmMoves = 0;
  let illegalCaught = 0;
  let illegalReachedEngine = 0;
  let fallbacks = 0;
  let modelCalls = 0;

  for (let game = 0; game < options.games; game++) {
    const seed = seedFrom(`${options.seed ?? 'ai-sim'}:${String(game)}`);
    const levels = new Map<string, SimLevel>();
    const players: PlayerSetup[] = Array.from({ length: options.players }, (_, seat) => {
      const level = options.bots[(seat + game) % options.bots.length] ?? 'hard';
      levels.set(`p${String(seat)}`, level);
      return { id: `p${String(seat)}`, seat, name: `${level} ${String(seat)}`, isBot: true };
    });
    const settings = { ...DEFAULT_SETTINGS, periods: options.periods };
    const created = createGame(settings, players, seed);
    if (!created.ok) throw new Error(created.error.message);
    let state = created.state;
    const log: LogEntry[] = [];
    const rng = new Map(players.map((p) => [p.id, Rng.fromSeed(seedFrom(`${seed}:${p.id}`))]));

    for (let step = 0; state.phase.kind !== 'GAME_OVER'; step++) {
      if (step > 5_000) throw new Error(`game ${seed} did not finish`);
      const id = waitingFor(state)?.playerIds[0];
      const level = id === undefined ? undefined : levels.get(id);
      let action = null;
      if (id !== undefined && level === 'llm') {
        const started = now();
        const view = redactView(projectForPlayer(state, id));
        const persona = PERSONAS[Number(id.slice(1)) % PERSONAS.length] ?? 'cautious';
        const result = await decideMove(graph, view, persona, `SIM${String(game)}`);
        latencies.push(now() - started);
        llmMoves++;
        if (result) {
          action = result.action;
          illegalCaught += result.illegal;
          modelCalls += result.modelCalls;
          if (result.source === 'fallback') fallbacks++;
        }
      } else if (id !== undefined && level && level !== 'llm') {
        const r = rng.get(id);
        action = r ? chooseAction(level, projectForPlayer(state, id), r) : null;
      }
      let result =
        id !== undefined && action ? applyAction(state, id, action, state.version) : null;
      if (result && !result.ok) {
        if (level === 'llm') illegalReachedEngine++;
        result = null;
      }
      if (result?.ok && id !== undefined && action) {
        log.push({ kind: 'ACTION', playerId: id, action });
      } else {
        result = applyTimeout(state, state.version);
        log.push({ kind: 'TIMEOUT' });
      }
      if (!result.ok) throw new Error(`${seed}: timeout refused: ${result.error.code}`);
      state = result.state;
    }
    const winners = state.phase.results.filter((r) => r.placement === 1).map((r) => r.playerId);
    for (const [id, level] of levels) {
      const row = seats.get(level) ?? { seats: 0, wins: 0 };
      seats.set(level, row);
      row.seats++;
      if (winners.includes(id)) row.wins++;
    }
    options.onGame?.({ settings, players, seed, log, levels, winners });
  }
  return {
    games: options.games,
    seats: Object.fromEntries(seats),
    llmMoves,
    illegalCaught,
    illegalReachedEngine,
    fallbacks,
    modelCalls,
    latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
  };
}
