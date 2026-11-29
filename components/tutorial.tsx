'use client';

import Link from 'next/link';
import { ArrowLeft, ArrowRight, CalendarDays, Check, Clock3, Play, RotateCcw, Sparkles, Target, Trophy, UsersRound, Zap } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { pointsForWeight } from '@/lib/game/engine';
import { normalizeAnswer } from '@/lib/game/schema';
import { abilityInfo, betaBalance } from '@/lib/enhanced/contracts';
import { AccountFrame } from './account-frame';
import styles from './tutorial.module.css';

const topics = [
  { id: 'classic', name: 'Classic', title: 'Answer a question', icon: Target },
  { id: 'rarity', name: 'Rarity', title: 'Find a rarer answer', icon: Sparkles },
  { id: 'enhanced', name: 'Enhanced', title: 'Spend energy on an ability', icon: Zap },
  { id: 'multiplayer', name: 'Multiplayer', title: 'Play the same rounds together', icon: UsersRound },
  { id: 'ranked', name: 'Ranked', title: 'Climb the Ranked divisions', icon: Trophy },
  { id: 'daily', name: 'Daily and seasons', title: 'Play for daily and seasonal progress', icon: CalendarDays },
] as const;

function PracticeAnswer() {
  const [answer, setAnswer] = useState('');
  const [feedback, setFeedback] = useState('');
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const accepted = ['circle', 'acircle'].includes(normalizeAnswer(answer));
    setInvalid(!accepted);
    setFeedback(accepted ? 'Correct. A circle has no corners.' : 'Try again. Think of a perfectly round shape.');
    if (!accepted) input.current?.select();
  }

  return <div className={styles.exercise}>
    <h3>Try a practice answer</h3>
    <p>Name a perfectly round shape with no corners.</p>
    <form className="answer-form" onSubmit={check}>
      <label htmlFor="practice-answer">Your practice answer</label>
      <div className="answer-controls">
        <input id="practice-answer" ref={input} value={answer} maxLength={80} autoComplete="off" enterKeyHint="go"
          aria-invalid={invalid || undefined} aria-describedby="practice-feedback" onChange={event => {
            setAnswer(event.target.value);
            setInvalid(false);
          }} />
        <button className="secondary" disabled={!answer.trim()}>Check answer</button>
      </div>
      <p id="practice-feedback" role="status" className={invalid ? styles.invalid : undefined}>{feedback}</p>
    </form>
  </div>;
}

function PracticeRarity() {
  const [weight, setWeight] = useState<number>();
  return <div className={styles.exercise}>
    <h3>Compare two sample answers</h3>
    <div className={styles.actions}>
      <button className="secondary" aria-pressed={weight === 80} onClick={() => setWeight(80)}>Common answer</button>
      <button className="secondary" aria-pressed={weight === 18} onClick={() => setWeight(18)}>Rare answer</button>
    </div>
    <p role="status">{weight ? <><strong>{pointsForWeight(weight)} points</strong> for this sample answer at rarity weight {weight}.</> : 'Choose either answer to see its score.'}</p>
  </div>;
}

function PracticeAbility() {
  const [applied, setApplied] = useState(false);
  const rule = betaBalance.abilities.haste;
  const energy = Math.max(betaBalance.start_energy, rule.cost) - (applied ? rule.cost : 0);
  return <div className={styles.exercise}>
    <h3>Try Haste</h3>
    <p>{abilityInfo.haste.describe(rule.power)}</p>
    <div className={styles.energy}>
      <label htmlFor="practice-energy">Practice energy <strong>{energy}</strong></label>
      <meter id="practice-energy" min={0} max={betaBalance.capacity} value={energy} />
    </div>
    <div className={styles.actions}>
      <button className="secondary" disabled={applied} onClick={() => setApplied(true)}><Zap size={17} aria-hidden="true" /> Use Haste</button>
      <button className="secondary" disabled={!applied} onClick={() => setApplied(false)}>Reset demo</button>
    </div>
    <p role="status">{applied ? `Haste spent ${rule.cost} energy and added ${rule.power} seconds.` : `Haste costs ${rule.cost} energy.`}</p>
  </div>;
}

