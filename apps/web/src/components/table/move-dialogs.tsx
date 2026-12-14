'use client';

import {
  cardById,
  COMPANIES,
  LOT_SIZE,
  type CompanyId,
  type LegalActions,
  type PlayableWindfall,
} from '@stock-ex/engine';
import { formatNumber, type GameAction, type GameDecision } from '@stock-ex/shared';
import { useId, useState, type ReactNode } from 'react';
import { companyConfig } from '@/lib/table-view';
import { TableDialog } from './table-dialog';

// Playing a windfall card, and the interrupt decisions (spec 10): a Rights Issue offer, a
// Chairman's or Director's withdrawal, Share Suspended. Every choice offered comes from the
// server's legal actions; each dialog says what happens if the timer runs out.

type TradingAction = GameAction['action'];
type DecisionAction = GameDecision['action'];
export type Decision = Extract<
  LegalActions,
  { kind: 'RIGHTS_OFFER' | 'PRIVILEGES' | 'SUSPENSION' }
>;

const name = (id: CompanyId) => companyConfig(id).name;

function QuantityField({
  label,
  min,
  max,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (qty: number) => void;
}) {
  const id = useId();
  return (
    <>
      <label htmlFor={id} className="gt-form-label">
        {label}: <b>{formatNumber(value)}</b>
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={LOT_SIZE}
        value={value}
        onChange={(event) => {
          onChange(Number(event.target.value));
        }}
        className="gt-range"
      />
    </>
  );
}

function CompanyChoice({
  legend,
  options,
  value,
  onChange,
  none,
}: {
  legend: string;
  options: readonly CompanyId[];
  value: CompanyId | null;
  onChange: (id: CompanyId | null) => void;
  /** Label for choosing no company, when that is allowed. */
  none?: string;
}) {
  const group = useId();
  return (
    <fieldset className="gt-choices">
      <legend className="gt-form-label">{legend}</legend>
      {options.map((id) => (
        <label key={id} className="gt-choice">
          <input
            type="radio"
            name={group}
            checked={value === id}
            onChange={() => {
              onChange(id);
            }}
          />
          {name(id)}
        </label>
      ))}
      {none ? (
        <label className="gt-choice">
          <input
            type="radio"
            name={group}
            checked={value === null}
            onChange={() => {
              onChange(null);
            }}
          />
          {none}
        </label>
      ) : null}
    </fieldset>
  );
}

function WindfallForm({
  windfall,
  onPlay,
}: {
  windfall: PlayableWindfall;
  onPlay: (action: TradingAction) => void;
}) {
  const firstRights = windfall.windfall === 'RIGHTS_ISSUE' ? windfall.options[0] : undefined;
  const [companyId, setCompanyId] = useState<CompanyId | null>(
    windfall.windfall === 'DEBENTURE'
      ? (windfall.companies[0] ?? null)
      : (firstRights?.companyId ?? null),
  );
  const [qty, setQty] = useState(0);

  if (windfall.windfall === 'LOAN_STOCK_MATURED') {
    return (
      <div className="gt-form">
        <p>Collect ₹1,00,000 from the bank. This uses your turn.</p>
        <button
          type="button"
          className="gt-btn"
          onClick={() => {
            onPlay({ type: 'PLAY_LOAN_STOCK', cardId: windfall.cardId });
          }}
        >
          Collect ₹1,00,000
        </button>
      </div>
    );
  }

  if (windfall.windfall === 'DEBENTURE') {
    return (
      <form
        className="gt-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (companyId) onPlay({ type: 'PLAY_DEBENTURE', cardId: windfall.cardId, companyId });
        }}
      >
        <p>Sell your shares of an insolvent company back to the bank. This uses your turn.</p>
        <CompanyChoice
          legend="Which company?"
          options={windfall.companies}
          value={companyId}
          onChange={setCompanyId}
        />
        <button type="submit" className="gt-btn" disabled={!companyId}>
          Play Debenture
        </button>
      </form>
    );
  }

  const option = windfall.options.find((o) => o.companyId === companyId);
  return (
    <form
      className="gt-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (companyId) {
          onPlay({ type: 'PLAY_RIGHTS_ISSUE', cardId: windfall.cardId, companyId, qty });
        }
      }}
    >
      <p>
        Every holder of the company may buy new shares at ₹10. You may take some too, or none. This
        uses your turn.
      </p>
      <CompanyChoice
        legend="Which company?"
        options={windfall.options.map((o) => o.companyId)}
        value={companyId}
        onChange={(id) => {
          setCompanyId(id);
          setQty(0);
        }}
      />
      {option && option.maxQty >= LOT_SIZE ? (
        <QuantityField
          label="New shares for you"
          min={0}
          max={option.maxQty}
          value={qty}
          onChange={setQty}
        />
      ) : null}
      <button type="submit" className="gt-btn" disabled={!companyId}>
        Play Rights Issue
      </button>
    </form>
  );
}

const WINDFALL_TITLES: Readonly<Record<PlayableWindfall['windfall'], string>> = {
  LOAN_STOCK_MATURED: 'Loan Stock Matured',
  DEBENTURE: 'Debenture',
  RIGHTS_ISSUE: 'Rights Issue',
};

export function WindfallDialog({
  windfall,
  onClose,
  onPlay,
}: {
  windfall: PlayableWindfall | null;
  onClose: () => void;
  onPlay: (action: TradingAction) => void;
}) {
  return (
    <TableDialog
      open={windfall !== null}
      onClose={onClose}
      title={windfall ? `Play ${WINDFALL_TITLES[windfall.windfall]}` : 'Play a card'}
    >
      {windfall ? <WindfallForm key={windfall.cardId} windfall={windfall} onPlay={onPlay} /> : null}
    </TableDialog>
  );
}

