import { divisions } from '@/lib/competitive/contracts';

export function RankEmblem({ tier, size = 48 }: { tier: number; size?: number }) {
  const { color } = divisions[tier];
  return (
    <svg aria-hidden="true" className="rank-emblem" width={size} height={size} viewBox="0 0 48 48" fill="none" style={{color}}>
      <path d="M24 2.5 42.5 13v22L24 45.5 5.5 35V13L24 2.5Z" fill="currentColor" fillOpacity=".08" stroke="currentColor" strokeWidth="1.5" />
      {tier >= 2 && <path d="M24 7.4 38 15.5v17L24 40.6 10 32.5v-17L24 7.4Z" stroke="currentColor" strokeOpacity=".45" />}
      <path d="M24 14l6.5 7.5-6.5 12-6.5-12L24 14Z" fill="currentColor" fillOpacity={tier === 0 ? '.45' : '.92'} />
      {tier >= 1 && <path d="m19.5 24-6.5-2 1.7 6.2 5.4 1.3m8.4-5.5 6.5-2-1.7 6.2-5.4 1.3" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />}
      {tier >= 3 && <path d="m18 13 3-3m9 3-3-3m-9 25 6 2.5 6-2.5" stroke="currentColor" strokeOpacity=".8" />}
      {tier >= 4 && <path d="m8 18-4 4v6l4 4m32-14 4 4v6l-4 4" stroke="currentColor" strokeWidth="1.5" />}
      {tier === 5 && <path d="m24 3.5 1.6 3.2L24 10l-1.6-3.3L24 3.5Zm0 34.5 1.6 3.3-1.6 3.2-1.6-3.2L24 38Z" fill="currentColor" />}
    </svg>
  );
}
