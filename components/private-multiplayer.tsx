'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { ArrowRight, Clipboard, Clock3, Crown, Radio, Trophy, UsersRound } from 'lucide-react';
import { categories, generatedDifficulty } from '@/lib/game/schema';
import {
  defaultSettings,
  roomCode,
  type RoomCommand,
  type RoomResponse,
  type RoomSettings,
  type RoomView,
} from '@/lib/multiplayer/contracts';
import { divisionIndex, divisions } from '@/lib/competitive/contracts';
import { RankEmblem } from './rank-emblem';
import { AccountFrame } from './account-frame';

const path = '/api/multiplayer';
const storage = 'buzzillion:private-room';
const messages: Record<string, string> = {
  accepted: 'Answer locked in.',
  wrong_answer: 'That answer is not on the list. Try another.',
  already_submitted: 'Your answer is already locked in.',
  round_closed: 'This round is closed.',
  slow_down: 'Too many guesses. Wait a few seconds.',
  not_ready: 'At least two connected players must be ready.',
  host_only: 'Only the lobby host can do that.',
  public_locked: 'Public match settings are locked.',
  stale: 'The lobby changed. Review the latest settings and try again.',
  invalid_settings: 'Check the room settings.',
  settings_conflict: 'The settings conflict with players already in the room.',
  already_started: 'The match has already started.',
  deck_unavailable: 'There are too few verified questions for those filters and round count.',
};
class RoomError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function RoomFields({ value, change }: { value: RoomSettings; change: (value: RoomSettings) => void }) {
  return (
    <div className="mp-fields">
      <label>
        Rounds
        <select
          value={value.rounds}
          onChange={(e) => change({ ...value, rounds: Number(e.target.value) as RoomSettings['rounds'] })}
        >
          {[5, 7, 10, 15].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <label>
        Seconds per round
        <select
          value={value.seconds}
          onChange={(e) => change({ ...value, seconds: Number(e.target.value) as RoomSettings['seconds'] })}
        >
          {[15, 25, 30, 45].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <label>
        Maximum players
        <select
          value={value.maxPlayers}
          onChange={(e) => change({ ...value, maxPlayers: Number(e.target.value) })}
        >
          {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <label>
        Category
        <select
          value={value.filters.category ?? ''}
          onChange={(e) =>
            change({
              ...value,
              filters: { ...value.filters, category: categories.find((v) => v === e.target.value) },
            })
          }
        >
          <option value="">All categories</option>
          {categories.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      <label>
        Difficulty
        <select
          value={value.filters.difficulty ?? ''}
          onChange={(e) =>
            change({
              ...value,
              filters: { ...value.filters, difficulty: generatedDifficulty.find((v) => v === e.target.value) },
            })
          }
        >
          <option value="">All difficulties</option>
          {generatedDifficulty.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      <label className="check-row">
        <input
          type="checkbox"
          checked={value.guests}
          onChange={(e) => change({ ...value, guests: e.target.checked })}
        />{' '}
        Allow guests
      </label>
    </div>
  );
}

function Scoring() {
  return (
    <details className="mp-scoring">
      <summary>How scoring works</summary>
      <p>
        A valid answer earns 40 points, up to 20 provisional rarity points, and a room bonus based on how many
        players gave a different valid answer. Aliases count as the same answer.
      </p>
      <p>
        With two players, different answers add 13 points each. If both give the same answer, the room bonus is
        zero. Wrong or unanswered rounds earn zero. Equal scores share a rank.
      </p>
    </details>
  );
}

function Standings({
  room,
  lobby = false,
  remove,
}: {
  room: RoomView;
  lobby?: boolean;
  remove?: (id: string) => void;
}) {
  return (
    <section className="panel player-panel">
      <h2>
        {lobby ? <UsersRound size={18} /> : <Trophy size={18} />} {lobby ? 'Players' : 'Standings'}
      </h2>
      <ol className="mp-members">
        {room.members.map((member) => (
          <li key={member.id}>
            <div>
              {member.place > 0 && <strong className="accent-text">#{member.place} </strong>}
              <strong>{member.name}</strong>
              {member.id === room.host && <Crown size={15} aria-label="Host" />}
              {member.id === room.me && <small>You</small>}
              {member.guest && <small>Guest</small>}
            </div>
            <div>
              {member.spectator ? (
                <small>Spectating</small>
              ) : !member.connected ? (
                <small>Disconnected</small>
              ) : lobby ? (
                <small className={member.ready ? 'accent-text' : ''}>
                  {member.ready ? 'Ready' : 'Not ready'}
                </small>
              ) : room.phase === 'question' && member.submitted ? (
                <small>Submitted</small>
              ) : null}
              {!lobby && !member.spectator && <strong>{member.score} pts</strong>}
              {remove && member.id !== room.me && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => remove(member.id)}
                  aria-label={`Remove ${member.name}`}
                >
                  Remove
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Lobby({ room, busy, send }: { room: RoomView; busy: boolean; send: (cmd: RoomCommand) => void }) {
  const [settings, setSettings] = useState(room.settings);
  const [copy, setCopy] = useState('');
  const me = room.members.find((member) => member.id === room.me);
  const host = room.me === room.host;
  const ready = room.members.length >= 2 && room.members.every((member) => member.ready && member.connected);
  const invitation = `/multiplayer?room=${room.code}`;
  const changed = JSON.stringify(settings) !== JSON.stringify(room.settings);
  return (
    <div className="mp-layout">
      <section className="panel player-panel">
        <p className="eyebrow">
          <span className="status-dot" /> PRIVATE LOBBY
        </p>
        <h1>Room {room.code}</h1>
        <p className="subheading">
          {room.members.length} / {room.settings.maxPlayers} seats · {room.settings.rounds} rounds ·{' '}
          {room.settings.seconds}s per round
        </p>
        <p className="subheading">
          {room.settings.filters.category ?? 'All categories'} ·{' '}
          {room.settings.filters.difficulty ?? 'All difficulties'} ·{' '}
          {room.settings.guests ? 'Guests allowed' : 'Verified accounts only'}
        </p>
        <div className="mp-actions">
          <button
            className="secondary"
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(new URL(invitation, window.location.origin).href);
                setCopy('Invitation copied.');
              } catch {
                setCopy('Copy the invitation link instead.');
              }
            }}
          >
            <Clipboard size={16} /> Copy invitation
          </button>
          <Link href={invitation} className="text-button">
            Invitation link
          </Link>
        </div>
        <p role="status" className="subheading">
          {copy}
        </p>
        <h2 className="account-spaced">Ready check</h2>
        <p className="subheading">Each player must be connected and ready before the host can start.</p>
        <div className="mp-actions">
          <button
            className="secondary"
            aria-pressed={!!me?.ready}
            disabled={busy}
            onClick={() => send({ action: 'ready', roomId: room.id, ready: !me?.ready })}
          >
            {me?.ready ? 'Mark not ready' : 'Mark ready'}
          </button>
          {host && (
            <button
              className="primary"
              disabled={busy || !ready || changed}
              onClick={() => send({ action: 'start', roomId: room.id, version: room.version })}
            >
              Start match <ArrowRight size={17} />
            </button>
          )}
        </div>
        {host && (
          <details className="mp-scoring">
            <summary>Host settings</summary>
            <form
              className="account-form"
              onSubmit={(e) => {
                e.preventDefault();
                send({ action: 'settings', roomId: room.id, settings, version: room.version });
              }}
            >
              <RoomFields value={settings} change={setSettings} />
              <button className="secondary" disabled={busy || !changed}>
                Save room settings
              </button>
              <p className="subheading">Changing settings clears ready states.</p>
            </form>
          </details>
        )}
        <Scoring />
      </section>
      <Standings
        room={room}
        lobby
        remove={host && !busy ? (id) => send({ action: 'remove', roomId: room.id, target: id }) : undefined}
      />
    </div>
  );
}

function timerSeconds(room: RoomView, received: number) {
  return room.deadline
    ? Math.max(
        0,
        Math.ceil(
          (Date.parse(room.deadline) - Date.parse(room.serverTime) - (performance.now() - received)) / 1000,
        ),
      )
    : 0;
}

function Round({
  room,
  seconds,
  busy,
  send,
}: {
  room: RoomView;
  seconds: number;
  busy: boolean;
  send: (cmd: RoomCommand) => void;
}) {
  const [answer, setAnswer] = useState('');
  const me = room.members.find((member) => member.id === room.me);
  const round = room.results.find((result) => result.round === room.round);
  return (
    <div className="mp-layout">
      <section className="panel player-panel">
        <p className="eyebrow">
          ROUND {room.round} / {room.settings.rounds}
        </p>
        <p className="mp-timer" role="timer" aria-label="Time remaining">
          <Clock3 size={17} />
          {seconds}s
        </p>
        {room.phase === 'countdown' ? (
          <>
            <h1>{room.round === 1 ? (room.mode ? 'Match lobby' : 'Get ready') : 'Next round'}</h1>
            <p className="subheading">The question opens when the countdown ends.</p>
          </>
        ) : (
          <>
            <h1>{room.question?.prompt}</h1>
            <p className="subheading">
              {room.question?.category} · {room.question?.difficulty}
            </p>
          </>
        )}
        {room.phase === 'question' &&
          (me?.spectator ? (
            <p className="account-notice">You are spectating.</p>
          ) : me?.submitted ? (
            <p className="account-notice">Answer locked in. Results appear when time is up.</p>
          ) : (
            <form
              className="account-form"
              onSubmit={(e) => {
                e.preventDefault();
                send({ action: 'submit', roomId: room.id, round: room.round, answer });
              }}
            >
              <label htmlFor="mp-answer">Your answer</label>
              <input
                id="mp-answer"
                placeholder="Type your answer…"
                autoComplete="off"
                maxLength={120}
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
              />
              <button className="primary" disabled={busy || seconds === 0 || !answer.trim()}>
                Submit answer <ArrowRight size={16} />
              </button>
            </form>
          ))}
        {room.phase === 'reveal' && round && (
          <div className="account-spaced">
            <h2>Round results</h2>
            <p className="subheading">
              You earned {round.scores.find((score) => score.id === room.me)?.points ?? 0} points.
            </p>
            {round.distribution.length ? (
              <ul className="account-match-list">
                {round.distribution.map((row) => (
                  <li key={row.answer}>
                    <span>{row.answer}</span>
                    <strong>
                      {row.count} {row.count === 1 ? 'player' : 'players'}
                    </strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="subheading">No valid answers were submitted.</p>
            )}
          </div>
        )}
      </section>
      <Standings room={room} />
    </div>
  );
}

function Final({ room }: { room: RoomView }) {
  const rating = room.rating;
  const tier = rating ? divisionIndex(rating.after) : 0;
  const podium = room.members.filter((member) => member.place > 0 && member.place <= 3);
  return (
    <div className="mp-layout">
      <section className="panel player-panel">
        <p className="eyebrow">{room.mode === 'ranked' ? 'RANKED' : room.mode === 'casual' ? 'CASUAL' : 'PRIVATE MULTIPLAYER'}</p>
        <h1>Final results</h1>
        {rating && <div className="competitive-rating">
          <RankEmblem tier={tier}/>
          <div><strong>{divisions[tier].label} · {rating.after} rating</strong>
            <p className="subheading">{rating.rated
              ? `${rating.after >= rating.before ? '+' : ''}${rating.after-rating.before} rating · ${Math.min(rating.placements,rating.placementTarget)}/${rating.placementTarget} placements`
              : rating.reason === 'low_participation' ? 'No rating change · too few active players scored'
                : 'No rating change · recent opponent limit'}</p>
            {rating.abandoned && <p className="subheading">Abandonment recorded. A 10-minute Ranked cooldown applies.</p>}
          </div>
        </div>}
        <ol className="mp-podium">
          {podium.map((member) => (
            <li key={member.id}>
              <Trophy size={18} />
              <strong>
                #{member.place} {member.name}
              </strong>
              <span>{member.score} pts</span>
            </li>
          ))}
        </ol>
        {!!room.xp && <p className="account-notice">+{room.xp} private multiplayer XP</p>}
        <h2 className="account-spaced">Match breakdown</h2>
        {room.results.map((round) => (
          <details className="result-round" key={round.round}>
            <summary>
              Round {round.round} · {round.question.prompt}
            </summary>
            <ul className="account-match-list">
              {round.scores.map((score) => (
                <li key={score.id}>
                  <span>{room.members.find((member) => member.id === score.id)?.name ?? 'Player'}</span>
                  <span>{score.answer}</span>
                  <strong>{score.points} pts</strong>
                </li>
              ))}
            </ul>
            {!round.scores.length && <p className="subheading">No valid answers.</p>}
          </details>
        ))}
        <Scoring />
      </section>
      <Standings room={room} />
    </div>
  );
}

export function PrivateMultiplayer({ enabled, invite, publicRoom }: { enabled: boolean; invite: string; publicRoom?: string }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [code, setCode] = useState(invite);
  const [settings, setSettings] = useState(defaultSettings);
  const [room, setRoom] = useState<RoomView>();
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [network, setNetwork] = useState<'polling' | 'live' | 'retrying'>('polling');
  const [realtime, setRealtime] = useState<RoomResponse['realtime']>();
  const requestId = useRef<string>(undefined);
  const creating = useRef<string>(undefined);
  const snapshot = useRef<{ room: RoomView; received: number } | undefined>(undefined);
  const mutation = useRef(false);
  const pendingSync = useRef(false);
  const end = useCallback(() => {
    snapshot.current = undefined;
    setRoom(undefined);
    setRealtime(undefined);
    if (publicRoom) return;
    try {
      localStorage.removeItem(storage);
    } catch {
      /* Offline browsers can use invite codes. */
    }
  }, [publicRoom]);
  const send = useCallback(
    async (cmd: RoomCommand) => {
      const syncing = cmd.action === 'sync';
      if (syncing ? pendingSync.current || mutation.current : mutation.current) return;
      if (syncing) pendingSync.current = true;
      else {
        mutation.current = true;
        setBusy(true);
        setError('');
        setNotice('');
      }
      try {
        const response = await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(cmd),
          signal: AbortSignal.timeout(12_000),
        });
        const data = await response.json();
        if (!response.ok)
          throw new RoomError(response.status, data.error ?? 'The room is temporarily unavailable.');
        if (cmd.action === 'leave') {
          end();
          if (publicRoom) router.replace('/matchmaking');
          return;
        }
        if (syncing && mutation.current) return;
        const value = data as RoomResponse;
        if (Boolean(value.view.mode) !== Boolean(publicRoom)) throw new RoomError(404, 'This match is unavailable.');
        const previous = snapshot.current;
        if (syncing && (previous ? previous.room.id !== cmd.roomId : !cmd.connect)) return;
        if (cmd.action === 'create') requestId.current = undefined;
        if (value.realtime) setRealtime((old) => (old?.token === value.realtime?.token ? old : value.realtime));
        if (!previous || previous.room.id !== value.view.id || previous.room.version <= value.view.version) {
          snapshot.current = { room: value.view, received: performance.now() };
          setRoom(value.view);
          setSeconds(timerSeconds(value.view, snapshot.current.received));
          try {
            if (!publicRoom) localStorage.setItem(storage, JSON.stringify({ id: value.view.id, code: value.view.code }));
          } catch {
            /* Rejoin via invite. */
          }
        }
        setNetwork((old) => (old === 'retrying' ? 'polling' : old));
        setError('');
        if (!syncing && value.notice) setNotice(messages[value.notice] ?? 'The room changed. Try again.');
      } catch (cause) {
        if (cause instanceof RoomError && (cause.status === 404 || cause.status === 401) && 'roomId' in cmd)
          end();
        else if (syncing) setNetwork('retrying');
        setError(cause instanceof RoomError ? cause.message : 'Connection interrupted. Try again shortly.');
      } finally {
        if (syncing) pendingSync.current = false;
        else {
          mutation.current = false;
          setBusy(false);
        }
      }
    },
    [end, publicRoom, router],
  );

  useEffect(() => {
    if (!enabled) return;
    const handle = window.requestAnimationFrame(() => {
      if (publicRoom) {
        void send({action:'sync',roomId:publicRoom,connect:true});
        return;
      }
      try {
        const saved = JSON.parse(localStorage.getItem(storage) ?? 'null');
        if (typeof saved?.id === 'string' && (!invite || saved.code === invite))
          void send({ action: 'sync', roomId: saved.id, connect: true });
      } catch {
        /* Invalid local storage can be ignored. */
      }
    });
    return () => window.cancelAnimationFrame(handle);
  }, [enabled, invite, publicRoom, send]);

  const roomId = room?.id;
  const expires = realtime?.expires;
  useEffect(() => {
    if (!roomId) return;
    let due = 0;
    const tick = () => {
      const local = snapshot.current;
      if (!local) return;
      const left = timerSeconds(local.room, local.received);
      setSeconds(left);
      if (local.room.deadline && left === 0 && performance.now() >= due) {
        due = performance.now() + 750;
        void send({ action: 'sync', roomId });
      }
    };
    const timer = window.setInterval(tick, 200);
    const heartbeat = window.setInterval(
      () => void send({ action: 'sync', roomId, connect: !!expires && expires - Date.now() / 1000 < 35 }),
      5000,
    );
    const focus = () => void send({ action: 'sync', roomId });
    window.addEventListener('focus', focus);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(heartbeat);
      window.removeEventListener('focus', focus);
    };
  }, [roomId, expires, send]);
  useEffect(() => {
    if (!roomId || !realtime) return;
    let stopped = false;
    const client = createClient(realtime.url, realtime.key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const channel = client.channel(`room:${roomId}`);
    void client.realtime
      .setAuth(realtime.token)
      .then(() => {
        if (stopped) return;
        channel
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'mp_signals', filter: `room_id=eq.${roomId}` },
            () => {
              void send({ action: 'sync', roomId });
            },
          )
          .subscribe((status) => {
            if (!stopped) setNetwork(status === 'SUBSCRIBED' ? 'live' : 'polling');
          });
      })
      .catch(() => {
        if (!stopped) setNetwork('polling');
      });
    return () => {
      stopped = true;
      void client.removeChannel(channel);
    };
  }, [roomId, realtime, send]);

  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = roomCode.safeParse(code);
    if (!parsed.success) {
      setError('Enter a valid six-character invitation code.');
      return;
    }
    void send({ action: 'join', name, code: parsed.data });
  }

  return (
    <AccountFrame>
      <p className="eyebrow">
        <Radio size={15} /> {publicRoom ? room?.mode?.toUpperCase() ?? 'PUBLIC MATCH' : 'PRIVATE MULTIPLAYER'}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!enabled ? (
        <section className="panel player-panel account-spaced">
          <h1>Private rooms are offline</h1>
          <p className="subheading">Room play needs a Supabase connection. Guest Classic remains available.</p>
          <Link href="/" className="primary account-spaced">
            Play Classic
          </Link>
        </section>
      ) : !room && publicRoom ? (
        <section className="panel player-panel account-spaced">
          <h1>{error ? 'Match unavailable' : 'Connecting to the match'}</h1>
          <p className="subheading" role="status">{error ? 'Return to the queue or retry with the same session.' : 'Restoring your room from the server…'}</p>
          <div className="competitive-actions account-spaced">
            <Link className="secondary" href="/matchmaking">Back to matchmaking</Link>
            {error && <button className="text-button" onClick={() => void send({action:'sync',roomId:publicRoom,connect:true})}>Retry connection</button>}
          </div>
        </section>
      ) : !room ? (
        <section className="mp-welcome">
          <h1>Play with friends</h1>
          <p className="subheading">
            Invite up to 12 players and answer the same question against the same clock.
          </p>
          <div className="account-form mp-name">
            <label>
              Display name
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                minLength={2}
                maxLength={20}
                pattern="[A-Za-z0-9_ \-]+"
                autoComplete="nickname"
                placeholder="Your hive name"
              />
            </label>
          </div>
          <div className="mp-layout account-spaced">
            <section className="panel player-panel">
              <h2>Join a room</h2>
              <form className="account-form" onSubmit={join}>
                <label>
                  Room code
                  <input
                    value={code}
                    onChange={(event) => setCode(event.target.value.toUpperCase())}
                    maxLength={6}
                    required
                    autoComplete="off"
                    placeholder="ABCD23"
                  />
                </label>
                <button className="primary" disabled={busy || name.trim().length < 2}>
                  {busy ? 'Connecting…' : 'Join room'} <ArrowRight size={16} />
                </button>
                <p className="subheading">If a match has started and there’s an open seat, you’ll spectate.</p>
              </form>
            </section>
            <section className="panel player-panel">
              <h2>Create a room</h2>
              <form
                className="account-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const draft = JSON.stringify([name, settings]);
                  if (creating.current !== draft) {
                    creating.current = draft;
                    requestId.current = undefined;
                  }
                  requestId.current ??= crypto.randomUUID();
                  void send({ action: 'create', name, requestId: requestId.current, settings });
                }}
              >
                <RoomFields value={settings} change={setSettings} />
                <button className="primary" disabled={busy || name.trim().length < 2}>
                  Create private room <ArrowRight size={16} />
                </button>
              </form>
            </section>
          </div>
          <Scoring />
          <Link className="text-button account-spaced" href="/matchmaking">Find a public match <ArrowRight size={16}/></Link>
        </section>
      ) : (
        <>
          <div className="mp-toolbar">
            <p role="status">
              {network === 'live'
                ? 'Live updates connected'
                : network === 'retrying'
                  ? 'Connection interrupted · reconnecting'
                  : 'Synced by polling'}
            </p>
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                if (room.mode === 'ranked' && room.phase !== 'results') setConfirmLeave(true);
                else void send({ action: 'leave', roomId: room.id });
              }}
            >
              Leave room
            </button>
          </div>
          {confirmLeave && room.phase !== 'results' && <section className="panel player-panel account-spaced" role="alert">
            <h2>Leave this ranked match?</h2>
            <p className="subheading">Leaving records an abandonment and a 10-minute ranked cooldown. In a rated match, abandonment places you below finishers.</p>
            <div className="competitive-actions account-spaced">
              <button className="secondary" onClick={() => setConfirmLeave(false)}>Keep playing</button>
              <button className="text-button" disabled={busy} onClick={() => void send({action:'leave',roomId:room.id})}>Confirm leave</button>
            </div>
          </section>}
          {room.phase === 'results' && room.mode && <Link href="/matchmaking" className="text-button account-spaced">Find another match <ArrowRight size={16}/></Link>}
          {notice && (
            <p className="account-notice" role="status">
              {notice}
            </p>
          )}
          {room.phase === 'lobby' ? (
            <Lobby key={JSON.stringify(room.settings)} room={room} busy={busy} send={send} />
          ) : room.phase === 'results' ? (
            <Final room={room} />
          ) : (
            <Round key={room.round} room={room} seconds={seconds} busy={busy} send={send} />
          )}
        </>
      )}
    </AccountFrame>
  );
}
