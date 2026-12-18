'use client';

import type { PlayerResult } from '@stock-ex/engine';
import { formatRupees, type RematchMode } from '@stock-ex/shared';
import Link from 'next/link';
import { TableDialog } from './table-dialog';

// Game over (spec 10, screen 7), functional for M3: standings with cash, shares and total, the
// seed so anyone can check the deal, and the host's two rematch choices. The podium is M5.

const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th'];

export function GameOverDialog({
  open,
  results,
  nameOf,
  seed,
  youId,
  isHost,
  hostName,
  saved = false,
  onRematch,
  onClose,
}: {
  open: boolean;
  results: readonly PlayerResult[];
  nameOf: (id: string) => string;
  seed: string | null;
  youId: string | null;
  isHost: boolean;
  hostName: string;
  /** True for an account in a seat: the game is saved to their history (P1). */
  saved?: boolean;
  onRematch: (mode: RematchMode) => void;
  onClose: () => void;
}) {
  return (
    <TableDialog open={open} onClose={onClose} title="Game over" wide>
      <div className="gt-form">
        <table className="gt-results">
          <caption className="sr-only">Final standings</caption>
          <thead>
            <tr>
              <th scope="col">Place</th>
              <th scope="col">Trader</th>
              <th scope="col">Cash</th>
              <th scope="col">Shares</th>
              <th scope="col">Net worth</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => {
              const shares = Object.values(r.holdingsValue).reduce((sum, v) => sum + v, 0);
              return (
                <tr key={r.playerId} className={r.playerId === youId ? 'is-you' : ''}>
                  <td>{ORDINAL[r.placement - 1] ?? String(r.placement)}</td>
                  <th scope="row">
                    {nameOf(r.playerId)}
                    {r.playerId === youId ? ' (you)' : ''}
                  </th>
                  <td>{formatRupees(r.cash)}</td>
                  <td>{formatRupees(shares)}</td>
                  <td>
                    <b>{formatRupees(r.netWorth)}</b>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {seed ? (
          <p className="gt-form-note">
            Deal seed <code className="gt-seed">{seed}</code>: with it, anyone can replay the game
            and check every card.
          </p>
        ) : null}

        <div className="gt-form-actions">
          {isHost ? (
            <>
              <button
                type="button"
                className="gt-btn"
                onClick={() => {
                  onRematch('same-table');
                }}
              >
                Rematch same table
              </button>
              <button
                type="button"
                className="gt-btn is-plain"
                onClick={() => {
                  onRematch('lobby');
                }}
              >
                Back to lobby
              </button>
            </>
          ) : (
            <p className="gt-form-note">Waiting for {hostName} to choose a rematch.</p>
          )}
          {saved ? (
            <Link href="/history" className="gt-btn is-plain">
              View in history
            </Link>
          ) : null}
          <Link href="/" className="gt-btn is-plain">
            Home
          </Link>
        </div>
      </div>
    </TableDialog>
  );
}
