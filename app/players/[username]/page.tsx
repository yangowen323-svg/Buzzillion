import { divisionIndex, divisions } from '@/lib/competitive/contracts';
import { RankEmblem } from '@/components/rank-emblem';
import { publicRanked } from '@/lib/server/ranked';
import { notFound } from 'next/navigation';
import { AccountFrame, Avatar } from '@/components/account-frame';
import { usernameSchema } from '@/lib/account/contracts';
import { config, database } from '@/lib/server/supabase';
import { publicProfile } from '@/lib/server/players';

export const dynamic = 'force-dynamic';
export default async function PublicPlayer({ params }: { params: Promise<{ username: string }> }) {
  const name = usernameSchema.safeParse((await params).username);
  if (!name.success || !config()) notFound();
  const profile = await publicProfile(database(), name.data).catch(() => undefined);
  if (profile === null) notFound();
  if (!profile) return <AccountFrame><section className="panel player-panel"><h1>Profile unavailable</h1><p className="subheading">Try again later.</p></section></AccountFrame>;
  const ranked = await publicRanked(name.data).catch(() => null);
  const tier = ranked ? divisionIndex(ranked.rating) : 0;
  return <AccountFrame><section className="panel player-identity"><div className="profile-line">
    <Avatar color={profile.avatar} size={78} /><div><h1>{profile.username}</h1>
    <p className="subheading">Joined {new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(profile.created_at))}</p></div>
  </div></section>
  {ranked && <section className="panel player-panel account-spaced"><h2>Ranked play</h2>
    <div className="competitive-rating"><RankEmblem tier={tier}/><div>
      <strong>{divisions[tier].label} · {ranked.rating} rating</strong>
      <p className="subheading">Peak {ranked.peak} · {ranked.wins} rated first-place finishes</p>
    </div></div>
  </section>}
  </AccountFrame>;
}
