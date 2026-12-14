import type { Ack, GameAction, GameDecision, GameMoveResult } from '@stock-ex/shared';

// Sends one move at a time, safe to resend (docs/WEB_APP_PLAN.md principle 3). Every move gets
// a random actionId once; a resend after a lost reply carries the same id, and the server
// answers it from its record instead of applying it twice (spec 6, idempotency).

export type MoveEvent = 'game:action' | 'game:decision';
export type Move =
  | { readonly event: 'game:action'; readonly payload: GameAction }
  | { readonly event: 'game:decision'; readonly payload: GameDecision };

/** Sends a move and resolves with the reply; rejects when no reply came (timeout, offline). */
export type Emit = (move: Move) => Promise<Ack<GameMoveResult>>;

/** What happened to a move: sent, refused (with the reason), or waiting to be sent again. */
export type MoveOutcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'waiting'; readonly message: string };

const LOST = 'Connection lost. Your move will be sent again when you’re back.';
const BUSY = 'Your last move is still on its way.';

function randomId(): string {
  return crypto.randomUUID();
}

export class MoveSender {
  private pending: Move | null = null;
  private sending = false;

  constructor(
    private readonly emit: Emit,
    private readonly newId: () => string = randomId,
  ) {}

  /** The move still waiting for a reply, if any. */
  get waiting(): Move | null {
    return this.pending;
  }

  send(event: 'game:action', version: number, action: GameAction['action']): Promise<MoveOutcome>;
  send(
    event: 'game:decision',
    version: number,
    action: GameDecision['action'],
  ): Promise<MoveOutcome>;
  send(
    event: MoveEvent,
    version: number,
    action: GameAction['action'] | GameDecision['action'],
  ): Promise<MoveOutcome> {
    if (this.pending) return Promise.resolve({ kind: 'refused', message: BUSY });
    const payload = { actionId: this.newId(), version, action };
    // The overloads keep each event with its own kind of action.
    this.pending = { event, payload } as Move;
    return this.deliver();
  }

  /** Sends the waiting move again, with the same actionId (after a reconnect). */
  resend(): Promise<MoveOutcome> {
    return this.pending ? this.deliver() : Promise.resolve({ kind: 'done' });
  }

  /** Drops a waiting move, e.g. when the game it belonged to is over. */
  forget(): void {
    this.pending = null;
  }

  private async deliver(): Promise<MoveOutcome> {
    const move = this.pending;
    if (!move || this.sending) return { kind: 'waiting', message: BUSY };
    this.sending = true;
    try {
      const reply = await this.emit(move);
      if (reply.ok) {
        this.pending = null;
        return { kind: 'done' };
      }
      // The server is restarting: the same move goes again once we reconnect.
      if (reply.error.code === 'unavailable') return { kind: 'waiting', message: LOST };
      this.pending = null;
      return { kind: 'refused', message: reply.error.message };
    } catch {
      return { kind: 'waiting', message: LOST };
    } finally {
      this.sending = false;
    }
  }
}