function cardLabel(cardId: string): string {
  const card = cardById(cardId);
  if (card?.kind !== 'price') return 'a card';
  return `${card.value > 0 ? '+' : '−'}${Math.abs(card.value)} ${name(card.companyId)}`;
}

function Timer({ secondsLeft, children }: { secondsLeft: number | null; children: ReactNode }) {
  return (
    <p className="gt-form-note">
      {secondsLeft !== null ? <b>{secondsLeft} s left. </b> : null}
      {children}
    </p>
  );
}

function PrivilegeChoice({
  choice,
  onDecide,
}: {
  choice: Extract<Decision, { kind: 'PRIVILEGES' }>['choices'][number];
  onDecide: (action: DecisionAction) => void;
}) {
  const [cardId, setCardId] = useState<string | null>(choice.cardIds[0] ?? null);
  const group = useId();
  const role = choice.role === 'CHAIRMAN' ? 'Chairman' : 'Director';
  return (
    <form
      className="gt-form is-boxed"
      onSubmit={(event) => {
        event.preventDefault();
        onDecide({ type: 'PRIVILEGE', companyId: choice.companyId, cardId });
      }}
    >
      <fieldset className="gt-choices">
        <legend className="gt-form-label">
          {role} of {name(choice.companyId)}: withdraw one card
        </legend>
        {choice.cardIds.map((id) => (
          <label key={id} className="gt-choice">
            <input
              type="radio"
              name={group}
              checked={cardId === id}
              onChange={() => {
                setCardId(id);
              }}
            />
            {cardLabel(id)}
          </label>
        ))}
        <label className="gt-choice">
          <input
            type="radio"
            name={group}
            checked={cardId === null}
            onChange={() => {
              setCardId(null);
            }}
          />
          Withdraw nothing
        </label>
      </fieldset>
      <button type="submit" className="gt-btn">
        Confirm
      </button>
    </form>
  );
}

function DecisionForm({
  decision,
  secondsLeft,
  onDecide,
}: {
  decision: Decision;
  secondsLeft: number | null;
  onDecide: (action: DecisionAction) => void;
}) {
  const [qty, setQty] = useState(0);
  const [companyId, setCompanyId] = useState<CompanyId | null>(null);

  if (decision.kind === 'RIGHTS_OFFER') {
    return (
      <form
        className="gt-form"
        onSubmit={(event) => {
          event.preventDefault();
          onDecide({ type: 'RIGHTS_OFFER', qty });
        }}
      >
        <p>
          A Rights Issue on {name(decision.companyId)}: you may buy up to{' '}
          {formatNumber(decision.maxQty)} new shares at ₹10 each.
        </p>
        <Timer secondsLeft={secondsLeft}>If time runs out, you take none.</Timer>
        <QuantityField
          label="New shares"
          min={0}
          max={decision.maxQty}
          value={qty}
          onChange={setQty}
        />
        <button type="submit" className="gt-btn">
          {qty > 0 ? `Take ${formatNumber(qty)}` : 'Take none'}
        </button>
      </form>
    );
  }

  if (decision.kind === 'SUSPENSION') {
    return (
      <form
        className="gt-form"
        onSubmit={(event) => {
          event.preventDefault();
          onDecide({ type: 'SUSPEND', companyId });
        }}
      >
        <p>Your Share Suspended card can freeze one company: its price won’t move this period.</p>
        <Timer secondsLeft={secondsLeft}>If time runs out, the card isn’t used.</Timer>
        <CompanyChoice
          legend="Freeze which company?"
          options={COMPANIES.map((c) => c.id)}
          value={companyId}
          onChange={setCompanyId}
          none="Don’t use it"
        />
        <button type="submit" className="gt-btn">
          Confirm
        </button>
      </form>
    );
  }

  return (
    <div className="gt-form">
      <p>Every hand is on the table. Your privileges let you withdraw one card per company.</p>
      <Timer secondsLeft={secondsLeft}>
        If time runs out, a Chairman withdraws the most negative card and a Director their own most
        negative card.
      </Timer>
      {decision.choices.map((choice) => (
        <PrivilegeChoice
          key={`${choice.companyId}-${choice.role}`}
          choice={choice}
          onDecide={onDecide}
        />
      ))}
    </div>
  );
}

const DECISION_TITLES: Readonly<Record<Decision['kind'], string>> = {
  RIGHTS_OFFER: 'Rights Issue offer',
  PRIVILEGES: 'Your privileges',
  SUSPENSION: 'Share Suspended',
};

export function DecisionDialog({
  decision,
  version,
  open,
  secondsLeft,
  onClose,
  onDecide,
}: {
  decision: Decision | null;
  /** The game version, so each new decision starts with a fresh form. */
  version: number;
  open: boolean;
  secondsLeft: number | null;
  onClose: () => void;
  onDecide: (action: DecisionAction) => void;
}) {
  return (
    <TableDialog
      open={open && decision !== null}
      onClose={onClose}
      title={decision ? DECISION_TITLES[decision.kind] : 'Decision'}
    >
      {decision ? (
        <DecisionForm
          key={`${decision.kind}-${String(version)}`}
          decision={decision}
          secondsLeft={secondsLeft}
          onDecide={onDecide}
        />
      ) : null}
    </TableDialog>
  );
}
