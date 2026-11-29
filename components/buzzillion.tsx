'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { AccountMenu } from './account-menu';
import { LegalLinks } from './legal-links';
import { RoundTimer } from './round-timer';
import { FeedbackLink } from './feedback-link';
import { CosmeticReveal, cosmeticThemeStyle } from './cosmetic-art';
import { useCosmeticPresentation } from './use-cosmetics';
import { achievementCatalog } from '@/lib/account/progression';
import type { SaveStatus } from '@/lib/account/completion';
import { MotionConfig, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowDownRight, ArrowLeft, ArrowRight, Award, BarChart3, BookOpen, CalendarDays, Check, ChevronRight, CircleHelp,
  Clock3, Gamepad2, History, Keyboard, Play, Settings2, SlidersHorizontal, Sparkles, Target, Trophy, UsersRound, Volume2, X, Zap,
} from 'lucide-react';
import { remainingSeconds, ROUND_COUNT, ROUND_MS, type GameCommand, type PublicGame } from '@/lib/game/engine';
import { categories, generatedDifficulty, type QuestionFilters } from '@/lib/game/schema';
import { emptySave, loadSave, recordMatch, writeSave, type Save } from '@/lib/progression';

type ClassicView = PublicGame & { saveStatus?: SaveStatus; unlockedAchievements?: readonly string[] };
type Screen = 'lobby' | 'game' | 'stats';
type Modal = 'help' | 'settings' | 'leave' | 'filters';
type Action = GameCommand | { type: 'start'; filters?: QuestionFilters };
const previews = [
  { title: 'Enhanced', description: 'Ten rounds with bee abilities, energy, and streak bonuses.', icon: Zap, color: 'gold' },
  { title: 'Multiplayer', description: 'Queue for Casual or Ranked, or invite friends to a private room.', icon: UsersRound, color: 'purple' },
  { title: 'Daily Challenge', description: 'Seven shared questions each UTC day. Play for a place on the daily leaderboard.', icon: CalendarDays, color: 'green' },
];

function Mark() {
  return <Image src="/mark.svg" width={35} height={35} alt="" priority />;
}

function Brand({ onClick }: { onClick: () => void }) {
  return <button className="brand" onClick={onClick}><Mark /><span>Buzzillion<span className="brand-dot">.</span></span></button>;
}

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  function dismiss() { dialog.current?.close(); close(); }
  return <dialog ref={dialog} className="dialog" aria-labelledby="modal-title" onCancel={event => { event.preventDefault(); dismiss(); }}>
    <div className="dialog-head"><h2 id="modal-title">{title}</h2><button type="button" className="icon-button" aria-label="Close dialog" onClick={dismiss}><X size={19} aria-hidden="true" /></button></div>
    {children}
  </dialog>;
}

