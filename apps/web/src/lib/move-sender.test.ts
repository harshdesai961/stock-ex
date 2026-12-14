import type { Ack, GameMoveResult } from '@stock-ex/shared';
import { describe, expect, it } from 'vitest';
import { MoveSender, type Move } from './move-sender';

const OK: Ack<GameMoveResult> = { ok: true, data: { version: 8 } };

function sender(replies: (() => Promise<Ack<GameMoveResult>>)[]) {
  const sent: Move[] = [];
  let ids = 0;
  const moves = new MoveSender(
    (move) => {
      sent.push(move);
      const next = replies.shift();
      return next ? next() : Promise.reject(new Error('no reply'));
    },
    () => `action-${String((ids += 1))}`,
  );
  return { moves, sent };
}

describe('MoveSender', () => {
  it('sends a move once and forgets it when the server accepts it', async () => {
    const { moves, sent } = sender([() => Promise.resolve(OK)]);
    expect(await moves.send('game:action', 7, { type: 'PASS' })).toEqual({ kind: 'done' });
    expect(sent).toEqual([
      {
        event: 'game:action',
        payload: { actionId: 'action-1', version: 7, action: { type: 'PASS' } },
      },
    ]);
    expect(moves.waiting).toBeNull();
  });

  it('resends a move whose reply was lost with the same actionId', async () => {
    const { moves, sent } = sender([
      () => Promise.reject(new Error('operation has timed out')),
      () => Promise.resolve(OK),
    ]);
    const first = await moves.send('game:action', 7, { type: 'BUY', companyId: 'C1', qty: 1000 });
    expect(first.kind).toBe('waiting');
    expect(moves.waiting).not.toBeNull();

    expect(await moves.resend()).toEqual({ kind: 'done' });
    expect(sent.map((m) => m.payload.actionId)).toEqual(['action-1', 'action-1']);
    expect(moves.waiting).toBeNull();
  });

  it('keeps the move while the server is restarting, and refuses a second one meanwhile', async () => {
    const { moves, sent } = sender([
      () => Promise.resolve({ ok: false, error: { code: 'unavailable', message: 'Restarting.' } }),
    ]);
    expect((await moves.send('game:action', 7, { type: 'PASS' })).kind).toBe('waiting');
    const second = await moves.send('game:decision', 7, { type: 'RIGHTS_OFFER', qty: 0 });
    expect(second).toEqual({ kind: 'refused', message: 'Your last move is still on its way.' });
    expect(sent).toHaveLength(1);
  });

  it('passes a refusal on and lets the next move go', async () => {
    const { moves } = sender([
      () =>
        Promise.resolve({
          ok: false,
          error: { code: 'conflict', message: 'Not your turn.', engineCode: 'NOT_YOUR_TURN' },
        }),
      () => Promise.resolve(OK),
    ]);
    expect(await moves.send('game:action', 7, { type: 'PASS' })).toEqual({
      kind: 'refused',
      message: 'Not your turn.',
    });
    expect((await moves.send('game:action', 8, { type: 'PASS' })).kind).toBe('done');
  });
});
