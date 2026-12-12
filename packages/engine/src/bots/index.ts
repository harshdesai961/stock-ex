// Heuristic bots (spec section 9.1). Every bot is a pure function of its own projection and its
// own seeded generator, so a simulation repeats exactly and a bot can never see hidden cards.
// The M6 LLM bot implements the same contract, with Hard as its fallback.

import type { Rng } from '../core/rng.js';
import type { Action } from '../core/types.js';
import type { PlayerView } from '../view/types.js';
import { easyAction } from './easy.js';
import { strategistAction } from './strategist.js';

export const BOT_LEVELS = ['easy', 'medium', 'hard'] as const;
export type BotLevel = (typeof BOT_LEVELS)[number];

/** The bot's move, or null when the view has nothing for it to do. */
export function chooseAction(level: BotLevel, view: PlayerView, rng: Rng): Action | null {
  switch (level) {
    case 'easy':
      return easyAction(view, rng);
    case 'medium':
      return strategistAction(view, { hard: false });
    case 'hard':
      return strategistAction(view, { hard: true });
  }
}

export { expectedMovements, revealedMovements, worthChange } from './analysis.js';
