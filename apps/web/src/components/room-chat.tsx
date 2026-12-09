'use client';

import { CHAT_MAX_LENGTH, type Ack, type ChatMessage } from '@stock-ex/shared';
import { Flag, Send, VolumeX } from 'lucide-react';
import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { chatParts, emoteSrc, emoteToken, EMOTES } from '@/lib/emotes';
import { gameSocket } from '@/lib/game-socket';

const TIME = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' });

/** A message as text plus Noto emote images. Text is always plain text; never HTML. */
function MessageText({ text }: { text: string }) {
  return (
    <>
      {chatParts(text).map((part, i) =>
        part.kind === 'text' ? (
          <span key={i}>{part.text}</span>
        ) : (
          <img
            key={i}
            src={emoteSrc(part.name)}
            alt={part.label}
            title={part.label}
            className="lt-chat-emote"
            width={20}
            height={20}
          />
        ),
      )}
    </>
  );
}

/**
 * Table chat (spec 6, 10.4), drawn in the lobby's theme. Emotes are tokens like ":rocket:" that
 * every player sees as the same Noto image. Mute is just for you, on this page; Report sends the
 * message to moderators.
 */
export function RoomChat({ messages, you }: { messages: ChatMessage[]; you: string }) {
  const ids = useId();
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState<readonly { memberId: string; name: string }[]>([]);
  const [reported, setReported] = useState<readonly string[]>([]);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const visible = messages.filter((m) => !muted.some((x) => x.memberId === m.memberId));

  // Keep the newest message in view, unless you've scrolled up to read older ones.
  useEffect(() => {
    const element = log.current;
    if (!element) return;
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 120;
    if (nearBottom) element.scrollTop = element.scrollHeight;
  }, [visible.length]);

  const send = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy || !draft.trim()) return;
    setBusy(true);
    try {
      const reply = (await gameSocket()
        .timeout(8000)
        .emitWithAck('chat:send', { text: draft })) as Ack<ChatMessage>;
      if (reply.ok) {
        setDraft('');
        setNote('');
      } else {
        setNote(reply.error.message);
      }
    } catch {
      setNote('Your message didn’t send. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const addEmote = (name: (typeof EMOTES)[number]['name']) => {
    const token = emoteToken(name);
    setDraft((current) => {
      const spaced = current && !current.endsWith(' ') ? `${current} ${token}` : current + token;
      return spaced.length <= CHAT_MAX_LENGTH ? spaced : current;
    });
    input.current?.focus();
  };

  const report = async (message: ChatMessage) => {
    const reply = (await gameSocket()
      .timeout(8000)
      .emitWithAck('chat:report', { messageId: message.id })
      .catch(() => null)) as Ack<null> | null;
    if (reply?.ok) {
      setReported((current) => [...current, message.id]);
      setNote('Thanks. The message was reported to the stock-ex team.');
    } else {
      setNote(reply ? reply.error.message : 'The report didn’t send. Try again.');
    }
  };

  return (
    <section aria-labelledby={`${ids}-heading`} className="lt-panel">
      <h2 id={`${ids}-heading`} className="lt-section-title">
        Table talk
      </h2>
      {/* The log role (announces new messages politely) sits on a wrapper, so the list
          inside keeps its list semantics. tabIndex lets keyboard users scroll it. */}
      <div ref={log} role="log" aria-label="Chat messages" tabIndex={0} className="lt-chat-log">
        <ol className="space-y-2">
          {visible.length === 0 ? (
            <li className="lt-muted">No messages yet. Say hello to the table.</li>
          ) : (
            visible.map((message) => {
              const mine = message.memberId === you;
              const wasReported = reported.includes(message.id);
              return (
                <li key={message.id}>
                  <div className="flex items-baseline gap-2">
                    <span className="lt-chat-name">{message.name}</span>
                    <time
                      className="lt-chat-time"
                      dateTime={new Date(message.sentAt).toISOString()}
                    >
                      {TIME.format(message.sentAt)}
                    </time>
                    {mine ? null : (
                      <span className="ml-auto flex gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setMuted((current) => [
                              ...current,
                              { memberId: message.memberId, name: message.name },
                            ]);
                          }}
                          aria-label={`Mute ${message.name}`}
                          title={`Mute ${message.name}`}
                          className="lt-icon-btn"
                        >
                          <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void report(message)}
                          aria-disabled={wasReported}
                          aria-label={`Report this message from ${message.name}`}
                          title={wasReported ? 'Reported' : 'Report message'}
                          className="lt-icon-btn"
                        >
                          <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </span>
                    )}
                  </div>
                  <p className="break-words whitespace-pre-wrap">
                    <MessageText text={message.text} />
                  </p>
                </li>
              );
            })
          )}
        </ol>
      </div>

      {muted.length > 0 ? (
        <p className="lt-muted mt-2 flex flex-wrap items-center gap-2 text-xs">
          Muted:
          {muted.map((person) => (
            <button
              key={person.memberId}
              type="button"
              onClick={() => {
                setMuted((current) => current.filter((x) => x.memberId !== person.memberId));
              }}
              className="underline"
            >
              {person.name} (unmute)
            </button>
          ))}
        </p>
      ) : null}

      <div className="lt-emote-bar" role="group" aria-label="Add an emote">
        {EMOTES.map((emote) => (
          <button
            key={emote.name}
            type="button"
            onClick={() => {
              addEmote(emote.name);
            }}
            aria-label={`Add ${emote.label}`}
            title={emote.label}
          >
            <img src={emoteSrc(emote.name)} alt="" width={22} height={22} />
          </button>
        ))}
      </div>

      <form onSubmit={(event) => void send(event)} className="mt-2 flex gap-2">
        <label htmlFor={`${ids}-message`} className="sr-only">
          Message the table
        </label>
        <input
          ref={input}
          id={`${ids}-message`}
          value={draft}
          maxLength={CHAT_MAX_LENGTH}
          autoComplete="off"
          placeholder="Message the table"
          aria-describedby={`${ids}-count`}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          className="lt-input"
        />
        <button
          type="submit"
          aria-disabled={busy}
          aria-label="Send message"
          className="lt-btn lt-btn-primary"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
      <p id={`${ids}-count`} className="lt-muted mt-1 text-right text-xs">
        {draft.length}/{CHAT_MAX_LENGTH}
      </p>
      <p role="status" className="lt-status text-xs">
        {note}
      </p>
    </section>
  );
}
