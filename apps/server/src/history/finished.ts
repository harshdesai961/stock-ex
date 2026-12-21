import { replay, RULES_VERSION, type PlayerSetup } from '@stock-ex/engine';
import {
  anonymousName,
  savedSettingsSchema,
  type FinishedGame,
  type FinishedSeat,
} from '@stock-ex/shared';
import type { GameSnapshot } from '../game/game-store.js';
import type { RoomState } from '../rooms/room-rules.js';

// Pure helpers for saving finished games (docs/PERSISTENCE_PLAN.md 5.1): what goes into the
// record, and the check that its move log replays to the same results (P6).

/**
 * The record of a game that just reached Game Over, or null when no account holder had a seat
 * (P1) or the game isn't over. Guests keep only their seat number: their nicknames stay out.
 */
export function finishedRecord(
  room: RoomState,
  snapshot: GameSnapshot,
  finishedAt: number,
): FinishedGame | null {
  const { state } = snapshot;
  if (state.phase.kind !== 'GAME_OVER') return null;
  const results = new Map(state.phase.results.map((r) => [r.playerId, r]));
  const seats: FinishedSeat[] = [];
  for (const player of state.players) {
    const result = results.get(player.id);
    const member = room.members.find((m) => m.memberId === player.id);
    if (!result) return null;
    const kind = player.isBot ? 'bot' : member?.kind === 'user' ? 'account' : 'guest';
    seats.push({
      seat: player.seat,
      playerId: player.id,
      kind,
      userId: kind === 'account' && member ? member.identityId : null,
      botName: kind === 'bot' ? player.name.slice(0, 20) : null,
      botLevel: kind === 'bot' ? (member?.botLevel ?? null) : null,
      finalCash: result.cash,
      finalNetWorth: result.netWorth,
      placement: result.placement,
    });
  }
  if (!seats.some((s) => s.kind === 'account')) return null;
  const settings = savedSettingsSchema.parse(state.settings);
  return {
    gameId: snapshot.gameId,
    roomCode: room.code,
    settings,
    seed: state.seed,
    rulesVersion: RULES_VERSION,
    startedAt: snapshot.startedAt ?? finishedAt,
    finishedAt,
    seats: seats.sort((a, b) => a.seat - b.seat),
    log: [...snapshot.log],
  };
}

/** The engine setup for replaying a saved game; names don't affect the rules. */
export function replaySetup(seats: readonly FinishedSeat[]): PlayerSetup[] {
  return seats.map((s) => ({
    id: s.playerId,
    seat: s.seat,
    name: s.kind === 'bot' ? (s.botName ?? 'Bot') : anonymousName(s.kind, s.seat),
    isBot: s.kind === 'bot',
  }));
}

/**
 * Replays the record's log and checks it ends in Game Over with exactly the recorded results
 * (P6). A record that fails is not saved: it was tampered with or the engine changed.
 */
export function replayMatches(game: FinishedGame): boolean {
  const result = replay(game.settings, replaySetup(game.seats), game.seed, game.log);
  if (!result.ok || result.state.phase.kind !== 'GAME_OVER') return false;
  const results = result.state.phase.results;
  if (results.length !== game.seats.length) return false;
  return game.seats.every((seat) => {
    const r = results.find((x) => x.playerId === seat.playerId);
    return (
      r?.cash === seat.finalCash &&
      r.netWorth === seat.finalNetWorth &&
      r.placement === seat.placement
    );
  });
}
