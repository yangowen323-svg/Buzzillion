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
  return <AccountFrame><section className="panel player-identity"><div className="profile-line">
    <Avatar color={profile.avatar} size={78} /><div><h1>{profile.username}</h1>
    <p className="subheading">Joined {new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(profile.created_at))}</p></div>
  </div></section></AccountFrame>;
}
