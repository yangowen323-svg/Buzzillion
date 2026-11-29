'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Trophy } from 'lucide-react';
import { leaderboardQuery, metrics, type Board, type BoardRow, type Metric } from '@/lib/competitive/contracts';
import { categories } from '@/lib/game/schema';
import { AccountFrame, Avatar } from './account-frame';

const titles: Record<Metric,string> = {
  rating:'Ranked rating', classic:'Classic personal best', lifetime:'Lifetime verified Classic score',
  wins:'Competitive wins', mastery:'Classic category mastery',
};
const columns: Record<Metric,string> = {
  rating:'Rating', classic:'Best score', lifetime:'Total score', wins:'Wins', mastery:'Accuracy',
};

function valueLabel(row: BoardRow, metric: Metric) {
  return metric === 'mastery' ? (row.value/100).toFixed(2)+'%' : row.value.toLocaleString('en-US');
}

export function GlobalLeaderboards({enabled}: {enabled:boolean}) {
  const [metric,setMetric] = useState<Metric>('rating');
  const [category,setCategory] = useState<(typeof categories)[number]>('Bees');
  const [search,setSearch] = useState('');
  const [player,setPlayer] = useState('');
  const [filter,setFilter] = useState({search:'',player:''});
  const [page,setPage] = useState(1);
  const [retry,setRetry] = useState(0);
  const [error,setError] = useState('');
  const [result,setResult] = useState<{key:string;board:Board}|{key:string;error:string}>();
  const query = new URLSearchParams({metric,category,...filter,page:String(page)}).toString();
  const current = result?.key === query ? result : undefined;
  const board = current && 'board' in current ? current.board : undefined;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/leaderboard?'+query,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])});
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'Leaderboards are unavailable.');
        if (!controller.signal.aborted) setResult({key:query,board:data as Board});
      } catch (cause) {
        if (!controller.signal.aborted) setResult({key:query,error:cause instanceof Error?cause.message:'Leaderboards are unavailable.'});
      }
    })();
    return () => controller.abort();
  }, [enabled,query,retry]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = leaderboardQuery.safeParse({metric,category,search,player});
    if (!query.success) {
      setError('Use a username prefix or enter a full username of 3–20 letters, numbers, or underscores.');
      return;
    }
    setError('');
    setPage(1);
    setFilter({search:query.data.search,player:query.data.player});
  }

  return <AccountFrame>
    <p className="eyebrow"><Trophy size={16}/> PUBLIC STANDINGS</p>
    <div className="competitive-heading">
      <div><h1>Global leaderboards</h1><p className="subheading">Verified results from players with public profiles.</p></div>
      <Link href="/divisions" className="secondary">Rank divisions <ArrowRight size={16}/></Link>
    </div>
    {enabled ? <section className="panel player-panel account-spaced">
      <form className="account-form board-filters" onSubmit={apply}>
        <label>Leaderboard <select value={metric} onChange={(event)=>{setMetric(event.target.value as Metric);setPage(1);}}>
          {metrics.map(value=><option key={value} value={value}>{titles[value]}</option>)}
        </select></label>
        {metric==='mastery' && <label>Category <select value={category} onChange={event=>{setCategory(event.target.value as typeof category);setPage(1);}}>
          {categories.map(value=><option key={value}>{value}</option>)}
        </select></label>}
        <label>Username search <input value={search} maxLength={20} placeholder="Starts with…" onChange={event=>setSearch(event.target.value)}/></label>
        <label>Player rank lookup <input value={player} maxLength={20} placeholder="Exact username" onChange={event=>setPlayer(event.target.value)}/></label>
        <button className="secondary">Apply filters</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {metric==='mastery' && <p className="subheading">Requires at least 14 verified Classic answers in the category, including incorrect answers.</p>}
      {filter.player && board && <p className="account-notice account-spaced" role="status">{board.player
        ? <><Link href={'/players/'+board.player.username}>{board.player.username}</Link> · #{board.player.rank} · {valueLabel(board.player,metric)}</>
        : 'No public ranking for this player on the selected leaderboard.'}</p>}
      {!current && <p className="subheading account-spaced" role="status">Loading standings…</p>}
      {current && 'error' in current && <div className="error account-spaced" role="alert">{current.error}
        <button type="button" onClick={() => { setResult(undefined); setRetry(value => value + 1); }}>Retry standings</button></div>}
      <div className="board-wrap account-spaced">
        <table className="board-table">
          <caption className="sr-only">{titles[metric]}</caption>
          <thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">{columns[metric]}</th></tr></thead>
          <tbody>{board?.rows.map(row=><tr key={row.username}>
            <td>#{row.rank}</td><th scope="row"><Link href={'/players/'+row.username} className="board-player"><Avatar color={row.avatar} size={28}/>{row.username}</Link></th>
            <td>{valueLabel(row,metric)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {board?.rows.length===0 && <p className="subheading account-spaced" role="status">{filter.search?'No public players match that search.':'No public players to show yet.'}</p>}
      {(page>1 || board?.more) && <div className="competitive-actions account-spaced">
        <button className="secondary" disabled={page===1 || !current} onClick={()=>setPage(page-1)}><ArrowLeft size={16}/> Previous</button>
        <span>Page {page}</span>
        <button className="secondary" disabled={!board?.more || page>=500} onClick={()=>setPage(page+1)}>Next <ArrowRight size={16}/></button>
      </div>}
    </section> : <section className="panel player-panel account-spaced"><h2>Leaderboards are offline</h2><p className="subheading">Global standings are available when the database is connected.</p></section>}
    <p className="account-spaced"><Link className="text-button" href="/matchmaking">Find a public match <ArrowRight size={16}/></Link></p>
  </AccountFrame>;
}
