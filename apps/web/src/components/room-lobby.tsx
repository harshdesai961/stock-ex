'use client';

import { COMPANIES } from '@stock-ex/engine';
import {
  CHAT_HISTORY,
  formatRupees,
  MAX_SPECTATORS,
  NICKNAME_MAX,
  nicknameSchema,
  type Ack,
  type BotThoughtMessage,
  type ChatMessage,
  type GameEventsMessage,
  type GameStateMessage,
  type HeadlinesMessage,
  type RoomJoined,
  type RoomMemberView,
  type RoomRole,
  type RoomView,
} from '@stock-ex/shared';
import { Armchair, Copy, Eye, Link2, LogOut, Volume2, VolumeX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { connectGameSocket, gameSocket, rememberNickname, savedNickname } from '@/lib/game-socket';
import { createGameStore } from '@/lib/game-store';
import { measureServerOffset } from '@/lib/server-clock';
import { roomNews, type NewsItem } from '@/lib/lobby-news';
import {
  DEFAULT_LOBBY_THEME,
  LOBBY_THEMES,
  lobbyTheme,
  saveLobbyThemeId,
  savedLobbyThemeId,
  subscribeToLobbyTheme,
  themeStyle,
  type LobbyThemeId,
} from '@/lib/lobby-themes';
import { isMuted, playSound, setMuted, subscribeToMute } from '@/lib/sounds';
import { LiveTable } from './live-table';
import { Countdown } from './lobby/countdown';
import { PressGallery } from './lobby/press-gallery';
import { TableSettings } from './lobby/table-settings';
import { TraderDesk } from './lobby/trader-desk';
import { RoomChat } from './room-chat';

type Phase = 'joining' | 'name' | 'full' | 'in' | 'gone';

const noSubscription = () => () => undefined;
/** How many breaking-news lines the ticker keeps. */
const NEWS_KEPT = 4;

/** Connects if needed and asks to join; never throws, so callers only handle an Ack. */
async function requestJoin(code: string, as: RoomRole): Promise<Ack<RoomJoined>> {
  try {
    const socket = await connectGameSocket();
    return (await socket.timeout(8000).emitWithAck('room:join', { code, as })) as Ack<RoomJoined>;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Something went wrong.';
    return { ok: false, error: { code: 'internal', message } };
  }
}

/**
 * The room lobby (spec 10.4): code and invite link, seats with the host's crown, spectators,
 * read-only settings, and the host's controls. Everything shown comes from the server's
 * `room:state`; this component only sends intents.
 */
export function RoomLobby({ code, signedInAs }: { code: string; signedInAs?: string | undefined }) {
  const router = useRouter();
  // Read on the client only; the server render shows "Joining…" until it is known.
  const storedName = useSyncExternalStore(noSubscription, savedNickname, () => null);
  const [phase, setPhase] = useState<Phase>('joining');
  const [room, setRoom] = useState<RoomView | null>(null);
  const [you, setYou] = useState<RoomJoined['you'] | null>(null);
  const [status, setStatus] = useState('');
  const [nickname, setNickname] = useState('');
  const [offline, setOffline] = useState(false);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [news, setNews] = useState<NewsItem[]>([]);
  /** Successful joins so far; the live table resends a lost move after each rejoin. */
  const [rejoined, setRejoined] = useState(0);
  // One game store for as long as this page is open; it is cleared between games.
  const [store] = useState(() => createGameStore());
  const joined = useRef(false);
  const started = useRef(false);
  const lastRoom = useRef<RoomView | null>(null);
  const yourId = useRef<string | null>(null);
  // Per-browser choices, read on the client only (the server render uses the defaults).
  const themeId = useSyncExternalStore(
    subscribeToLobbyTheme,
    savedLobbyThemeId,
    () => DEFAULT_LOBBY_THEME,
  );
  const soundOff = useSyncExternalStore(subscribeToMute, isMuted, () => false);
  const theme = lobbyTheme(themeId);

  // A guest arriving by invite link, with no nickname yet in this tab, is asked for one first.
  const needsName = phase === 'name' || (phase === 'joining' && storedName === '' && !signedInAs);

  function apply(as: RoomRole, reply: Ack<RoomJoined>) {
    if (reply.ok) {
      joined.current = true;
      lastRoom.current = reply.data.room;
      yourId.current = reply.data.you.memberId;
      setRoom(reply.data.room);
      setYou(reply.data.you);
      setChat(reply.data.chat);
      setPhase('in');
      setStatus('');
      setRejoined((n) => n + 1);
      // Line the countdowns up with the server's clock (W7); the local clock is the fallback.
      void measureServerOffset(gameSocket()).then((offset) => {
        if (offset !== null) store.getState().setOffset(offset);
      });
      return;
    }
    const { code: problem, message } = reply.error;
    setStatus(message);
    if (problem === 'conflict' && message.includes('already called') && !signedInAs) {
      setPhase('name');
    } else if (problem === 'conflict' && as === 'player') {
      setPhase('full');
    } else {
      setPhase('gone');
    }
  }

  const enter = (as: RoomRole = 'player') =>
    requestJoin(code, as).then((reply) => {
      apply(as, reply);
    });

  // Join once we know who you are: an account, or a guest nickname saved in this tab.
  useEffect(() => {
    if (started.current || storedName === null || (!signedInAs && !storedName)) return;
    started.current = true;
    void requestJoin(code, 'player').then((reply) => {
      apply('player', reply);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, when the name is known
  }, [storedName, signedInAs]);

  // Live updates. A reconnect (network blip, laptop sleep) re-joins and gets the same seat back.
  useEffect(() => {
    const socket = gameSocket();
    const onState = (next: RoomView) => {
      // Turn the change into ticker lines, and a sound for arrivals and departures.
      const fresh = roomNews(lastRoom.current, next);
      lastRoom.current = next;
      // Back to the lobby, or a rematch's countdown: the finished game is over for this page.
      if (next.status === 'lobby' || next.status === 'countdown') store.getState().reset();
      setRoom(next);
      if (fresh.length > 0) {
        setNews((current) => [...fresh.reverse(), ...current].slice(0, NEWS_KEPT));
        if (fresh.some((n) => n.kind === 'arrive')) playSound('arrive');
        else if (fresh.some((n) => n.kind === 'leave')) playSound('leave');
      }
    };
    // Your own messages arrive here too, so the reply to chat:send isn't added separately.
    const onChat = (message: ChatMessage) => {
      if (message.memberId !== yourId.current) playSound('chat');
      setChat((current) =>
        current.some((m) => m.id === message.id)
          ? current
          : [...current, message].slice(-CHAT_HISTORY),
      );
    };
    const onRemoved = ({ reason }: { reason: 'kicked' | 'closed' }) => {
      playSound('alert');
      joined.current = false;
      setPhase('gone');
      setStatus(
        reason === 'kicked' ? 'The host removed you from this room.' : 'This room has closed.',
      );
    };
    const onConnect = () => {
      setOffline(false);
      if (joined.current) void enter(you?.role ?? 'player');
    };
    const onDisconnect = () => {
      if (joined.current) setOffline(true);
    };
    const onGameState = (message: GameStateMessage) => {
      store.getState().receiveState(message);
    };
    const onGameEvents = (message: GameEventsMessage) => {
      store.getState().receiveEvents(message);
    };
    const onHeadlines = (message: HeadlinesMessage) => {
      store.getState().receiveHeadlines(message);
    };
    const onThought = (message: BotThoughtMessage) => {
      store.getState().receiveThought(message);
    };
    socket.on('room:state', onState);
    socket.on('game:state', onGameState);
    socket.on('game:events', onGameEvents);
    socket.on('game:headlines', onHeadlines);
    socket.on('game:botThought', onThought);
    socket.on('chat:message', onChat);
    socket.on('room:removed', onRemoved);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    return () => {
      socket.off('room:state', onState);
      socket.off('game:state', onGameState);
      socket.off('game:events', onGameEvents);
      socket.off('game:headlines', onHeadlines);
      socket.off('game:botThought', onThought);
      socket.off('chat:message', onChat);
      socket.off('room:removed', onRemoved);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- listeners bind once per page
  }, []);

  const send = async (event: 'room:takeSeat' | 'room:spectate') => {
    const reply = (await gameSocket().timeout(8000).emitWithAck(event, {})) as Ack<RoomJoined>;
    if (reply.ok) {
      yourId.current = reply.data.you.memberId;
      setYou(reply.data.you);
    } else setStatus(reply.error.message);
  };

  const kick = async (member: RoomMemberView) => {
    const socket = gameSocket().timeout(8000);
    const { memberId } = member;
    const reply = (await (member.kind === 'bot'
      ? socket.emitWithAck('room:removeBot', { memberId })
      : socket.emitWithAck('room:kick', { memberId }))) as Ack<null>;
    setStatus(reply.ok ? `${member.name} was removed from the room.` : reply.error.message);
  };

  const hostAction = async (event: 'room:start' | 'room:cancelStart') => {
    const reply = (await gameSocket()
      .timeout(8000)
      .emitWithAck(event, {})
      .catch(() => null)) as Ack<null> | null;
    if (!reply?.ok) setStatus(reply?.error.message ?? 'Couldn’t reach the game server.');
  };

  const leave = async () => {
    joined.current = false;
    await gameSocket()
      .timeout(8000)
      .emitWithAck('room:leave', {})
      .catch(() => undefined);
    router.push('/');
  };

  const copy = (text: string, done: string) => {
    navigator.clipboard.writeText(text).then(
      () => {
        setStatus(done);
      },
      () => {
        setStatus('Copying didn’t work here. Select the code and copy it yourself.');
      },
    );
  };

  const submitName = (event: SyntheticEvent) => {
    event.preventDefault();
    const result = nicknameSchema.safeParse(nickname);
    if (!result.success) {
      setStatus(result.error.issues[0]?.message ?? 'Pick a nickname.');
      return;
    }
    rememberNickname(result.data);
    setStatus('');
    setPhase('joining');
    void enter();
  };

  const statusLine = (
    <p role="status" className="mt-4 min-h-6 text-sm text-accent-400">
      {status}
    </p>
  );

  if (phase !== 'in' || !room || !you) {
    return (
      <div className="panel mx-auto max-w-md p-6">
        <p className="label text-sm uppercase">Room</p>
        <h1 className="mt-1 font-mono text-4xl tracking-widest">{code}</h1>
        {phase === 'joining' && !needsName ? (
          <p className="mt-3 text-ink-300">Finding your seat…</p>
        ) : null}
        {needsName ? (
          <form onSubmit={submitName} className="mt-4 space-y-3">
            <label htmlFor="room-nickname" className="block text-sm font-medium">
              Pick a nickname to join
            </label>
            <input
              id="room-nickname"
              value={nickname}
              maxLength={NICKNAME_MAX}
              autoComplete="off"
              placeholder="e.g. BullRun"
              onChange={(event) => {
                setNickname(event.target.value);
              }}
              className="w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 placeholder:text-ink-300"
            />
            <button type="submit" className="btn-game btn-primary w-full py-2">
              Join room
            </button>
          </form>
        ) : null}
        {phase === 'full' ? (
          <button
            type="button"
            onClick={() => void enter('spectator')}
            className="btn-game btn-primary mt-4 w-full py-2"
          >
            <Eye className="mr-2 inline h-4 w-4" aria-hidden="true" />
            Watch instead
          </button>
        ) : null}
        {statusLine}
        {phase === 'gone' || phase === 'full' ? (
          <Link href="/" className="text-sm text-ink-300 underline hover:text-accent-400">
            Back to the start
          </Link>
        ) : null}
      </div>
    );
  }

  const host = [...room.seats, ...room.spectators].find((m) => m?.isHost);
  const youAreHost = host?.memberId === you.memberId;

  // The market is open: the table takes the whole window (docs/WEB_APP_PLAN.md W8). It lives on
  // <body>, outside the page's entrance animation, so `position: fixed` means the window.
  if (room.status === 'playing' || room.status === 'finished') {
    return createPortal(
      <div className="gt-screen">
        <LiveTable
          code={room.code}
          room={room}
          you={you}
          store={store}
          offline={offline}
          rejoined={rejoined}
          chat={chat}
        />
      </div>,
      document.body,
    );
  }
  const seated = room.seats.filter(Boolean).length;
  const kickFor = (member: RoomMemberView) =>
    youAreHost && member.memberId !== you.memberId ? () => void kick(member) : undefined;

  const headline =
    seated <= 1
      ? 'Desks open, traders wanted'
      : seated === room.settings.maxSeats
        ? 'Full house on the trading floor'
        : `${seated} traders take their seats`;
  const deck = youAreHost
    ? 'You’re the host. Share the code, then open the market when everyone is in.'
    : `Waiting for ${host?.name ?? 'the host'} to open the market.`;

  return (
    <div
      className="lobby"
      data-theme-id={theme.id}
      data-desk={theme.desk}
      style={themeStyle(theme)}
    >
      <header className="lt-mast">
        <p className="lt-mast-name">{theme.masthead}</p>
        <p className="lt-dateline">
          <span>{room.settings.visibility === 'private' ? 'Private room' : 'Public room'}</span>
          <span>
            {seated} of {room.settings.maxSeats} seats
          </span>
          <span>Play money only</span>
        </p>
      </header>

      {theme.extras.ticker ? (
        <p className="lt-ticker">
          <span className="lt-ticker-flag">Breaking</span>
          <span className="lt-ticker-items">
            {news.length > 0
              ? news.map((item) => item.text).join(' · ')
              : `Room ${room.code} open for trading · Opening prices below`}
          </span>
        </p>
      ) : null}

      <div className="lt-page">
        <div className="lt-toolbar">
          <div>
            <p className="lt-kicker">Room code</p>
            <h1 className="lt-code">{room.code}</h1>
          </div>
          <div className="lt-actions">
            <button
              type="button"
              onClick={() => {
                copy(room.code, 'Room code copied.');
              }}
              className="lt-btn"
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              Copy code
            </button>
            <button
              type="button"
              onClick={() => {
                copy(`${window.location.origin}/room/${room.code}`, 'Invite link copied.');
              }}
              className="lt-btn lt-btn-primary"
            >
              <Link2 className="h-4 w-4" aria-hidden="true" />
              Copy invite link
            </button>
            <label className="sr-only" htmlFor="lobby-theme">
              Table theme
            </label>
            <select
              id="lobby-theme"
              className="lt-select"
              value={theme.id}
              onChange={(event) => {
                saveLobbyThemeId(event.target.value as LobbyThemeId);
              }}
            >
              {LOBBY_THEMES.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                setMuted(!soundOff);
                if (soundOff) playSound('arrive');
              }}
              aria-pressed={!soundOff}
              aria-label={soundOff ? 'Turn sound on' : 'Turn sound off'}
              title={soundOff ? 'Sound is off' : 'Sound is on'}
              className="lt-btn"
            >
              {soundOff ? (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {offline ? (
          <p className="lt-bar" role="status">
            Connection lost. Reconnecting… your seat is kept for you.
          </p>
        ) : null}

        {theme.extras.headline ? (
          <div>
            <h2 className="lt-headline">{headline}</h2>
            <p className="lt-deck">{deck}</p>
          </div>
        ) : null}

        <div className="lt-quotes" aria-label="Opening prices">
          {COMPANIES.map((company) => (
            <div key={company.id} className="lt-quote" title={company.name}>
              <span className="lt-quote-ticker">{company.ticker}</span>
              <span className="lt-quote-price">{formatRupees(company.openingPrice)}</span>
            </div>
          ))}
        </div>

        <div className="lt-columns">
          <section aria-labelledby="traders-heading">
            <h2 id="traders-heading" className="lt-section-title">
              On the trading floor
              <small>
                {seated} of {room.settings.maxSeats}
              </small>
            </h2>
            <ol className="lt-desks">
              {room.seats.map((member, seat) => (
                <TraderDesk
                  // Seats are fixed positions, so their index is a stable key.
                  key={seat}
                  member={member}
                  seat={seat}
                  isYou={member?.memberId === you.memberId}
                  stampHost={theme.extras.stamp}
                  onKick={member ? kickFor(member) : undefined}
                />
              ))}
            </ol>
            <div className="lt-actions mt-5">
              {you.role === 'spectator' ? (
                <button
                  type="button"
                  onClick={() => void send('room:takeSeat')}
                  className="lt-btn lt-btn-primary"
                >
                  <Armchair className="h-4 w-4" aria-hidden="true" />
                  Take a seat
                </button>
              ) : (
                <button type="button" onClick={() => void send('room:spectate')} className="lt-btn">
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  Watch instead
                </button>
              )}
              <button type="button" onClick={() => void leave()} className="lt-btn">
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Leave room
              </button>
            </div>

            <PressGallery
              spectators={room.spectators}
              capacity={MAX_SPECTATORS}
              youId={you.memberId}
              kickFor={kickFor}
            />
          </section>

          <aside>
            <section aria-labelledby="settings-heading" className="lt-panel">
              <h2 id="settings-heading" className="lt-section-title">
                Table settings
              </h2>
              <TableSettings room={room} isHost={youAreHost} onStatus={setStatus} />
            </section>

            <RoomChat messages={chat} you={you.memberId} />
          </aside>
        </div>

        <div className="lt-bar">
          <p>{deck}</p>
          {youAreHost && room.status === 'lobby' ? (
            <button
              type="button"
              onClick={() => void hostAction('room:start')}
              className="lt-btn lt-btn-primary"
            >
              Open the Market
            </button>
          ) : null}
        </div>
        <p role="status" className="lt-status">
          {status}
        </p>
      </div>

      {room.status === 'countdown' && room.startsAt !== null
        ? createPortal(
            <Countdown
              startsAt={room.startsAt}
              serverNow={() => store.getState().serverNow()}
              onCancel={youAreHost ? () => void hostAction('room:cancelStart') : undefined}
            />,
            document.body,
          )
        : null}
    </div>
  );
}
