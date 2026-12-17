'use client';

import { MAX_WINDFALLS_LIMIT, PERIODS_MAX, PERIODS_MIN } from '@stock-ex/engine';
import {
  formatRupees,
  MAX_SEATS,
  MIN_SEATS,
  TURN_SECONDS,
  type Ack,
  type BotLevel,
  type RoomSettingsUpdate,
  type RoomView,
} from '@stock-ex/shared';
import { Bot } from 'lucide-react';
import { useId, useState } from 'react';
import { useAiEnabled } from '@/lib/ai-api';
import { gameSocket } from '@/lib/game-socket';

// Table settings in the lobby (spec 10.4): the host edits them, everyone else reads them. Each
// change is one `room:updateSettings` intent; the server checks it and sends the new room back.

const CASH_STEPS = [600_000, 700_000, 800_000, 900_000, 1_000_000] as const;
const LEVELS: readonly { id: BotLevel; label: string }[] = [
  { id: 'easy', label: 'Easy' },
  { id: 'medium', label: 'Medium' },
  { id: 'hard', label: 'Hard' },
];
/** Offered only when the server has AI on (docs/AI_PLAN.md A9). */
const AI_LEVEL = { id: 'llm', label: 'AI' } as const;

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** Sends one intent; resolves with the refusal to show, or null when it went through. */
async function ask(send: () => Promise<unknown>): Promise<string | null> {
  try {
    const reply = (await send()) as Ack<unknown>;
    return reply.ok ? null : reply.error.message;
  } catch {
    return 'Couldn’t reach the game server. Try again.';
  }
}

function Field({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <>
      <dt>
        <label htmlFor={id}>{label}</label>
      </dt>
      <dd>
        <select
          id={id}
          className="lt-select"
          value={value}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </dd>
    </>
  );
}

export function TableSettings({
  room,
  isHost,
  onStatus,
}: {
  room: RoomView;
  isHost: boolean;
  onStatus: (message: string) => void;
}) {
  const [level, setLevel] = useState<BotLevel>('medium');
  const levelId = useId();
  const levels = useAiEnabled() ? [...LEVELS, AI_LEVEL] : LEVELS;
  const { settings } = room;
  const editable = isHost && room.status === 'lobby';
  const seated = room.seats.filter(Boolean).length;

  const update = async (change: RoomSettingsUpdate) => {
    onStatus(
      (await ask(() => gameSocket().timeout(8000).emitWithAck('room:updateSettings', change))) ??
        '',
    );
  };
  const addBot = async () => {
    onStatus(
      (await ask(() => gameSocket().timeout(8000).emitWithAck('room:addBot', { level }))) ?? '',
    );
  };

  if (!isHost) {
    return (
      <dl className="lt-facts">
        <dt>Seats</dt>
        <dd>{settings.maxSeats}</dd>
        <dt>Periods</dt>
        <dd>{settings.periods}</dd>
        <dt>Starting cash</dt>
        <dd>{formatRupees(settings.startingCash)}</dd>
        <dt>Turn time</dt>
        <dd>{settings.turnSeconds} s</dd>
        <dt>Currency cards</dt>
        <dd>{settings.houseRules.currencyMode === 'flat' ? '±10%' : '±10% each'}</dd>
        <dt>Players</dt>
        <dd>{settings.accountsOnly ? 'Logged-in only' : 'Guests welcome'}</dd>
      </dl>
    );
  }

  const windfallLimit = settings.houseRules.maxWindfallsPerHand;
  return (
    <>
      <dl className="lt-facts lt-settings">
        <Field
          label="Seats"
          value={String(settings.maxSeats)}
          disabled={!editable}
          options={range(Math.max(MIN_SEATS, seated), MAX_SEATS).map((n) => ({
            value: String(n),
            label: String(n),
          }))}
          onChange={(v) => void update({ maxSeats: Number(v) })}
        />
        <Field
          label="Periods"
          value={String(settings.periods)}
          disabled={!editable}
          options={range(PERIODS_MIN, PERIODS_MAX).map((n) => ({
            value: String(n),
            label: String(n),
          }))}
          onChange={(v) => void update({ periods: Number(v) })}
        />
        <Field
          label="Starting cash"
          value={String(settings.startingCash)}
          disabled={!editable}
          options={CASH_STEPS.map((n) => ({ value: String(n), label: formatRupees(n) }))}
          onChange={(v) => void update({ startingCash: Number(v) })}
        />
        <Field
          label="Turn time"
          value={String(settings.turnSeconds)}
          disabled={!editable}
          options={TURN_SECONDS.map((n) => ({ value: String(n), label: `${String(n)} s` }))}
          onChange={(v) => {
            const turnSeconds = TURN_SECONDS.find((n) => String(n) === v);
            if (turnSeconds) void update({ turnSeconds });
          }}
        />
        <Field
          label="Currency cards"
          value={settings.houseRules.currencyMode}
          disabled={!editable}
          options={[
            { value: 'flat', label: '±10% when not even' },
            { value: 'scaled', label: '±10% per card' },
          ]}
          onChange={(v) =>
            void update({ houseRules: { currencyMode: v === 'scaled' ? 'scaled' : 'flat' } })
          }
        />
        <Field
          label="Debenture pays"
          value={settings.houseRules.debentureRedeemPrice}
          disabled={!editable}
          options={[
            { value: 'opening', label: 'Opening price' },
            { value: 'lastNonZero', label: 'Last price before insolvency' },
          ]}
          onChange={(v) =>
            void update({
              houseRules: { debentureRedeemPrice: v === 'lastNonZero' ? 'lastNonZero' : 'opening' },
            })
          }
        />
        <Field
          label="Director may withdraw"
          value={settings.houseRules.directorMayWithdrawAnyOwnCard ? 'any' : 'negative'}
          disabled={!editable}
          options={[
            { value: 'any', label: 'Any of their own cards' },
            { value: 'negative', label: 'Only their most negative card' },
          ]}
          onChange={(v) =>
            void update({ houseRules: { directorMayWithdrawAnyOwnCard: v === 'any' } })
          }
        />
        <Field
          label="Windfalls per hand"
          value={windfallLimit === null ? 'none' : String(windfallLimit)}
          disabled={!editable}
          options={[
            { value: 'none', label: 'No limit' },
            ...range(0, MAX_WINDFALLS_LIMIT).map((n) => ({ value: String(n), label: String(n) })),
          ]}
          onChange={(v) =>
            void update({ houseRules: { maxWindfallsPerHand: v === 'none' ? null : Number(v) } })
          }
        />
      </dl>

      {editable ? (
        <div className="lt-actions mt-3">
          <label className="sr-only" htmlFor={levelId}>
            Bot level
          </label>
          <select
            id={levelId}
            className="lt-select"
            value={level}
            onChange={(event) => {
              setLevel(levels.find((l) => l.id === event.target.value)?.id ?? 'medium');
            }}
          >
            {levels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label} bot
              </option>
            ))}
          </select>
          <button
            type="button"
            className="lt-btn"
            disabled={seated >= settings.maxSeats}
            onClick={() => void addBot()}
          >
            <Bot className="h-4 w-4" aria-hidden="true" />
            Add bot
          </button>
        </div>
      ) : null}
    </>
  );
}
