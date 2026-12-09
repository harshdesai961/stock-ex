'use client';

import { createAvatar } from '@dicebear/core';
import * as notionists from '@dicebear/notionists';
import type { RoomMemberView } from '@stock-ex/shared';
import { WifiOff, X } from 'lucide-react';
import { useMemo } from 'react';

// The board's tile colours behind each avatar, by seat (purple stays reserved for windfalls).
const TILES = ['3da84a', '1f6fd6', 'f8c12c', 'd32f2f', 'f5821f', 'dccfa0'] as const;

/**
 * A Notionists avatar (CC0, DiceBear) drawn in the browser from the player's name, so the same
 * name always gets the same face. No network request: DiceBear builds the SVG locally.
 * Decorative: the name is always printed next to it.
 */
export function TraderAvatar({
  name,
  tone,
  className,
}: {
  name: string;
  tone: number;
  className?: string;
}) {
  const src = useMemo(
    () =>
      createAvatar(notionists, {
        seed: name,
        backgroundColor: [TILES[tone % TILES.length] ?? TILES[0]],
        size: 96,
      }).toDataUri(),
    [name, tone],
  );
  return <img src={src} alt="" width={48} height={48} className={className} />;
}

/**
 * One desk on the trading floor (spec 10 screen 4). `onTheClock` is for the game screen, where
 * the trader whose turn it is gets highlighted; the lobby never sets it.
 */
export function TraderDesk({
  member,
  seat,
  isYou,
  stampHost,
  onTheClock = false,
  onKick,
}: {
  member: RoomMemberView | null;
  seat: number;
  isYou: boolean;
  /** Draw the host's label as a rubber stamp (a theme extra). */
  stampHost: boolean;
  onTheClock?: boolean;
  /** Present only for the host, on other people's desks. */
  onKick?: (() => void) | undefined;
}) {
  if (!member) {
    return (
      <li className="lt-desk is-open">
        <span>Open desk</span>
      </li>
    );
  }
  const classes = [
    'lt-desk',
    member.isHost ? 'is-host' : '',
    isYou ? 'is-you' : '',
    onTheClock ? 'is-turn' : '',
    member.connected ? '' : 'is-offline',
  ].join(' ');
  const label = onTheClock
    ? 'On the clock'
    : !member.connected
      ? 'Offline'
      : member.isHost && !stampHost
        ? 'Host'
        : isYou
          ? 'You'
          : 'At the table';

  return (
    <li className={classes}>
      <TraderAvatar name={member.name} tone={seat} className="lt-avatar" />
      <span className="lt-desk-name">
        {member.name}
        {isYou ? <span className="sr-only"> (you)</span> : null}
      </span>
      <span className="lt-desk-tag">
        {member.connected ? null : <WifiOff className="inline h-3 w-3" aria-hidden="true" />}{' '}
        {label}
      </span>
      {member.isHost && stampHost ? (
        <span className="lt-stamp" aria-label="Host">
          Host
        </span>
      ) : null}
      {onKick ? (
        <button
          type="button"
          onClick={onKick}
          aria-label={`Remove ${member.name} from the room`}
          title="Remove from room"
          className="lt-kick"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </li>
  );
}
