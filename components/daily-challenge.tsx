'use client';

import Link from 'next/link';
import { ArrowRight, CalendarDays, Flame, Share2, Trophy } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { dailyRoundSeconds, dailyRounds, dailyShareText, type DailyAttempt, type DailyCommand, type DailyOverview } from '@/lib/daily/contracts';
import { accountRequest } from './account-client';
import { AccountFrame } from './account-frame';
import { cosmeticThemeStyle, CosmeticReveal } from './cosmetic-art';
import { useCosmeticPresentation } from './use-cosmetics';
import { RoundTimer } from './round-timer';
import { FeedbackLink } from './feedback-link';
import styles from './daily-challenge.module.css';

const path = '/api/daily';
const outcomeText = { correct: 'Correct', incorrect: 'Incorrect', timeout: 'Time’s up', skipped: 'Skipped' };
const formatDate = (day: string) => new Intl.DateTimeFormat('en', {
  month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
}).format(new Date(day + 'T00:00:00Z'));

export function DailyChallenge({ offline }: { offline?: string }) {
  const [overview, setOverview] = useState<DailyOverview>();
  const [shownKind, setShownKind] = useState<DailyAttempt['kind']>();
  const [loading, setLoading] = useState(!offline);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [answer, setAnswer] = useState('');
  const [clock, setClock] = useState(0);
  const [copied, setCopied] = useState(false);
  const [shareText, setShareText] = useState('');
  const [reload, setReload] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);
  const clockBase = useRef({ server: 0, received: 0 });
  const autoSync = useRef('');
  const autoReset = useRef('');
  const pendingStart = useRef<{ kind: DailyAttempt['kind']; day: string; id: string }>(undefined);
  const { equipped: equipment, reducedMotion } = useCosmeticPresentation(overview?.profile === true);
  const attempt = overview && (shownKind
    ? overview[shownKind]
    : overview.practice?.phase === 'question' || overview.practice?.phase === 'reveal'
      ? overview.practice
      : overview.official ?? overview.practice);
  const deadline = attempt?.deadline ? Date.parse(attempt.deadline) : 0;
  const seconds = Math.min(dailyRoundSeconds, Math.max(0, Math.ceil((deadline - clock) / 1000)));

  const updateClock = useCallback((serverNow: string) => {
    const server = Date.parse(serverNow);
    clockBase.current = { server, received: performance.now() };
    setClock(server);
  }, []);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const overview = await accountRequest<DailyOverview>(path, undefined, signal);
    if (!signal?.aborted) {
      updateClock(overview.serverNow);
      setOverview(overview);
      setError('');
    }
  }, [updateClock]);

  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    const frame = requestAnimationFrame(() => {
      setLoading(true);
      void refresh(controller.signal).catch((error: Error) => {
        if (!controller.signal.aborted) setError(error.message);
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    });
    return () => { controller.abort(); cancelAnimationFrame(frame); };
  }, [offline, refresh, reload]);

  useEffect(() => {
    if (!overview) return;
    const timer = window.setInterval(() => {
      const { server, received } = clockBase.current;
      if (server) setClock(server + performance.now() - received);
    }, deadline ? 250 : 1000);
    return () => window.clearInterval(timer);
  }, [overview, deadline]);

  const phase = attempt?.phase;
  const round = attempt?.round;
  const id = attempt?.id;
  useEffect(() => {
    if (id) heading.current?.focus();
  }, [id, phase, round]);

  const play = useCallback(async (cmd: DailyCommand) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const { attempt } = await accountRequest<{ attempt: DailyAttempt }>(path, cmd);
      updateClock(attempt.serverNow);
      setOverview(current => current?.day === attempt.day ? { ...current, [attempt.kind]: attempt } : current);
      setShownKind(attempt.kind);
      setAnswer('');
      setCopied(false);
      setShareText('');
      if (cmd.action === 'official' || cmd.action === 'practice') pendingStart.current = undefined;
      if ((attempt.phase === 'complete' && attempt.kind === 'official') || attempt.phase === 'expired') {
        await refresh();
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Daily Challenge is temporarily unavailable.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [refresh, updateClock]);

  const day = overview?.day;
  const reset = overview ? Date.parse(overview.resetsAt) : 0;
  const dayExpired = !!reset && clock >= reset;
  useEffect(() => {
    if (!day || busy || !dayExpired || autoReset.current === day) return;
    const timeout = window.setTimeout(() => {
      autoReset.current = day;
      void refresh().then(() => setShownKind(undefined)).catch((error: Error) => setError(error.message));
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [busy, day, dayExpired, refresh]);

  useEffect(() => {
    if (busy || dayExpired || !id || phase !== 'question' || seconds !== 0 || !deadline) return;
    const key = id + ':' + deadline;
    if (autoSync.current === key) return;
    const timeout = window.setTimeout(() => {
      autoSync.current = key;
      void play({ action: 'sync', attemptId: id });
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [busy, dayExpired, deadline, id, phase, play, seconds]);

  function start(kind: DailyAttempt['kind']) {
    if (!day) return;
    if (pendingStart.current?.kind !== kind || pendingStart.current.day !== day) {
      pendingStart.current = { kind, day, id: crypto.randomUUID() };
    }
    return play({ action: kind, day, requestId: pendingStart.current.id });
  }

  async function share(result: DailyAttempt) {
    const text = dailyShareText(result, new URL('/daily', window.location.origin).href);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setShareText(text);
    }
  }

  return <AccountFrame reducedMotion={reducedMotion}>
    <header className={styles.header}>
      <div>
        <p className="eyebrow"><CalendarDays size={16} aria-hidden="true"/> Daily trivia</p>
        <h1>Daily Challenge</h1>
        <p className="subheading">Seven rounds. One official attempt per UTC day.</p>
      </div>
      {overview && <div className={styles.day}>
        <time dateTime={overview.day}>{formatDate(overview.day)}</time>
        <small>Resets at 00:00 UTC</small>
      </div>}
    </header>

    {offline ? <section className="panel player-panel" role="status">
      <h2>Daily Challenge is offline</h2>
      <p className="subheading">{offline}</p>
      <div className={styles.actions}><Link className="secondary" href="/">Play Classic</Link></div>
    </section> : <>
      {loading && !overview && <p role="status">Loading today’s challenge…</p>}
      {error && <div className="error" role="alert">{error}
        <button type="button" disabled={busy} onClick={() => {
          if (attempt && day && clock < reset && attempt.phase !== 'expired') void play({ action: 'sync', attemptId: attempt.id });
          else setReload(count => count + 1);
        }}>Refresh challenge</button>
      </div>}
      {overview && <div className={styles.layout}>
        <div>
          {(!attempt || attempt.phase === 'expired') &&
            <section className="panel player-panel" aria-labelledby="daily-start">
              <h2 id="daily-start">Today’s challenge</h2>
              <p className="subheading">You get {dailyRoundSeconds} seconds and one answer per round. Correct answers earn more points when they’re rarer.</p>
              <Link className="text-button support-link" href="/help?topic=daily">How Daily Challenge works <ArrowRight size={15} aria-hidden="true" /></Link>
              <div className={styles.actions}>
                {overview.profile ? <button className="primary" type="button" disabled={busy || loading || dayExpired} onClick={() => { void start('official'); }}>
                  Start official challenge <ArrowRight size={16} aria-hidden="true" />
                </button> : <>
                  <button className="primary" type="button" disabled={busy || loading || dayExpired} onClick={() => { void start('practice'); }}>Play practice</button>
                  <Link className="secondary" href={overview.account ? '/profile' : '/login'}>
                    {overview.account ? 'Create a player profile' : 'Sign in for official play'}
                  </Link>
                </>}
              </div>
              {!overview.profile && <p className={styles.note}>Practice uses a separate question set and earns no standings or streak credit.</p>}
            </section>}
          {attempt && (attempt.phase === 'question' || attempt.phase === 'reveal') &&
            <section className="panel question-panel" style={cosmeticThemeStyle(equipment.theme)} aria-labelledby="daily-round">
              <div className="question-meta">
                <span>{attempt.kind === 'official' ? 'Official challenge' : 'Practice'} · Round {attempt.round} of {dailyRounds}</span>
                <span className="score-label">{attempt.score} pts</span>
              </div>
              <div className="round-track" aria-hidden="true">
                {Array.from({ length: dailyRounds }, (_, i) => <span key={i} className={i + 1 < attempt.round ? 'past' : i + 1 === attempt.round ? 'current' : undefined}/>)}
              </div>
              {attempt.phase === 'question' && attempt.prompt ? <>
                <div className={styles.questionMeta}>
                  <span>{attempt.prompt.category} · {attempt.prompt.difficulty}</span>
                  <RoundTimer seconds={seconds} />
                </div>
                <h2 id="daily-round" ref={heading} tabIndex={-1} className={styles.question}>{attempt.prompt.text}</h2>
                <form className="answer-form" onSubmit={event => {
                  event.preventDefault();
                  if (!busy && seconds > 0 && answer.trim()) void play({ action: 'submit', attemptId: attempt.id, round: attempt.round, answer });
                }}>
                  <label htmlFor="daily-answer">Your answer</label>
                  <div className={'answer-controls ' + styles.answerControls}>
                    <input id="daily-answer" maxLength={96} autoComplete="off" spellCheck={false} enterKeyHint="go" value={answer} onChange={event => setAnswer(event.target.value)} disabled={busy || !seconds}/>
                    <button className="primary" type="submit" disabled={busy || !seconds || !answer.trim()}>Submit answer</button>
                  </div>
                </form>
                <button className={'text-button ' + styles.skip} type="button" disabled={busy || !seconds} onClick={() => {
                  void play({ action: 'skip', attemptId: attempt.id, round: attempt.round });
                }}>Skip round</button>
              </> : <>
                <CosmeticReveal id={equipment.reveal} />
                <h2 id="daily-round" ref={heading} tabIndex={-1} className={styles.question}>{outcomeText[attempt.results.at(-1)?.outcome ?? 'skipped']}</h2>
                <p className="subheading">{attempt.results.at(-1)?.points ?? 0} points this round</p>
                {attempt.results.at(-1)?.outcome === 'incorrect' && <p className="subheading">That answer wasn’t accepted. Daily rounds allow one guess.</p>}
                <button className="primary next" type="button" disabled={busy || dayExpired} onClick={() => {
                  void play({ action: 'next', attemptId: attempt.id, round: attempt.round });
                }}>Next round <ArrowRight size={16} aria-hidden="true"/></button>
                {attempt.feedbackContext && <div className="competitive-actions account-spaced"><FeedbackLink context={attempt.feedbackContext} /></div>}
              </>}
            </section>}
          {attempt?.phase === 'complete' &&
            <section className={'panel player-panel ' + styles.result} style={cosmeticThemeStyle(equipment.theme)} aria-labelledby="daily-result">
              <CosmeticReveal id={equipment.reveal} />
              <h2 id="daily-result" ref={heading} tabIndex={-1}><Trophy size={21} aria-hidden="true"/> {attempt.kind === 'official' ? 'Daily Challenge complete' : 'Practice complete'}</h2>
              <p className="result-score">{attempt.score} <span>pts</span></p>
              <p className="subheading">{attempt.correct} of {attempt.rounds} correct</p>
              <ul className={styles.outcomes} aria-label="Round results">
                {attempt.results.map((result, i) => <li key={i} title={outcomeText[result.outcome]} data-correct={result.outcome === 'correct'}>
                  <span aria-hidden="true">{result.outcome === 'correct' ? '✓' : '–'}</span>
                  <span className="sr-only">Round {i + 1} {outcomeText[result.outcome]}</span>
                </li>)}
              </ul>
              <div className={styles.actions}>
                <button className="primary" type="button" disabled={busy || dayExpired} onClick={() => { void start('practice'); }}>
                  {overview.practice && ['question', 'reveal'].includes(overview.practice.phase) ? 'Resume practice' : 'Play practice'}
                </button>
                {attempt.kind === 'official' ?
                  <button className="secondary" type="button" onClick={() => { void share(attempt); }}><Share2 size={16} aria-hidden="true"/> Copy share text</button> :
                  overview.official?.phase === 'complete' && <button className="secondary" type="button" onClick={() => setShownKind('official')}>View official result</button>}
              </div>
              {copied && <p className={styles.note} role="status">Copied your spoiler-free score.</p>}
              {shareText && <label className={styles.share}>Copy this spoiler-free score
                <textarea readOnly rows={3} value={shareText} onFocus={event => event.target.select()}/>
              </label>}
            </section>}
        </div>
        <aside className={styles.side}>
          {overview.profile && <section className="panel player-panel" aria-labelledby="daily-streak">
            <h2 id="daily-streak"><Flame size={19} aria-hidden="true" /> Your streak</h2>
            <p className={styles.streak}>{overview.streak} {overview.streak === 1 ? 'day' : 'days'}</p>
            <p className="subheading">Complete each UTC day’s official challenge to keep it going.</p>
          </section>}
          <section className="panel player-panel" aria-labelledby="daily-leaderboard">
            <h2 id="daily-leaderboard"><Trophy size={19} aria-hidden="true" /> Daily leaderboard</h2>
            {overview.rank !== null && <p className="subheading">Your rank among public scores is <strong>#{overview.rank}</strong>.</p>}
            {overview.leaderboard.length ? <table className={styles.leaderboard}>
              <thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">Score</th></tr></thead>
              <tbody>{overview.leaderboard.map(row => <tr key={row.username}><td>{row.rank}</td>
                <th scope="row"><Link href={'/players/' + row.username}>{row.username}</Link></th><td>{row.score} pts</td></tr>)}</tbody>
            </table> : <p className="subheading">No public scores yet today.</p>}
          </section>
        </aside>
      </div>}
    </>}
  </AccountFrame>;
}
