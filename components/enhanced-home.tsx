'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Sparkles, Swords, UsersRound, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { abilityInfo, betaBalance, enhancedAchievements, presets, type EnhancedOverview, type Loadout } from '@/lib/enhanced/contracts';
import { AccountFrame } from './account-frame';
import { accountRequest } from './account-client';
import { LoadoutPicker, readGuestLoadout, saveGuestLoadout } from './enhanced-controls';

export function EnhancedHome({enabled}:{enabled:boolean}) {
  const router=useRouter();
  const [record,setRecord]=useState<EnhancedOverview>();
  const [loadout,setLoadout]=useState<Loadout>(presets['First flight']);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [loading,setLoading]=useState(enabled);
  const pending=useRef<{loadout:string; id:string}|undefined>(undefined);
  useEffect(()=>{
    const abort=new AbortController();
    const first=window.requestAnimationFrame(()=>{
      const local=readGuestLoadout();
      if (local) setLoadout(local);
      if (!enabled) return;
      void accountRequest<EnhancedOverview>('/api/enhanced',undefined,abort.signal).then(data=>{
        if (abort.signal.aborted) return;
        setRecord(data);
        if (data.account || !local) setLoadout(data.loadout);
      }).catch((error)=>{
        if (!abort.signal.aborted) setError(error.message);
      }).finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    });
    return ()=>{abort.abort();window.cancelAnimationFrame(first);};
  },[enabled]);

  async function save(ids:Loadout) {
    setBusy(true);setError('');setNotice('');
    try {
      if (record?.account) await accountRequest('/api/enhanced',ids);
      else saveGuestLoadout(ids);
      setLoadout(ids);
      setNotice(record?.account?'Account loadout saved.':'Loadout saved on this browser.');
    } catch(error) {
      setError(error instanceof Error ? error.message : 'Could not save the loadout.');
    } finally {setBusy(false);}
  }

  async function play() {
    setBusy(true);setError('');
    const chosen=JSON.stringify(loadout);
    if (pending.current?.loadout!==chosen) pending.current={loadout:chosen,id:crypto.randomUUID()};
    try {
      const data=await accountRequest<{view:{id:string}}>('/api/multiplayer',{action:'solo',requestId:pending.current.id,loadout});
      router.push('/enhanced/'+data.view.id);
    } catch(error) {
      setError(error instanceof Error ? error.message : 'Could not start Enhanced.');
      setBusy(false);
    }
  }

  const balance=record?.balance??betaBalance;
  return <AccountFrame>
    <p className="eyebrow"><Zap size={16}/> ENHANCED</p>
    <div className="competitive-heading">
      <div><h1>Make every answer count</h1><p className="subheading">Ten rounds of rarity trivia with abilities, energy, and streak bonuses.</p></div>
      <div className="competitive-actions"><Link href="/help?topic=enhanced" className="text-button support-link">Ability guide</Link>
        <a href="#enhanced-progress" className="secondary">Enhanced progress <ArrowRight size={16}/></a></div>
    </div>
    {error && <p className="error account-spaced" role="alert">{error}</p>}
    {notice && <p className="account-notice account-spaced" role="status">{notice}</p>}
    {!enabled && <p className="account-notice account-spaced" role="status">Enhanced needs a Supabase connection. You can still plan a loadout and play <Link href="/">Classic</Link>.</p>}
    <div className="enh-mode-links account-spaced">
      <section className="panel player-panel"><Sparkles size={20}/><h2>Solo</h2><p className="subheading">Practice your loadout in ten timed rounds.</p>
        <button className="primary" disabled={!enabled||busy||loading} type="button" onClick={()=>void play()}>{busy?'Connecting…':'Play Solo Enhanced'}</button></section>
      <section className="panel player-panel"><UsersRound size={20}/><h2>Private room</h2><p className="subheading">Invite friends and choose the round count, timer, and topics.</p>
        <Link className="secondary" href="/multiplayer?mode=enhanced">Open private Enhanced</Link></section>
      <section className="panel player-panel"><Swords size={20}/><h2>Public Casual</h2><p className="subheading">Queue for a ten-round Enhanced match with other players.</p>
        <Link className="secondary" href="/matchmaking#casual-enhanced">Open Casual Enhanced</Link></section>
    </div>
    <section className="panel player-panel account-spaced">
      <h2>Ability loadout</h2>
      <p className="subheading">Equip three free abilities before you play. Your loadout locks when the match begins.</p>
      {loading ? <p role="status">Loading loadout…</p> : <LoadoutPicker key={loadout.join(',')} initial={loadout} balance={balance} busy={busy} save={ids=>void save(ids)}/>}
      <details className="mp-scoring"><summary>Energy and scoring</summary>
        <p>Start with {balance.start_energy} energy. A correct answer restores {balance.correct_energy}, with {balance.rare_energy} extra for an answer with provisional rarity weight {balance.rare_weight} or lower. The meter caps at {balance.capacity}.</p>
        <p>Each prior answer in a correct streak adds {balance.streak_step} points, capped at {balance.streak_cap}. A missed or invalid round breaks the streak. One ability per answering round. Conversion has its own window in the last results reveal.</p>
      </details>
    </section>
    <section id="enhanced-progress" className="panel player-panel account-spaced">
      <h2>Enhanced progress</h2>
      {record?.account ? <>
        <dl className="enh-breakdown">
          <div><dt>Matches</dt><dd>{record.stats.matches}</dd></div><div><dt>Best</dt><dd>{record.stats.best}</dd></div>
          <div><dt>Average</dt><dd>{record.stats.average}</dd></div><div><dt>Best streak</dt><dd>{record.stats.streak}</dd></div>
          <div><dt>Verified wins</dt><dd>{record.stats.wins}</dd></div><div><dt>Enhanced XP</dt><dd>{record.stats.xp}</dd></div>
        </dl>
        <h3 className="account-spaced">Ability use</h3>
        <p className="subheading">{record.favorite?'Most used: '+abilityInfo[record.favorite].title:'No verified activations yet.'}</p>
        <ul className="account-match-list">{Object.entries(record.usage).map(([id,count])=>
          <li key={id}><span>{abilityInfo[id as keyof typeof abilityInfo].title}</span><strong>{count}</strong></li>)}</ul>
        <h3 className="account-spaced">Recent matches</h3>
        {record.recent.length===0&&<p className="subheading">No recorded Enhanced matches yet.</p>}
        <ul className="account-match-list">{record.recent.map((m,index)=><li key={m.completed_at+index}>
          <span className="enh-kind">{m.kind} · {m.correct}/{m.rounds} correct</span><strong>{m.score} pts{m.won?' · Win':''}</strong></li>)}</ul>
      </> : <p className="subheading">{loading?'Loading progress…':<> <Link href="/login">Sign in</Link> to record verified statistics and achievements.</>}</p>}
      <h3 className="account-spaced">Enhanced achievements</h3>
      <p className="subheading">Achievement progress counts completed account matches with at least half the rounds correct and at least three correct answers.</p>
      <ul className="account-match-list">{enhancedAchievements.map(([id,title,detail])=><li key={id}>
        <span><strong>{title}</strong><br/><small>{detail}</small></span>
        <span>{record?.achievements[id]?'Earned':'Locked'}</span>
      </li>)}</ul>
    </section>
  </AccountFrame>;
}