function Lesson({ topic }: { topic: typeof topics[number]['id'] }) {
  switch (topic) {
    case 'classic': return <>
      <p>Classic has seven questions and 25 seconds for each. Type any accepted answer. You can retry an invalid guess until time runs out.</p>
      <p className={styles.shortcut}><kbd>Enter</kbd> focuses the answer from the question heading, submits a guess in the answer field, or continues from a reveal heading.</p>
      <PracticeAnswer />
    </>;
    case 'rarity': return <>
      <p>Each correct Classic answer can earn up to 100 points. Answers with a lower rarity weight earn more. Weights are fixed when the match starts, using provisional values until enough verified play data is available.</p>
      <PracticeRarity />
    </>;
    case 'enhanced': return <>
      <p>Equip three abilities before an Enhanced match. Correct answers restore energy. Spend it on effects such as more time, a hint, or extra points. Most abilities have a cooldown.</p>
      <PracticeAbility />
    </>;
    case 'multiplayer': return <>
      <p>Players in a room see the same questions. A correct answer locks your submission for that round. Your points depend on the answer’s rarity and how many people in the room chose it. The reveal shows the distribution.</p>
      <p>Use a room code to play with friends, or enter the public Casual queue.</p>
      <div className={styles.actions}><Link className="secondary" href="/multiplayer">Find private rooms</Link><Link className="secondary" href="/matchmaking">Browse public queues</Link></div>
    </>;
    case 'ranked': return <>
      <p>Ranked requires a verified account and a username. You start at 1,000 rating. In a rated match, rating changes depend on your finish and the ratings of the players you faced.</p>
      <p>Rated finishes count toward placements. Leaving early can count as abandonment and bring a temporary Ranked cooldown.</p>
      <Link className="account-inline-link" href="/divisions">See division thresholds <ArrowRight size={16} aria-hidden="true" /></Link>
    </>;
    case 'daily': return <>
      <p>Daily Challenge has one official attempt per verified profile each UTC day and one guess per question. Guest practice lets you try the format.</p>
      <p>While a season is active, qualifying play and missions earn seasonal XP. Levels unlock items on the reward track. Equip earned items from your cosmetic collection.</p>
      <div className={styles.actions}><Link className="secondary" href="/daily">Open Daily Challenge</Link><Link className="secondary" href="/season">Open the season</Link></div>
    </>;
  }
}

export function Tutorial({ initialTopic }: { initialTopic?: string }) {
  const [step, setStep] = useState(() => Math.max(0, topics.findIndex(topic => topic.id === initialTopic)));
  const heading = useRef<HTMLHeadingElement>(null);
  const focusAfter = useRef(false);
  const topic = topics[step];

  useEffect(() => {
    if (focusAfter.current) heading.current?.focus();
    focusAfter.current = false;
  }, [step]);

  function go(next: number) {
    if (step === next) return;
    focusAfter.current = true;
    setStep(next);
  }

  return <AccountFrame>
    <div className={styles.shell}>
      <div className={styles.header}>
        <div><h1>How to play Buzzillion</h1><p className="subheading">Choose a topic or follow the tutorial in order.</p></div>
        <Link className="text-button support-link" href="/">Skip tutorial <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      <div className={styles.layout}>
        <nav className={styles.topics} aria-label="Tutorial topics">
          {topics.map(({ name, id, icon: Icon }, index) => <button key={id} type="button"
            aria-current={step === index ? 'step' : undefined} onClick={() => go(index)}>
            <Icon size={16} aria-hidden="true" /> {name}
          </button>)}
        </nav>
        <section className={`panel ${styles.lesson}`} aria-labelledby="lesson-heading">
          <p className={styles.step}>{topic ? `Step ${step + 1} of ${topics.length}` : 'Tutorial complete'}</p>
          <h2 id="lesson-heading" ref={heading} tabIndex={-1}>{topic?.title ?? 'Ready to play'}</h2>
          {topic ? <>
            <Lesson key={topic.id} topic={topic.id} />
            <div className={styles.navigation}>
              {step > 0 && <button className="secondary" type="button" onClick={() => go(step - 1)}><ArrowLeft size={16} aria-hidden="true" /> Previous step</button>}
              <button className="primary" type="button" onClick={() => go(step + 1)}>
                {step === topics.length - 1 ? <>Finish tutorial <Check size={16} aria-hidden="true" /></> : <>Next step <ArrowRight size={16} aria-hidden="true" /></>}
              </button>
            </div>
          </> : <div className={styles.actions}>
            <Link className="primary" href="/"><Play size={16} aria-hidden="true" /> Go to Classic</Link>
            <button className="secondary" type="button" onClick={() => go(0)}><RotateCcw size={16} aria-hidden="true" /> Replay tutorial</button>
          </div>}
          {topic?.id === 'classic' && <p className={styles.note}><Clock3 size={15} aria-hidden="true" /> Practice here has no countdown.</p>}
        </section>
      </div>
    </div>
  </AccountFrame>;
}
