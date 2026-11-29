import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { abilityIds, abilityInfo, betaBalance, presets, type Ability, type Loadout } from '../lib/enhanced/contracts';
import { ROUND_MS, remainingSeconds } from '../lib/game/engine';
import type { Question } from '../lib/game/schema';
import { advance, canActivate, createMatch, matchScore, rarityPoints, roundPoints, type Command, type Match, type Mode } from './game';
import { completed, readProgress, writeProgress } from './progress';

let bankRequest: Promise<Question[]> | undefined;
function loadBank() {
  bankRequest ??= fetch(new URL('./questions.json', import.meta.url)).then(async response => {
    if (!response.ok) throw new Error('The questions could not load.');
    const cards: Question[] = await response.json();
    if (!Array.isArray(cards) || cards.length !== 500) throw new Error('The question bank is incomplete.');
    return cards;
  }).catch(error => { bankRequest = undefined; throw error; });
  return bankRequest;
}

function App() {
  const [progress, setProgress] = useState(readProgress);
  const [storageFailed, setStorageFailed] = useState(false);
  const [loadout, setLoadout] = useState<Loadout>(() => presets['First flight']);
  const [choosing, setChoosing] = useState(false);
  const [match, setMatch] = useState<Match>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef<Match | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);

  async function start(mode: Mode) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const bank = await loadBank();
      const next = createMatch(mode, bank, loadout, performance.now());
      latest.current = next;
      setMatch(next);
    } catch {
      setError('Couldn’t load the questions. Check your connection and try again.');
    } finally { setPending(false); }
  }

  function command(input: Command) {
    const current = latest.current;
    if (!current) return false;
    const next = advance(current, input, performance.now());
    if (next === current) return false;
    latest.current = next;
    setMatch(next);
    if (current.phase !== 'results' && next.phase === 'results') {
      const updated = completed(progress, next);
      setProgress(updated);
      setStorageFailed(!writeProgress(updated));
    }
    return true;
  }

  function lobby() {
    latest.current = undefined;
    setMatch(undefined);
    setChoosing(false);
    setError('');
  }

  useEffect(() => { heading.current?.focus(); }, [choosing, match?.phase, match?.index]);

  return <>
    <a className="skip" href="#content">Skip to content</a>
    <header className="top"><div className="shell header-inner">
      <button className="brand" type="button" onClick={lobby} disabled={pending} aria-label="Buzzillion lobby"><img src="./mark.svg" alt="" width="37" height="37"/>Buzzillion<span>.</span></button>
      <span className="edition">Solo edition</span>
    </div></header>
    <main className="shell main" id="content" tabIndex={-1}>
      <p className="notice"><strong>Unverified scores.</strong> Answers and scoring run in your browser. Progress stays on this device.</p>
      {error && <p role="alert" className="error">{error}</p>}
      {storageFailed && <p role="status" className="error">Browser storage is unavailable. This session’s progress may be lost on reload.</p>}
      {match ? <Game key={match.id} match={match} command={command} lobby={lobby} heading={heading}/> : choosing ? (
        <section className="panel">
          <button className="quiet" type="button" onClick={lobby}>Back to modes</button>
          <h1 ref={heading} tabIndex={-1}>Choose your abilities</h1>
          <p className="muted">Equip exactly three abilities for a ten-round Enhanced run.</p>
          <div className="abilities">
            {abilityIds.map(id => <button type="button" className="ability" key={id} aria-pressed={loadout.includes(id)}
              disabled={!loadout.includes(id) && loadout.length === 3}
              onClick={() => setLoadout(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id])}>
              <strong>{abilityInfo[id].title}</strong>
              <span>{abilityInfo[id].describe(betaBalance.abilities[id].power)}</span>
              <small>{betaBalance.abilities[id].cost} energy</small>
            </button>)}
          </div>
          <button className="primary" type="button" disabled={pending || loadout.length !== 3} onClick={() => void start('Enhanced')}>
            {pending ? 'Loading questions…' : 'Start Enhanced'}
          </button>
        </section>
      ) : <>
        <section className="hero">
          <h1 ref={heading} tabIndex={-1}>How well do you<br className="wide"/> know the hive?</h1>
          <p className="muted">Find rare answers in 500 Bee Swarm Simulator trivia questions.</p>
        </section>
        <div className="mode-grid">
          <section className="panel mode">
            <h2>Classic</h2><p>Seven timed questions. Find any valid answer and earn more for rarer ones.</p>
            <button className="primary" type="button" disabled={pending} onClick={() => void start('Classic')}>{pending ? 'Loading questions…' : 'Play Classic'}</button>
          </section>
          <section className="panel mode">
            <h2>Enhanced</h2><p>Ten timed questions. Build a three-ability loadout and manage energy and streaks.</p>
            <button className="secondary" type="button" disabled={pending} onClick={() => setChoosing(true)}>Play Enhanced</button>
          </section>
        </div>
        <section className="panel progress">
          <h2>Local progression</h2>
          <dl><div><dt>Level</dt><dd>{Math.floor(progress.xp / 100) + 1}</dd></div><div><dt>Total XP</dt><dd>{progress.xp}</dd></div>
            <div><dt>Classic best</dt><dd>{progress.Classic.played ? progress.Classic.best : '—'}</dd></div>
            <div><dt>Enhanced best</dt><dd>{progress.Enhanced.played ? progress.Enhanced.best : '—'}</dd></div></dl>
          {progress.recent.length ? <details><summary>Recent matches</summary><ol>{progress.recent.map(entry =>
            <li key={entry.id}>{entry.mode} · {entry.score} points · {entry.correct} correct</li>)}</ol></details> : <p className="muted">Complete a match to start your local record.</p>}
        </section>
        <p className="muted availability">Solo play only. Accounts, multiplayer, leaderboards, official Daily Challenges, seasonal rewards, and online cosmetics are unavailable here.</p>
      </>}
    </main>
    <footer className="shell footer"><span>Unofficial Bee Swarm Simulator fan game</span><a href="./attribution.html">Sources and credits</a></footer>
  </>;
}

