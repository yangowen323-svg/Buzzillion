import Link from 'next/link';
import { ArrowRight, Trophy } from 'lucide-react';
import { AccountFrame } from '@/components/account-frame';
import { RankEmblem } from '@/components/rank-emblem';
import { divisions } from '@/lib/competitive/contracts';

export const metadata = { title: 'Rank divisions | Buzzillion' };

const number = new Intl.NumberFormat('en-US');
export default function Page() {
  return <AccountFrame>
    <p className="eyebrow"><Trophy size={16}/> RANKED</p>
    <div className="competitive-heading"><div><h1>Rank divisions</h1><p className="subheading">Start at 1,000 rating and establish your rank through placement matches.</p></div>
      <Link className="secondary" href="/leaderboards">Global leaderboards <ArrowRight size={16}/></Link></div>
    <ul className="rank-collection account-spaced">{divisions.map((division,index)=><li key={division.label} className="panel player-panel">
      <RankEmblem tier={index} size={64}/>
      <h2>{division.label}</h2><p className="subheading">{number.format(division.minimum)}
        {divisions[index+1] ? '–'+number.format(divisions[index+1].minimum-1) : '+'} rating</p>
    </li>)}</ul>
    <p className="subheading account-spaced">Division thresholds are beta defaults.</p>
  </AccountFrame>;
}