function Lobby({ onStart, onFilters, filterActive, busy, best }: { onStart: () => void; onFilters: () => void; filterActive: boolean; busy: boolean; best: number | undefined }) {
  return <>
    <section className="hero" aria-labelledby="hero-title">
      <Image className="hero-art" src="/hive-art.webp" fill priority alt="" sizes="(max-width: 700px) 100vw, 1140px" />
      <div className="hero-shade" />
      <div className="hero-content">
        <p className="eyebrow"><span className="status-dot" /> BEE SWARM SIMULATOR TRIVIA</p>
        <h1 id="hero-title">How well do you<br className="desktop-break" /> know the <span>hive?</span></h1>
        <p className="hero-description">Seven questions. Better points for rarer answers.<br className="desktop-break" /> Put your Bee Swarm knowledge to the test.</p>
        <div className="hero-actions"><button className="primary hero-play" onClick={onStart} disabled={busy}><Play size={17} fill="currentColor" />{busy ? 'Starting…' : 'Play Classic'}<ArrowRight size={19} className="cta-arrow" /></button>
        <button className="text-button filter-button" type="button" onClick={onFilters} data-active={filterActive}><SlidersHorizontal size={16} /> Filters</button></div>
        <div className="hero-meta">
          <span><Target size={15} /> 7 questions</span><i /><span><Clock3 size={15} /> 25s per question</span>
        </div>
      </div>
    </section>

    <section className="mode-section" aria-labelledby="modes-title">
      <div className="section-heading"><h2 id="modes-title">Game modes</h2>
        {best !== undefined && <span className="best-label"><Trophy size={15} /> Personal best <strong>{best}</strong></span>}
      </div>
      <div className="mode-grid">
        <article className="mode-card classic-card">
          <div className="mode-top"><span className="mode-icon classic"><Play size={19} fill="currentColor" aria-hidden="true" /></span></div>
          <h3>Classic</h3><p>Seven quick-fire rounds. Find the answers worth the most points.</p>
          <button className="card-action" onClick={onStart} disabled={busy} aria-label="Start Classic from game modes">Play now <ArrowRight size={16} /></button>
        </article>
        {previews.map(({ title, description, icon: Icon, color }) => <article className="mode-card" key={title}>
          <div className="mode-top"><span className={`mode-icon ${color}`}><Icon size={20} /></span></div>
          <h3>{title}</h3><p>{description}</p>
          {title === 'Enhanced' && <Link href="/enhanced" className="card-action">Play Enhanced <ArrowRight size={16}/></Link>}
          {title === 'Daily Challenge' && <Link href="/daily" className="card-action">Play Daily Challenge <ArrowRight size={16}/></Link>}
          {title === 'Multiplayer' && <>
            <Link href="/matchmaking" className="card-action">Find a public match <ArrowRight size={16}/></Link>
            <Link href="/multiplayer" className="text-button support-link">Private rooms</Link>
          </>}
        </article>)}
      </div>
    </section>
    <nav className="progression-nav" aria-label="Player progression">
      <Link href="/season" className="panel"><Award size={22}/><span><strong>Season and missions</strong>
        <small>See your levels, missions, and free rewards.</small></span><ArrowRight size={17}/></Link>
      <Link href="/cosmetics" className="panel"><Sparkles size={22}/><span><strong>Cosmetic collection</strong>
        <small>Preview items and customize your profile.</small></span><ArrowRight size={17}/></Link>
    </nav>
  </>;
}

function breakdown(round: PublicGame['rounds'][number]) {
  return <div className="breakdown">
    <p className="breakdown-label">Accepted answers <span>Rarity points</span></p>
    <ul>{[...round.answers].sort((a, b) => b.points - a.points).map(answer => <li key={answer.label} data-mine={round.answer === answer.label}>
      <span>{round.answer === answer.label && <Check size={14} />}{answer.label}</span><strong>{answer.points} pts</strong>
    </li>)}</ul>
    <a href={round.source.url} target="_blank" rel="noreferrer">Question source <ArrowDownRight size={13} /></a>
  </div>;
}