function Game({ match, command, lobby, heading }: {
  match: Match; command: (input: Command) => boolean; lobby: () => void; heading: React.RefObject<HTMLHeadingElement | null>;
}) {
  const [now, setNow] = useState(() => performance.now());
  const [guess, setGuess] = useState('');
  const [missed, setMissed] = useState(0);
  const answerInput = useRef<HTMLInputElement>(null);
  const latestCommand = useRef(command);
  useEffect(() => { latestCommand.current = command; }, [command]);
  useEffect(() => {
    if (match.phase !== 'question') return;
    const tick = () => {
      const time = performance.now();
      setNow(time);
      if (time >= match.deadline) latestCommand.current({ type: 'tick' });
    };
    const timer = window.setInterval(tick, 120);
    return () => window.clearInterval(timer);
  }, [match.deadline, match.phase]);

  const question = match.cards[match.index];
  const seconds = remainingSeconds(match.deadline, now);
  const last = match.rounds.at(-1);
  const final = match.index === match.cards.length - 1;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!guess.trim()) return;
    if (!command({ type: 'answer', text: guess })) {
      setMissed(count => count + 1);
      answerInput.current?.select();
    }
  }

  if (match.phase === 'results') return <section className="panel results">
    <h1 ref={heading} tabIndex={-1}>Match complete</h1>
    <p className="result-score">{matchScore(match)} <small>points</small></p>
    <p>{match.rounds.filter(round => round.outcome === 'correct').length} / {match.cards.length} correct · {match.mode} · Unverified</p>
    <button className="primary" type="button" onClick={lobby}>Back to lobby</button>
  </section>;

  const answerAbilities = match.mode === 'Enhanced' && match.phase === 'question' ? match.loadout.filter(id => id !== 'conversion') : [];
  return <section className="panel game">
    <div className="game-top"><span>{match.mode} · Round {match.index + 1} / {match.cards.length}</span><strong>{matchScore(match)} pts</strong></div>
    {match.phase === 'question' && <div className="timer" role="timer" aria-live="off">
      <progress aria-label="Time remaining" max={ROUND_MS / 1000 + (match.used === "haste" ? betaBalance.abilities.haste.power : 0)} value={seconds}/>
      <span>{seconds}s</span>
    </div>}
    {match.mode === 'Enhanced' && <p className="energy">Energy <strong>{match.energy} / {betaBalance.capacity}</strong> · Streak <strong>{match.streak}</strong></p>}
    {match.phase === 'question' ? <>
      <p className="tags">{question.category} · {question.difficulty}</p>
      <h1 ref={heading} tabIndex={-1} onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); answerInput.current?.focus(); }
      }}>{question.prompt}</h1>
      {answerAbilities.length > 0 && <div className="ability-strip" aria-label="Equipped abilities">{answerAbilities.map(id =>
        <button type="button" className="secondary" key={id} disabled={!canActivate(match, id, now)}
          onClick={() => command({ type: 'ability', ability: id })}>{abilityInfo[id].title} · {betaBalance.abilities[id].cost}</button>)}</div>}
      <div role="status" className="hint">{match.hint ? 'One valid answer starts with ' + match.hint + '.' :
        match.used ? abilityInfo[match.used].title + ' activated.' : ''}</div>
      <form className="guess" onSubmit={submit}>
        <label htmlFor="guess">Your answer</label>
        <div><input id="guess" ref={answerInput} autoComplete="off" maxLength={160} value={guess}
          aria-invalid={missed > 0} aria-describedby="response" onChange={event => setGuess(event.target.value)}/>
          <button className="primary" type="submit" disabled={!guess.trim()}>Submit</button></div>
      </form>
      <p id="response" role="status" className={missed ? 'error' : 'muted'}>{missed
        ? <>That answer isn’t on the list. Try another. <span className="sr-only">Attempt {missed}.</span></>
        : 'You can retry until time runs out.'}</p>
      <button className="quiet" type="button" onClick={() => command({ type: 'skip' })}>Skip question</button>
    </> : <>
      <h1 ref={heading} tabIndex={-1}>{last?.outcome === 'correct' ? 'Correct' : last?.outcome === 'timeout' ? 'Time’s up' : 'Question skipped'}</h1>
      <p>{last?.answer ? last.answer + ' · ' : ''}{last ? roundPoints(last) : 0} points this round</p>
      {last && match.mode === 'Enhanced' && <p className="muted">Rarity {last.rarity} · Ability {last.bonus} · Streak {last.streak}</p>}
      <details open><summary>Accepted answers</summary><ul className="answers">{question.answers.map(answer =>
        <li key={answer.label}>{answer.label}<span>{rarityPoints(match.mode, answer.weight)} pts</span></li>)}</ul></details>
      <p><a href={question.source.url} target="_blank" rel="noreferrer">Question source</a></p>
      <div className="action-row">
        {final && canActivate(match, 'conversion', now) && <button className="secondary" type="button"
          onClick={() => command({ type: 'ability', ability: 'conversion' satisfies Ability })}>Use Conversion</button>}
        {match.conversion !== undefined && <span role="status">Conversion +{match.conversion} pts</span>}
        <button className="primary" type="button" onClick={() => {
          setGuess(''); setMissed(0); setNow(performance.now()); command({ type: 'next' });
        }}>{final ? 'See results' : 'Next question'}</button>
      </div>
    </>}
  </section>;
}

createRoot(document.getElementById('root')!).render(<App/>);
