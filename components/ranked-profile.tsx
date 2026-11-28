'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { divisionIndex, divisions, type RankedMatch, type RankedOverview } from '@/lib/competitive/contracts';
import { accountRequest } from './account-client';
import { RankEmblem } from './rank-emblem';

function RatingGraph({matches}: {matches:RankedMatch[]}) {
  const recent = [...matches].reverse();
  const values = [recent[0].before,...recent.map(match=>match.after)];
  const low = Math.min(...values), high = Math.max(...values);
  const points = values.map((rating,index)=>[12+index*276/(values.length-1),84-68*(rating-low)/Math.max(1,high-low)]);
  return <figure className="rating-graph">
    <figcaption>Rating trend · {values[0]} to {values.at(-1)}</figcaption>
    <svg role="img" aria-label={`Recent rating trend: ${values.join(', ')}`} viewBox="0 0 300 100">
      <path d="M12 84H288M12 50H288M12 16H288" fill="none" stroke="var(--border)"/>
      <polyline points={points.map(point=>point.join(',')).join(' ')} fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
      {points.map(([x,y])=><circle key={x} cx={x} cy={y} r="2.5" fill="var(--accent)"/>)}
    </svg>
  </figure>;
}

export function RankedProfile() {
  const [page,setPage] = useState(1);
  const [state,setState] = useState<{page:number;data?:RankedOverview;error?:string}>();
  const current = state?.page===page ? state : undefined;
  const data = current?.data;
  const player = data?.player;
  useEffect(()=>{
    const controller=new AbortController();
    void accountRequest<RankedOverview>('/api/ranked?page='+page,undefined,controller.signal)
      .then(data=>{if(!controller.signal.aborted) setState({page,data});})
      .catch(error=>{if(!controller.signal.aborted) setState({page,error:error.message});});
    return ()=>controller.abort();
  },[page]);

  const tier = divisionIndex(player?.rating ?? 1000);
  return <section className="panel player-panel account-spaced">
    <div className="competitive-heading">
      <div><p className="eyebrow">COMPETITIVE</p><h2>Ranked play</h2></div>
      <Link className="text-button" href="/leaderboards">Global leaderboards <ArrowRight size={16}/></Link>
    </div>
    {current?.error && <p className="error account-spaced" role="alert">{current.error}</p>}
    {!current && <p className="subheading account-spaced" role="status">Loading ranked results…</p>}
    {data && <>
      <div className="competitive-rating"><RankEmblem tier={tier}/>
        <div><strong>{divisions[tier].label} · {player?.rating ?? 1000} rating</strong>
          <p className="subheading">Peak {player?.peak ?? 1000} · {Math.min(player?.rated_matches ?? 0,data.placements)}/{data.placements} placement matches</p>
        </div>
      </div>
      <progress className="rank-placement" aria-label="Placement match progress" value={Math.min(player?.rated_matches ?? 0,data.placements)} max={data.placements}/>
      {player ? <>
        <p className="subheading">{player.matches} matches · {player.wins} rated first-place finishes · {(player.total_place/Math.max(1,player.matches)).toFixed(1)} average place</p>
        {data.matches.length>0 && <RatingGraph matches={data.matches}/>}
        <h3 className="account-spaced">Competitive match history</h3>
        <ul className="account-match-list">{data.matches.map(match=><li key={match.room_id}>
          <span>#{match.place} · {match.score} pts</span>
          <span>{new Date(match.completed_at).toLocaleDateString()} · {match.abandoned?'Abandoned':match.rated?`${match.after>=match.before?'+':''}${match.after-match.before} rating`:'Unrated'}</span>
        </li>)}</ul>
        {(page>1||data.more) && <div className="competitive-actions account-spaced">
          <button className="secondary" disabled={page===1} onClick={()=>setPage(page-1)}><ArrowLeft size={16}/> Previous</button>
          <span>Page {page}</span>
          <button className="secondary" disabled={!data.more||page===500} onClick={()=>setPage(page+1)}>Next <ArrowRight size={16}/></button>
        </div>}
      </> : <p className="subheading account-spaced">No completed ranked matches yet. <Link className="text-button" href="/matchmaking">Find a match</Link></p>}
    </>}
  </section>;
}