function Gameplay({ game, seconds, busy, missed, reducedMotion, reveal, command, start, leave }: {
  game: ClassicView; seconds: number; busy: boolean; missed: boolean; reducedMotion: boolean;
  reveal?: string;
  command: (action: Action) => void; start: () => void; leave: () => void;
}) {
  const [answer, setAnswer] = useState('');
  const [lastGuess, setLastGuess] = useState('');
  const userReducedMotion = useReducedMotion();
  const animate = !reducedMotion && !userReducedMotion;
  const answerInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const revealHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    (game.phase === 'reveal' ? revealHeading : heading).current?.focus();
  }, [game.id, game.index, game.phase]);
  useEffect(() => {
    if (missed && game.phase === 'question') {
      answerInput.current?.focus();
      answerInput.current?.select();
    }
  }, [game.attempts, game.phase, missed]);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (answer.trim() && !busy && seconds > 0) {
      setLastGuess(answer);
      command({ type: 'submit', answer: answer.trim() });
    }
  };
  const invalid = missed && lastGuess === answer;
  const advance = () => {
    if (busy) return;
    setAnswer('');
    setLastGuess('');
    command({ type: 'next' });
  };

  const unlocked = achievementCatalog.filter(([id]) => game.unlockedAchievements?.includes(id));

  if (game.phase === 'results') return <section className="play-shell results-shell">
    <button className="text-button back" onClick={leave}><ArrowLeft size={16} /> Lobby</button>
    <div className="panel result-summary">
      <div className="large-icon"><Trophy size={28} /></div>
      <h1 tabIndex={-1} ref={heading}>Classic complete</h1>
      <p>{game.rounds.filter(round => round.outcome === 'correct').length} of 7 answered correctly</p>
      <motion.div initial={animate && { opacity: 0, scale: .9 }} animate={{ opacity: 1, scale: 1 }} className="result-score">{game.score}<span> / 700 pts</span></motion.div>
      <div className="result-actions"><button className="primary" onClick={start} disabled={busy}><Play size={16} fill="currentColor" /> Play again</button><button className="secondary" onClick={leave}>Back to lobby</button></div>
      {game.saveStatus === 'saved' && <p>Saved to your <Link className="account-inline-link" href="/profile">player profile</Link>.</p>}
      <div role="status" aria-live="polite">{unlocked.length > 0 && <motion.div className="result-unlocks"
        initial={animate && { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .24 }}>
        <strong>{unlocked.length === 1 ? 'Achievement unlocked' : 'Achievements unlocked'}</strong>
        <ul>{unlocked.map(([id, name]) => <li key={id}><Trophy size={15} aria-hidden="true" />{name}</li>)}</ul>
      </motion.div>}</div>
      {game.saveStatus === 'pending' && <div className="result-save" role="status"><p>Your account result is waiting to sync. Stay signed in and retry.</p>
        <button className="text-button" onClick={() => command({ type: 'next' })} disabled={busy}>Retry saving result</button></div>}
    </div>
    <div className="panel result-detail">
      <h2>Answer breakdown</h2><p>Points are based on the rarity weights used for this match.</p>
      {game.rounds.map((round, index) => <details key={round.question.id} className="result-round">
        <summary><span className="round-id">{String(index + 1).padStart(2, '0')}</span><span>{round.question.prompt}<small>{round.answer ?? (round.outcome === 'timeout' ? 'Time expired' : 'Skipped')}</small></span><strong>+{round.points}</strong><ChevronRight size={18} /></summary>
        {breakdown(round)}
      </details>)}
      {game.feedbackContext && <div className="competitive-actions account-spaced"><FeedbackLink context={game.feedbackContext} /></div>}
    </div>
  </section>;

  const round = game.phase === 'reveal' ? game.rounds.at(-1) : undefined;
  return <section className="play-shell">
    <button className="text-button back" onClick={leave}><ArrowLeft size={16} /> Leave match</button>
    <div className="play-top"><span className="eyebrow"><span className="status-dot" /> CLASSIC</span><span className="score-label"><Trophy size={17} /> {game.score} pts</span></div>
    <div className="round-track" aria-hidden="true">
      {Array.from({ length: ROUND_COUNT }, (_, index) => <span key={index} className={index === game.index ? 'current' : index < game.index ? 'past' : ''} />)}
    </div>
    <motion.div key={`${game.index}:${game.phase}`} className="panel question-panel" initial={animate && { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .19 }}>
      <div className="question-meta"><span>Round {game.index + 1} / {ROUND_COUNT}</span>{!round && <RoundTimer seconds={seconds} />}</div>
      {!round && <div className="timer-track" aria-hidden="true"><div className={seconds <= 5 ? 'urgent' : ''} style={{ width: `${seconds / (ROUND_MS / 1000) * 100}%` }} /></div>}
      <div className="question-tags"><span>{game.question.category}</span><span>{game.question.difficulty}</span></div>
      <h1 tabIndex={-1} ref={heading} aria-keyshortcuts={round ? undefined : 'Enter'} onKeyDown={event => {
        if (!round && event.key === 'Enter') { event.preventDefault(); answerInput.current?.focus(); }
      }}>{game.question.prompt}</h1>
      {round ? <>
        <div className="reveal-row">
          <CosmeticReveal id={reveal} />
          <div><h2 ref={revealHeading} tabIndex={-1} aria-keyshortcuts="Enter" onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); advance(); }
          }}>{round.outcome === 'correct' ? 'Correct!' : round.outcome === 'timeout' ? 'Time’s up' : 'Question skipped'}</h2><p>{round.answer ?? 'Explore the accepted answers below.'}</p></div>
          <motion.strong initial={animate && { opacity: 0, scale: .75 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', duration: .42 }}>+{round.points} <small>pts</small></motion.strong>
        </div>
        {breakdown(round)}
        <button className="primary next" disabled={busy} onClick={advance}>
          {game.index === ROUND_COUNT - 1 ? 'See results' : 'Next question'} <ArrowRight size={18} />
        </button>
        {game.feedbackContext && <div className="competitive-actions account-spaced"><FeedbackLink context={game.feedbackContext} /></div>}
      </> : <>
        <form onSubmit={submit} className="answer-form">
          <label htmlFor="answer">Your answer</label>
          <div className="answer-controls"><input ref={answerInput} id="answer" value={answer} onChange={event => setAnswer(event.target.value)} placeholder="Type your answer…" maxLength={120} autoComplete="off" spellCheck={false} enterKeyHint="go" aria-describedby="guess-feedback" aria-invalid={invalid || undefined} />
            <button className="primary" disabled={busy || !answer.trim() || seconds <= 0}>Submit <ArrowRight size={17} /></button></div>
          <p id="guess-feedback" aria-live="polite" aria-atomic="true" className={invalid ? 'miss' : undefined}>{invalid ? <>That answer isn’t on the list. Try another guess.<span className="sr-only"> Attempt {game.attempts}.</span></> : 'You can retry until time runs out.'}</p>
        </form>
        <button className="text-button skip" disabled={busy || seconds <= 0} onClick={() => command({ type: 'skip' })}>Skip question <ChevronRight size={16} /></button>
      </>}
    </motion.div>
    <p className="scoring-note"><CircleHelp size={15} aria-hidden="true" /> Rarer accepted answers earn more points.</p>
  </section>;
}

