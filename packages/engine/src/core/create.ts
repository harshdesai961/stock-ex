// createGame: checks the setup, draws the first starting player and deals period 1.

import {
  COMPANIES,
  SHARES_PER_COMPANY,
  type CompanyConfig,
  type CompanyId,
} from '../config/companies.js';
import { settingsProblem, type GameSettings } from '../config/settings.js';
import { dealPeriod } from './period.js';
import { Rng, SEED_PATTERN } from './rng.js';
import type {
  CompanyState,
  EngineError,
  EngineResult,
  GameState,
  PlayerSetup,
  PlayerState,
} from './types.js';

export const PLAYERS_MIN = 2;
export const PLAYERS_MAX = 6;
const SEAT_MAX = 5;

/** Builds a record with one entry per company, in config order. */
export function perCompany<T>(value: (company: CompanyConfig) => T): Record<CompanyId, T> {
  return Object.fromEntries(COMPANIES.map((c) => [c.id, value(c)])) as Record<CompanyId, T>;
}

function playersProblem(players: readonly PlayerSetup[]): string | null {
  if (players.length < PLAYERS_MIN || players.length > PLAYERS_MAX) {
    return `A game needs ${PLAYERS_MIN} to ${PLAYERS_MAX} players.`;
  }
  for (const p of players) {
    if (typeof p.id !== 'string' || p.id.length === 0) return 'Every player needs an id.';
    if (typeof p.name !== 'string' || p.name.length === 0) return 'Every player needs a name.';
    if (!Number.isInteger(p.seat) || p.seat < 0 || p.seat > SEAT_MAX) {
      return `Seats are 0 to ${SEAT_MAX}.`;
    }
    if (typeof p.isBot !== 'boolean') return 'isBot must be true or false.';
  }
  if (new Set(players.map((p) => p.id)).size !== players.length) return 'Player ids repeat.';
  if (new Set(players.map((p) => p.seat)).size !== players.length)
    return 'Two players share a seat.';
  return null;
}

const fail = (code: EngineError['code'], message: string): EngineResult => ({
  ok: false,
  error: { code, message },
});

export function createGame(
  settings: GameSettings,
  players: readonly PlayerSetup[],
  seed: string,
): EngineResult {
  if (typeof seed !== 'string' || !SEED_PATTERN.test(seed)) {
    return fail('BAD_SEED', 'The seed must be 32 lowercase hex characters.');
  }
  const settingsError = settingsProblem(settings);
  if (settingsError) return fail('BAD_SETTINGS', settingsError);
  const playersError = playersProblem(players);
  if (playersError) return fail('BAD_PLAYERS', playersError);

  const rng = Rng.fromSeed(seed);
  const seated: PlayerState[] = [...players]
    .sort((a, b) => a.seat - b.seat)
    .map(({ id, seat, name, isBot }) => ({
      id,
      seat,
      name,
      isBot,
      cash: settings.startingCash,
      holdings: perCompany(() => 0),
      hand: [],
    }));
  // Period 1's starting player is drawn; later periods rotate clockwise.
  const starter = seated[rng.int(seated.length)];
  if (!starter) throw new Error('No starting player.'); // unreachable: 2 to 6 players
  const startSeat = starter.seat;
  const dealt = dealPeriod(seated, startSeat, 1, rng, settings.houseRules);

  const companies = perCompany<CompanyState>(({ openingPrice }) => ({
    price: openingPrice,
    bank: SHARES_PER_COMPANY,
    insolvent: false,
    history: [openingPrice],
    lastNonZero: openingPrice,
  }));

  const state: GameState = {
    version: 0,
    seq: 0,
    settings,
    seed,
    rng: rng.snapshot(),
    period: 1,
    startSeat,
    players: dealt.players,
    companies,
    phase: { kind: 'TRADING', round: 1, turnSeat: startSeat, turnsTaken: 0 },
  };
  return {
    ok: true,
    state,
    events: [
      {
        type: 'GAME_STARTED',
        players: seated.map(({ id, seat, name, isBot }) => ({ id, seat, name, isBot })),
        settings,
      },
      dealt.event,
    ],
  };
}
