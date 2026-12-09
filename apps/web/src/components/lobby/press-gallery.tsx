'use client';

import type { RoomMemberView } from '@stock-ex/shared';
import { Eye, X } from 'lucide-react';
import { TraderAvatar } from './trader-desk';

/**
 * Where spectators sit (spec 6: up to 10 outside the seat limit). Each one gets a press pass;
 * a row of seat markers shows how full the gallery is.
 */
export function PressGallery({
  spectators,
  capacity,
  youId,
  kickFor,
}: {
  spectators: readonly RoomMemberView[];
  capacity: number;
  youId: string;
  /** Returns a remove handler when the viewer is the host, otherwise undefined. */
  kickFor: (member: RoomMemberView) => (() => void) | undefined;
}) {
  return (
    <section aria-labelledby="gallery-heading" className="lt-gallery">
      <h2 id="gallery-heading" className="lt-section-title">
        The press gallery
        <small>
          {spectators.length} of {capacity} seats
        </small>
      </h2>

      <div className="lt-gallery-head">
        <p className="lt-gallery-note">
          <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
          Spectators see prices and every move, never anyone&rsquo;s cards.
        </p>
        <ol className="lt-meter" aria-hidden="true">
          {Array.from({ length: capacity }, (_, i) => (
            <li key={i} className={i < spectators.length ? 'is-taken' : ''} />
          ))}
        </ol>
      </div>

      {spectators.length === 0 ? (
        <p className="lt-gallery-empty">
          No press in the gallery yet. Anyone with the invite link can watch from here.
        </p>
      ) : (
        <ul className="lt-passes">
          {spectators.map((member, i) => {
            const onKick = kickFor(member);
            const isYou = member.memberId === youId;
            const tag = isYou
              ? 'You'
              : member.isHost
                ? 'Host'
                : member.connected
                  ? 'Watching'
                  : 'Offline';
            return (
              <li
                key={member.memberId}
                className={`lt-pass${isYou ? ' is-you' : ''}${member.connected ? '' : ' is-offline'}`}
              >
                <span className="lt-pass-strip" aria-hidden="true">
                  Press
                </span>
                <TraderAvatar name={member.name} tone={i + 2} className="lt-pass-avatar" />
                <span className="lt-pass-name">{member.name}</span>
                <span className="lt-pass-tag">
                  {isYou ? <span className="sr-only">{member.name} is </span> : null}
                  {tag}
                </span>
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
          })}
        </ul>
      )}
    </section>
  );
}