function Stats({ save, home }: { save: Save; home: () => void }) {
  const { history } = save;
  const best = history.reduce((highest, match) => Math.max(highest, match.score), 0);
  const average = history.length ? Math.round(history.reduce((sum, match) => sum + match.score, 0) / history.length) : 0;
  return <section className="play-shell stats-shell">
    <button className="text-button back" onClick={home}><ArrowLeft size={16} /> Lobby</button>
    <h1>My stats</h1><p className="subheading">Your Classic progress on this device.</p>
    <div className="stats-grid grid grid-cols-1 sm:grid-cols-3">
      <div className="panel stat"><Trophy size={20} /><p>Personal best</p><strong>{history.length ? best : '—'}</strong></div>
      <div className="panel stat"><BarChart3 size={20} /><p>Average score</p><strong>{history.length ? average : '—'}</strong></div>
      <div className="panel stat"><Gamepad2 size={20} /><p>Matches played</p><strong>{history.length}</strong></div>
    </div>
    <div className="panel history"><h2><History size={20} /> Match history</h2>
      {history.length ? <ul>{history.map(match => <li key={match.id}><div><strong>Classic</strong><small>{new Date(match.playedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</small></div><span>{match.correct}/7 correct</span><strong>{match.score} pts</strong></li>)}</ul> : <p>Finish a Classic game to see it here.</p>}
    </div>
  </section>;
}

function playTone(audio: AudioContext | undefined, success: boolean) {
  if (!audio || audio.state !== 'running') return;
  const gain = audio.createGain();
  const tone = audio.createOscillator();
  tone.type = 'sine';
  tone.frequency.setValueAtTime(success ? 523.25 : 220, audio.currentTime);
  tone.frequency.setValueAtTime(success ? 783.99 : 165, audio.currentTime + .085);
  gain.gain.setValueAtTime(.085, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .19);
  tone.connect(gain).connect(audio.destination);
  tone.start();
  tone.stop(audio.currentTime + .2);
}

export function Buzzillion({ accountsEnabled, betaFeedback }: { accountsEnabled: boolean; betaFeedback?: boolean }) {
  const { equipped: equipment, reducedMotion: accountReducedMotion } = useCosmeticPresentation(accountsEnabled);
  const [screen, setScreen] = useState<Screen>('lobby');
  const [filters, setFilters] = useState<QuestionFilters>({});
  const [modal, setModal] = useState<Modal | null>(null);
  const [save, setSave] = useState<Save>(emptySave);
  const [storageError, setStorageError] = useState(false);
  const [game, setGame] = useState<ClassicView>();
  const [received, setReceived] = useState(0);
  const [seconds, setSeconds] = useState(25);
  const [missed, setMissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const destination = useRef<Screen>('lobby');
  const audio = useRef<AudioContext>(undefined);
  const timerAttempt = useRef('');

  useEffect(() => {
    const sync = () => setSave(loadSave());
    const frame = requestAnimationFrame(sync);
    window.addEventListener('storage', sync);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('storage', sync); };
  }, []);

  const unlockAudio = () => {
    try {
      audio.current ??= new AudioContext();
      void audio.current.resume().catch(() => {});
    } catch { /* Optional Web Audio support. */ }
  };

  const command = useCallback(async (action: Action) => {
    if (pending.current || (action.type !== 'start' && !game)) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const body = action.type === 'start' ? action : { ...action, id: game?.id, revision: game?.revision };
      const response = await fetch('/api/classic', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(action.type === 'next' ? 12_000 : 8_000) });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.error ?? 'Could not reach Classic. Please try again.');
      }
      const next: ClassicView = await response.json();
      setReceived(performance.now());
      setSeconds(remainingSeconds(next.deadline, next.serverNow));
      setMissed(action.type === 'submit' && next.phase === 'question');
      if (next.phase === 'reveal' && game?.phase === 'question' && save.settings.sound) {
        playTone(audio.current, next.rounds.at(-1)?.outcome === 'correct');
      }
      if (next.phase === 'results' && next.saveStatus === 'local') {
        const current = loadSave();
        const updated = recordMatch({ ...save, history: current.history.length ? current.history : save.history }, {
          id: next.id, score: next.score, playedAt: new Date().toISOString(),
          correct: next.rounds.filter(round => round.outcome === 'correct').length,
        });
        setSave(updated);
        setStorageError(!writeSave(updated));
      }
      setGame(next);
      setScreen('game');
      if (action.type === 'start') window.scrollTo(0, 0);
    } catch (cause) {
      setError(cause instanceof Error && !['AbortError', 'TimeoutError', 'TypeError'].includes(cause.name)
        ? cause.message : 'Connection interrupted. Check your connection and try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, [game, save]);

  useEffect(() => {
    if (screen !== 'game' || game?.phase !== 'question') return;
    const tick = () => {
      const next = remainingSeconds(game.deadline, game.serverNow + performance.now() - received);
      setSeconds(next);
      const key = `${game.id}:${game.revision}:${received}`;
      if (!next && !pending.current && timerAttempt.current !== key) {
        timerAttempt.current = key;
        void command({ type: 'timeout' });
      }
    };
    const interval = window.setInterval(tick, 125);
    return () => window.clearInterval(interval);
  }, [command, game, received, screen]);

  const start = () => {
    if (save.settings.sound) unlockAudio();
    void command({ type: 'start', filters });
  };
  const go = (target: Screen) => {
    if (busy || target === screen && screen !== 'game') return;
    if (screen === 'game' && game?.phase !== 'results') {
      destination.current = target;
      setModal('leave');
      return;
    }
    setError('');
    setGame(undefined);
    setScreen(target);
    window.scrollTo(0, 0);
  };
  const toggle = (setting: keyof Save['settings']) => {
    const next = { ...save, settings: { ...save.settings, [setting]: !save.settings[setting] } };
    if (setting === 'sound' && next.settings.sound) unlockAudio();
    setSave(next);
    setStorageError(!writeSave(next));
  };
  const best = save.history.length ? save.history.reduce((top, match) => Math.max(top, match.score), 0) : undefined;
  const reducedMotion = save.settings.reducedMotion || accountReducedMotion;

  return <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
    <div className="site" data-reduced-motion={reducedMotion} style={cosmeticThemeStyle(equipment.theme)}>
      <a href="#content" className="skip-link">Skip to content</a>
      <header className="site-header"><div className="site-width header-inner">
        <Brand onClick={() => go('lobby')} />
        <nav aria-label="Main navigation">
          <button aria-current={screen !== 'stats' ? 'page' : undefined} onClick={() => go('lobby')}><Gamepad2 size={17} /><span>Play</span></button>
          <button onClick={() => setModal('help')}><CircleHelp size={16} /><span>How to play</span></button>
          <button aria-current={screen === 'stats' ? 'page' : undefined} onClick={() => go('stats')}><BarChart3 size={16} /><span>My stats</span></button>
        </nav>
        <div className="header-controls"><button className="icon-button settings" aria-label="Settings" onClick={() => setModal('settings')}><Settings2 size={19} /></button>
        <AccountMenu enabled={accountsEnabled} /></div>
      </div></header>
      <main id="content" className="site-width main" tabIndex={-1}>
        {error && <div className="error" role="alert">{error}{game?.phase === 'question' && seconds === 0 && <button className="text-button" onClick={() => void command({ type: 'timeout' })}>Retry timer</button>}</div>}
        {storageError && <p className="error" role="status">Your browser could not save progress or settings.</p>}
        {screen === 'lobby' && <Lobby onStart={start} onFilters={() => setModal('filters')} filterActive={!!(filters.category || filters.difficulty)} busy={busy} best={best} />}
        {screen === 'game' && game && <Gameplay key={game.id} game={game} seconds={seconds} busy={busy} missed={missed} reducedMotion={reducedMotion}
          reveal={equipment.reveal} command={command} start={start} leave={() => go('lobby')} />}
        {screen === 'stats' && <Stats save={save} home={() => go('lobby')} />}
      </main>
      <footer className="site-footer"><div className="site-width footer-inner">
        <span><Mark /><strong>Buzzillion</strong><i /> Unofficial Bee Swarm Simulator fan game</span>
        <LegalLinks />
        {betaFeedback && <Link className="text-button" href="/feedback">Beta feedback</Link>}
        <Link className="text-button support-link" href="/help" prefetch={false}><BookOpen size={15} aria-hidden="true" /> Tutorial</Link>
      </div></footer>
      {modal === 'filters' && <Dialog title="Classic filters" close={() => setModal(null)}>
        <div className="filter-fields">
          <label>Category<select value={filters.category ?? ''} onChange={event => setFilters({ ...filters, category: categories.find(value => value === event.target.value) })}>
            <option value="">All categories</option>{categories.map(value => <option key={value}>{value}</option>)}
          </select></label>
          <label>Difficulty<select value={filters.difficulty ?? ''} onChange={event => setFilters({ ...filters, difficulty: generatedDifficulty.find(value => value === event.target.value) })}>
            <option value="">All difficulties</option>{generatedDifficulty.map(value => <option key={value}>{value}</option>)}
          </select></label>
        </div>
        <p className="subheading">Classic prioritizes your category, then difficulty. If fewer than seven questions match, it fills the remaining rounds from the bank.</p>
        <button className="primary dialog-cta" onClick={() => setModal(null)}>Done <Check size={18} /></button>
      </Dialog>}
      {modal === 'help' && <Dialog title="How to play" close={() => setModal(null)}>
        <ul className="instructions">
          <li><Clock3 size={20} /><div><strong>Beat the clock</strong><p>Classic has seven questions. You have 25 seconds for each one.</p></div></li>
          <li><Keyboard size={20} /><div><strong>Type your answer</strong><p>Any accepted answer works. Common alternate spellings are supported, and you can try again before time runs out.</p></div></li>
          <li><Sparkles size={20} /><div><strong>Think of a rarer answer</strong><p>Earn up to 100 points per question. Each match uses the rarity weights in effect when it starts.</p></div></li>
        </ul><div className="dialog-actions"><Link className="secondary" href="/help" prefetch={false}>Open interactive tutorial <ArrowRight size={16} aria-hidden="true" /></Link>
          <button className="primary" onClick={() => setModal(null)}>Got it <Check size={18} /></button></div>
      </Dialog>}
      {modal === 'settings' && <Dialog title="Settings" close={() => setModal(null)}>
        <label className="setting-row"><Volume2 size={20} /><span><strong>Sound effects</strong><small>Play a short sound when a round ends.</small></span><input type="checkbox" role="switch" checked={save.settings.sound} onChange={() => toggle('sound')} /></label>
        <label className="setting-row"><Zap size={20} /><span><strong>Reduced motion</strong><small>Use fewer animations throughout the game.</small></span><input type="checkbox" role="switch" checked={save.settings.reducedMotion} onChange={() => toggle('reducedMotion')} /></label>
        <button className="primary dialog-cta" onClick={() => setModal(null)}>Done <Check size={18} /></button>
      </Dialog>}
      {modal === 'leave' && <Dialog title="Leave this match?" close={() => setModal(null)}>
        <p className="subheading">Your current match won’t be added to your stats.</p>
        <div className="result-actions"><button className="secondary" disabled={busy} onClick={() => { setModal(null); setScreen(destination.current); setGame(undefined); setError(''); window.scrollTo(0, 0); }}>Leave match</button><button className="primary" onClick={() => setModal(null)}>Keep playing</button></div>
      </Dialog>}
    </div>
  </MotionConfig>;
}
