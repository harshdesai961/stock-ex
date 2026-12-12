import type { Action } from '@stock-ex/engine';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import type { decisionActionSchema, tradingActionSchema } from './game.js';
import { gameActionSchema, gameDecisionSchema } from './game.js';

// Compile-time: every parsed move is an engine Action, and every engine Action has a schema.
// If the engine adds or changes an action, this file stops compiling until the schemas follow.
type Parsed = z.infer<typeof tradingActionSchema> | z.infer<typeof decisionActionSchema>;
export const toEngine = (action: Parsed): Action => action;
export const fromEngine = (action: Action): Parsed => action;

const move = (action: unknown) => ({ actionId: 'a1b2c3d4e5', version: 3, action });

describe('move schemas', () => {
  it('accepts each kind of move on its own event only', () => {
    expect(gameActionSchema.safeParse(move({ type: 'PASS' })).success).toBe(true);
    expect(
      gameActionSchema.safeParse(move({ type: 'BUY', companyId: 'C2', qty: 5000 })).success,
    ).toBe(true);
    expect(
      gameActionSchema.safeParse(move({ type: 'PLAY_LOAN_STOCK', cardId: 'WF:LOAN_STOCK:1' }))
        .success,
    ).toBe(true);
    expect(gameActionSchema.safeParse(move({ type: 'RIGHTS_OFFER', qty: 0 })).success).toBe(false);
    expect(
      gameDecisionSchema.safeParse(move({ type: 'PRIVILEGE', companyId: 'C1', cardId: null }))
        .success,
    ).toBe(true);
    expect(gameDecisionSchema.safeParse(move({ type: 'PASS' })).success).toBe(false);
  });

  it('refuses extra fields, so a move can never name the player it is for', () => {
    expect(gameActionSchema.safeParse({ ...move({ type: 'PASS' }), playerId: 'm_x' }).success).toBe(
      false,
    );
    expect(gameActionSchema.safeParse(move({ type: 'PASS', playerId: 'm_x' })).success).toBe(false);
  });

  it('bounds ids, companies and quantities', () => {
    expect(gameActionSchema.safeParse({ ...move({ type: 'PASS' }), actionId: 'x' }).success).toBe(
      false,
    );
    expect(
      gameActionSchema.safeParse(move({ type: 'BUY', companyId: 'C9', qty: 1000 })).success,
    ).toBe(false);
    expect(
      gameActionSchema.safeParse(move({ type: 'SELL', companyId: 'C1', qty: -1000 })).success,
    ).toBe(false);
    expect(
      gameActionSchema.safeParse(move({ type: 'PLAY_LOAN_STOCK', cardId: '<script>' })).success,
    ).toBe(false);
  });
});
