import { LOT_SIZE, type Action, type PlayerView } from '@stock-ex/engine';

// The `validate` step (spec 9.2): is a proposed action in the view's legal set? The engine
// checks the move again on the server; this catches a bad proposal early, so the model can
// retry once with the reason instead of losing the turn.

const lots = (qty: number, min: number, max: number): string | null =>
  !Number.isInteger(qty) || qty % LOT_SIZE !== 0
    ? `quantity must be a multiple of ${String(LOT_SIZE)}`
    : qty < min || qty > max
      ? `quantity must be between ${String(min)} and ${String(max)}`
      : null;

/** null when `action` is legal in `view`, else why not (shown to the model on its retry). */
export function checkProposal(view: PlayerView, action: Action): string | null {
  const legal = view.legal;
  switch (legal.kind) {
    case 'NONE':
      return 'it is not your move';
    case 'TRADE':
      switch (action.type) {
        case 'PASS':
          return null;
        case 'BUY':
          return lots(action.qty, LOT_SIZE, legal.maxBuy[action.companyId]);
        case 'SELL':
          return lots(action.qty, LOT_SIZE, legal.maxSell[action.companyId]);
        case 'PLAY_LOAN_STOCK':
          return legal.windfalls.some(
            (w) => w.windfall === 'LOAN_STOCK_MATURED' && w.cardId === action.cardId,
          )
            ? null
            : 'you cannot play that Loan Stock card';
        case 'PLAY_DEBENTURE':
          return legal.windfalls.some(
            (w) =>
              w.windfall === 'DEBENTURE' &&
              w.cardId === action.cardId &&
              w.companies.includes(action.companyId),
          )
            ? null
            : 'you cannot play that Debenture on that company';
        case 'PLAY_RIGHTS_ISSUE': {
          const card = legal.windfalls.find(
            (w) => w.windfall === 'RIGHTS_ISSUE' && w.cardId === action.cardId,
          );
          const option =
            card?.windfall === 'RIGHTS_ISSUE'
              ? card.options.find((o) => o.companyId === action.companyId)
              : undefined;
          return option
            ? lots(action.qty, 0, option.maxQty)
            : 'you cannot play that Rights Issue on that company';
        }
        default:
          return 'during trading you may buy, sell, pass or play a windfall';
      }
    case 'RIGHTS_OFFER':
      return action.type === 'RIGHTS_OFFER'
        ? lots(action.qty, 0, legal.maxQty)
        : 'answer the Rights Issue offer with RIGHTS_OFFER';
    case 'SUSPENSION':
      return action.type === 'SUSPEND' ? null : 'answer with SUSPEND';
    case 'PRIVILEGES': {
      if (action.type !== 'PRIVILEGE') return 'answer with PRIVILEGE';
      const choice = legal.choices.find((c) => c.companyId === action.companyId);
      if (!choice) return 'you hold no privilege in that company';
      return action.cardId === null || choice.cardIds.includes(action.cardId)
        ? null
        : 'you cannot withdraw that card';
    }
  }
}
