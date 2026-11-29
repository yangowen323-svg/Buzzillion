'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Radio, ShieldCheck, UsersRound, Zap } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { QueueCommand, QueueStatus } from '@/lib/competitive/contracts';
import { AccountFrame } from './account-frame';
import { RankEmblem } from './rank-emblem';
import { readGuestLoadout } from './enhanced-controls';
import { RoundTimer } from './round-timer';

const notice = {
  verified_required: 'Sign in with a verified account to use this queue.',
  profile_required: 'Choose a username on your profile before joining a queue.',
  search_changed: 'Your search changed. Review the current queue before canceling.',
  offer_changed: 'A match was found. Decline the offer to cancel.',
  offer_expired: 'This offer expired. Check your current queue status.',
  question_bank: 'The match could not load its question set. Try accepting again.',
  unavailable: 'This queue is currently unavailable.',
  active_abandoned: 'You left a match that is still in progress. You can search again after it ends.',
} as const;

export function PublicMatchmaking({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [queue, setQueue] = useState<QueueStatus>({ state:'idle' });
  const [name, setName] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(enabled);
  const request = useRef<AbortController | null>(null);
  const working = useRef(false);
  const snapshot = useRef<{received:number;value:QueueStatus}>({ received:0, value:{state:'idle'} });

  const send = useCallback(async (command: QueueCommand) => {
    const change = command.action !== 'status';
    if (working.current || (!change && request.current)) return;
    if (change) {
      working.current = true;
      setBusy(true);
      request.current?.abort();
    }
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await fetch('/api/matchmaking', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(command),
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12_000)]),
      });
      if (!response.ok) throw new Error((await response.json()).error ?? 'Matchmaking is temporarily unavailable.');
      const next = await response.json() as QueueStatus;
      if (controller.signal.aborted || request.current !== controller) return;
      snapshot.current = { received:performance.now(), value:next };
      setQueue(next);
      setError('');
      if (next.state === 'active') router.replace('/matchmaking/' + next.roomId);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Connection interrupted. Try again.');
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
        if (change) {
          working.current = false;
          setBusy(false);
        }
      }
    }
  }, [router]);

  useEffect(() => {
    if (!enabled) return;
    const refresh = () => void send({action:'status'});
    const start = window.requestAnimationFrame(refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.cancelAnimationFrame(start);
      window.removeEventListener('focus', refresh);
      request.current?.abort();
      request.current = null;
      working.current = false;
    };
  }, [enabled, send]);

  const state = queue.state;
  useEffect(() => {
    if (state !== 'searching' && state !== 'offered') return;
    const poll = window.setInterval(() => void send({action:'status'}), 3000);
    const tick = () => {
      const { received, value } = snapshot.current;
      if (value.state !== 'searching' && value.state !== 'offered') return;
      const now = Date.parse(value.serverTime) + performance.now() - received;
      setElapsed(Math.max(0, Math.floor((now - Date.parse(value.joinedAt)) / 1000)));
      if (value.state === 'offered') setRemaining(Math.max(0, Math.ceil((Date.parse(value.deadline) - now) / 1000)));
    };
    const first = window.requestAnimationFrame(tick);
    const timer = window.setInterval(tick, 200);
    return () => { window.clearInterval(poll); window.clearInterval(timer); window.cancelAnimationFrame(first); };
  }, [state,send]);

  const detail = 'notice' in queue && queue.notice;
  return (
    <AccountFrame>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {queue.state === 'offered' && !queue.ready ? 'Match found. Accept or decline the offer.' : ''}
      </div>
      <p className="eyebrow"><Radio size={15} /> PUBLIC MATCHMAKING</p>
      <div className="competitive-heading">
        <div><h1>Find a match</h1><p className="subheading">Same questions. Same clock. Play for practice or climb the ranks.</p></div>
        <Link href="/leaderboards" className="secondary">View leaderboards <ArrowRight size={16}/></Link>
      </div>
      {error && <div role="alert" className="error account-spaced">{error}<button type="button" disabled={busy} onClick={() => void send({ action: 'status' })}>Refresh queue</button></div>}
      {detail && <p className="account-notice account-spaced" role="status">
        {detail === 'cooldown'
          ? 'Ranked is on cooldown until ' + (queue.state === 'idle' && queue.deadline ? new Date(queue.deadline).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}) : 'your penalty ends') + '.'
          : notice[detail as keyof typeof notice]}
      </p>}
      {!enabled ? <section className="panel player-panel account-spaced"><h2>Matchmaking is offline</h2><p className="subheading">Classic remains available while public play is offline.</p><Link className="primary account-spaced" href="/">Play Classic</Link></section>
      : loading ? <p className="subheading account-spaced" role="status">Checking your queue…</p>
      : queue.state === 'idle' ? <div className="mp-layout competitive-cards">
        <section className="panel player-panel competitive-card">
          <div className="competitive-icon"><UsersRound size={26}/></div>
          <h2>Casual</h2>
          <p className="subheading">Practice with other players. Open to guests when enabled. Results carry no rating.</p>
          <form className="account-form" onSubmit={(e) => { e.preventDefault(); void send({ action:'join', mode:'casual', name:name.trim() || undefined }); }}>
            <label>Casual display name <input placeholder="Guests only" value={name} minLength={2} maxLength={20} autoComplete="nickname" onChange={(e)=>setName(e.target.value)}/></label>
            <button className="primary" disabled={busy}>Join Casual <ArrowRight size={16}/></button>
          </form>
        </section>
        <section className="panel player-panel competitive-card">
          <RankEmblem tier={1} size={52}/>
          <h2>Ranked</h2>
          <p className="subheading">Skill-based matches with seven 25-second questions. Start at 1,000 rating and play placement matches.</p>
          <p className="competitive-rule"><ShieldCheck size={16}/> Verified account and username required</p>
          <div className="competitive-actions">
            <button className="primary" disabled={busy} onClick={() => void send({action:'join',mode:'ranked'})}>Join Ranked <ArrowRight size={16}/></button>
            <Link href="/login" className="text-button">Sign in</Link>
            <Link href="/divisions" className="text-button">Rank divisions</Link>
            <Link href="/help?topic=ranked" className="text-button support-link">Ranked guide</Link>
          </div>
        </section>
        <section id="casual-enhanced" className="panel player-panel competitive-card">
          <div className="competitive-icon"><Zap size={26}/></div>
          <h2>Casual Enhanced</h2>
          <p className="subheading">Ten rounds with energy, abilities, and streak bonuses.</p>
          <Link href="/enhanced" className="text-button account-spaced">Edit your loadout</Link>
          <form className="account-form" onSubmit={(e) => {
            e.preventDefault();
            void send({ action:'join', mode:'casual-enhanced', name:name.trim() || undefined, loadout:readGuestLoadout() });
          }}>
            <label>Enhanced display name <input placeholder="Guests only" value={name} minLength={2} maxLength={20}
              autoComplete="nickname" onChange={(e)=>setName(e.target.value)}/></label>
            <button className="primary" disabled={busy}>Join Casual Enhanced <ArrowRight size={16}/></button>
          </form>
        </section>
      </div> : queue.state === 'active' ? <p role="status" className="account-notice account-spaced">Opening the match lobby…</p>
      : <section className="panel player-panel competitive-search account-spaced">
        <p className="eyebrow">{queue.mode === 'ranked' ? 'RANKED' : queue.mode === 'casual-enhanced' ? 'CASUAL ENHANCED' : 'CASUAL'}</p>
        <h2>{queue.state === 'searching' ? 'Searching for players' : queue.ready ? 'Match accepted' : 'Match found'}</h2>
        <div className="mp-timer"><RoundTimer seconds={queue.state === 'offered' ? remaining : elapsed}
          label={queue.state === 'offered' ? 'Time to accept' : 'Time in queue'} warn={queue.state === 'offered' && !queue.ready} /></div>
        <p className="subheading">{queue.state === 'searching'
          ? queue.mode === 'ranked' ? 'The rating range widens as you wait.' : 'Keep this tab open while you search.'
          : queue.ready ? 'Waiting for the other players to accept.' : 'All players must accept before the match begins.'}</p>
        <div className="competitive-actions account-spaced">
          {queue.state === 'offered' && (!queue.ready || queue.notice === 'question_bank') && <button className="primary" disabled={busy || remaining === 0}
            onClick={() => void send({action:'accept',offer:queue.offer})}>Accept match <ArrowRight size={16}/></button>}
          <button className="secondary" disabled={busy} onClick={() => void send({action:'cancel',ticket:queue.ticket,offer:queue.state === 'offered' ? queue.offer : undefined})}>
            {queue.state === 'offered' ? 'Decline match' : 'Cancel search'}
          </button>
        </div>
      </section>}
      <p className="account-spaced"><Link href="/multiplayer" className="text-button">Have an invite? Open private rooms <ArrowRight size={16}/></Link></p>
    </AccountFrame>
  );
}
