'use client';

import { RankedProfile } from './ranked-profile';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Award, CircleCheck, Download, Flame, History, LockKeyhole, Settings2, Target, Trophy } from 'lucide-react';
import { avatars, type CareerAchievement, type Match, type PlayerData, type Preferences, type Profile, type Viewer } from '@/lib/account/contracts';
import { achievementCatalog, achievementProgress, classification, levelForXp } from '@/lib/account/progression';
import { enhancedAchievements } from '@/lib/enhanced/contracts';
import { categories } from '@/lib/game/schema';
import type { MultiplayerResult, MultiplayerStats } from '@/lib/multiplayer/contracts';
import { loadSave, writeSave } from '@/lib/progression';
import { accountRequest } from './account-client';
import { AccountFrame, Avatar } from './account-frame';
import { CosmeticAvatar, CosmeticBanner, CosmeticTitle } from './cosmetic-art';
import { useEquippedCosmetics } from './use-cosmetics';

type Section = 'profile' | 'history' | 'achievements' | 'settings';
const date = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value));
const pct = (n: number, total: number) => total ? Math.round(n * 100 / total) : 0;
const navigation = [
  ['profile', '/profile', 'Profile', Trophy], ['history', '/history', 'Match history', History],
  ['achievements', '/achievements', 'Achievements', Award], ['settings', '/account/settings', 'Account settings', Settings2],
] as const;

function HistoryList({ matches }: { matches: Match[] }) {
  if (!matches.length) return <p className="subheading">No verified matches yet. Finish a Classic match while signed in.</p>;
  return <ul className="account-match-list">{matches.map(match => <li key={match.id}>
    <div><strong>Classic</strong><small>{date(match.completed_at)} · {match.difficulty}</small></div>
    <div><strong>{match.correct}/7 correct</strong><small>{Math.round(match.duration_ms / 1000)}s · +{match.xp} XP</small></div>
    <strong className="accent-text">{match.score} pts</strong>
  </li>)}</ul>;
}

function AchievementCollection({ data }: { data: PlayerData }) {
  const classic: CareerAchievement[] = achievementCatalog.map(([key, title, description]) => {
    const earnedAt = data.achievements.find(award => award.key === key)?.earned_at ?? null;
    const { value: progress, target } = achievementProgress(key, data.totals, data.categories, Boolean(earnedAt));
    return { key, title, description, earnedAt, progress, target };
  });
  const extra = data.extendedAchievements;
  const enhanced: CareerAchievement[] = enhancedAchievements.map(([key, title, description]) => {
    const earnedAt = extra?.enhanced[key] ?? null;
    return { key, title, description, earnedAt, progress: Number(Boolean(earnedAt)), target: 1 };
  });
  const groups = [
    { id: 'classic', title: 'Classic', awards: classic },
    { id: 'enhanced', title: 'Enhanced', awards: extra ? enhanced : [] },
    { id: 'career', title: 'Career', awards: extra?.career ?? [] },
  ];
  const awards = groups.flatMap(group => group.awards);
  return <>
    <section className="panel player-panel">
      <h1>Achievements</h1>
      <p className="subheading">{awards.filter(award => award.earnedAt).length} of {awards.length} earned</p>
    </section>
    {groups.filter(group => group.awards.length).map(group => <section key={group.id}
      className="panel player-panel account-spaced" aria-labelledby={`achievement-group-${group.id}`}>
      <h2 id={`achievement-group-${group.id}`}>{group.title}</h2>
      <ul className="achievement-grid">{group.awards.map(({ key, title, description, earnedAt, progress, target }) => (
        <li key={key} data-earned={Boolean(earnedAt)}>
          <span className="mode-icon classic" aria-hidden="true">{earnedAt ? <Award size={20}/> : <LockKeyhole size={18}/>}</span>
          <h3>{title}</h3><p>{description}</p>
          {earnedAt ? <small>Earned {date(earnedAt)}</small> : <>
            {target > 1 && <progress className="player-progress" aria-label={`${title} progress`} value={progress} max={target}/>}
            <small>{target > 1 ? `${progress.toLocaleString()} / ${target.toLocaleString()}` : 'Locked'}</small>
          </>}
        </li>
      ))}</ul>
    </section>)}
  </>;
}

function MultiplayerSummary() {
  const [record,setRecord]=useState<{stats:MultiplayerStats|null;matches:MultiplayerResult[]}>();
  useEffect(()=>{
    const controller=new AbortController();
    void accountRequest<{stats:MultiplayerStats|null;matches:MultiplayerResult[]}>('/api/multiplayer',undefined,controller.signal)
      .then(setRecord,()=>{});
    return ()=>controller.abort();
  },[]);
  if (!record?.stats) return null;
  const {stats,matches}=record;
  return <section className="panel player-panel privacy-panel">
    <h2><Trophy size={20} /> Private multiplayer</h2>
    <p className="subheading">{stats.matches} matches · Best {stats.best} points · {pct(stats.correct,stats.rounds)}% accuracy · {stats.xp} multiplayer XP</p>
    <ul className="account-match-list">{matches.map(match=><li key={match.room_id}>
      <div><strong>Private room</strong><small>{date(match.completed_at)}</small></div>
      <div><strong>#{match.place}</strong><small>{match.correct}/{match.rounds} correct · +{match.xp} XP</small></div>
      <strong className="accent-text">{match.score} pts</strong>
    </li>)}</ul>
  </section>;
}

function Overview({ profile, data }: { profile: Profile; data: PlayerData }) {
  const equipment = useEquippedCosmetics();
  const totals = data.totals;
  const xp = totals?.xp ?? 0;
  const level = levelForXp(xp);
  const rows = [
    ['Matches', totals?.matches ?? 0], ['Personal best', totals?.best ?? '—'],
    ['Average score', totals?.matches ? (totals.lifetime_score / totals.matches).toFixed(1) : '—'],
    ['Accuracy', totals ? `${pct(totals.correct, totals.correct + totals.incorrect)}%` : '—'],
    ['Current streak', `${totals && classification(totals.last_play_day) ? totals.streak : 0} days`],
    ['Longest streak', `${totals?.longest_streak ?? 0} days`],
  ];
  return <>
    <section className="panel player-identity">
      <CosmeticBanner id={equipment.banner} />
      <div className="profile-line"><CosmeticAvatar avatarId={equipment.avatar} frameId={equipment.frame}>
        <Avatar color={profile.avatar} size={78} />
      </CosmeticAvatar><div><h1>{profile.username}</h1><CosmeticTitle id={equipment.title} />
        <p className="subheading">{level.title} · Joined {date(profile.created_at)}</p></div></div>
      <div className="level-caption"><strong>Level {level.level}</strong><span>{level.progress} / {level.next} XP to next level</span></div>
      <progress className="player-progress" aria-label="XP to next level" value={level.progress} max={level.next} />
      <p className="subheading">{xp.toLocaleString()} total XP · {profile.visibility === 'public' ? 'Public profile' : 'Private profile'}</p>
      <Link href="/cosmetics" className="account-inline-link">Customize profile <ArrowRight size={14} /></Link>
    </section>
    <dl className="profile-stats">{rows.map(([label, value]) => <div className="panel" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <div className="profile-analytics">
      <section className="panel player-panel"><h2><Target size={20} /> Category mastery</h2>
        <ul className="chart-list">{categories.map(category => {
          const row = data.categories.find(entry => entry.category === category);
          const label = row ? `${row.correct} of ${row.total} correct, ${pct(row.correct, row.total)} percent` : 'No rounds yet';
          return <li key={category}><span>{category}</span><meter min={0} max={100} value={row ? pct(row.correct, row.total) : 0} aria-label={`${category}: ${label}`} />
            <small>{row ? `${pct(row.correct, row.total)}%` : '—'}</small></li>;
        })}</ul>
      </section>
      <section className="panel player-panel"><h2><Flame size={20} /> Recent score trend</h2>
        {data.matches.length ? <ol className="chart-list trend-list">{[...data.matches].reverse().map(match => <li key={match.id}>
          <span>{date(match.completed_at)}</span><meter min={0} max={700} value={match.score} aria-label={`${date(match.completed_at)}: ${match.score} of 700 points`} /><small>{match.score}</small>
        </li>)}</ol> : <p className="subheading">Your scores will appear after your first verified match.</p>}
        <h3 className="account-subhead">Recent matches</h3><HistoryList matches={data.matches.slice(0, 3)} />
        <Link className="account-inline-link" href="/history">All matches <ArrowRight size={14} /></Link>
      </section>
    </div>
    <MultiplayerSummary/>
    <RankedProfile/>
  </>;
}

function ProfileForm({ profile, finish }: { profile?: Profile; finish: () => void }) {
  const [avatar, setAvatar] = useState<Profile['avatar']>(profile?.avatar ?? 'amber');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true); setError(''); setNotice('');
    try {
      await accountRequest('/api/account/data', { action: 'profile', ...values, avatar });
      setNotice('Profile saved.');
      finish();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <form className="account-form" onSubmit={submit}>
    <label>Username<input name="username" defaultValue={profile?.username} minLength={3} maxLength={20} pattern="[A-Za-z][A-Za-z0-9_]{2,19}" autoComplete="username" required /></label>
    <fieldset className="avatar-picker"><legend>Default avatar</legend>
      {avatars.map(color => <label key={color} className="avatar-choice"><input type="radio" name="avatar" value={color}
        checked={avatar === color} onChange={() => setAvatar(color)} aria-label={color} /><Avatar color={color} size={41} /></label>)}
    </fieldset>
    <label>Profile visibility<select name="visibility" defaultValue={profile?.visibility ?? 'private'}><option value="private">Private</option><option value="public">Public profile and leaderboards</option></select></label>
    <p className="subheading">Public profiles show your username, equipped profile cosmetics, and join date. Match history stays private.</p>
    {error && <p className="error" role="alert">{error}</p>}{notice && <p className="account-notice" role="status">{notice}</p>}
    <button className="primary" disabled={busy}>{profile ? 'Save profile' : 'Create profile'} <CircleCheck size={17} /></button>
  </form>;
}

function Settings({ viewer, refresh }: { viewer: Extract<Viewer, {state:'account'}>; refresh: () => void }) {
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function action(path: string, payload: object, prefs?: Preferences) {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await accountRequest<{ message?: string; next?: string }>(path, payload);
      if (prefs && !writeSave({ ...loadSave(), settings: prefs })) setError('Preferences were saved to your account. Browser storage is unavailable.');
      if (result.next) window.location.assign(result.next);
      else setNotice(result.message ?? '');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <>
    <div className="settings-title"><h1>Account settings</h1><button className="secondary" disabled={busy}
      onClick={() => void action('/api/account/auth', {action:'logout'})}>Sign out</button></div>
    {error && <p className="error" role="alert">{error}</p>}{notice && <p className="account-notice" role="status">{notice}</p>}
    <div className="profile-analytics">
      <section className="panel player-panel"><h2>Profile and visibility</h2>
        <ProfileForm profile={viewer.profile} finish={refresh} />
        {viewer.profile.visibility === 'public' && <Link className="account-inline-link" href={`/players/${viewer.profile.username}`}>Open public profile <ArrowRight size={14} /></Link>}
      </section>
      <section className="panel player-panel"><h2>Preferences</h2>
        <form className="account-form" onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          const prefs = { sound: values.has('sound'), reducedMotion: values.has('motion') };
          void action('/api/account/data', { action: 'preferences', preferences: prefs }, prefs);
        }}>
          <label className="check-row"><input type="checkbox" name="sound" defaultChecked={viewer.preferences?.sound} /> Sound effects</label>
          <label className="check-row"><input type="checkbox" name="motion" defaultChecked={viewer.preferences?.reducedMotion} /> Reduced motion</label>
          <button className="secondary" disabled={busy}>Save and apply to this browser</button>
        </form>
        <h3 className="account-subhead">Guest data</h3><p className="subheading">Bring this browser’s preferences and up to 100 matches into a private archive. Imported matches do not count toward account statistics, XP or achievements.</p>
        <button className="secondary account-spaced" disabled={busy} onClick={() => {
          const save = loadSave();
          void action('/api/account/data', {action:'import', preferences:save.settings, history:save.history.slice(0,100)});
        }}>Import this browser</button>
      </section>
    </div>
    <section className="panel player-panel privacy-panel"><h2><LockKeyhole size={19} /> Your data</h2>
      <a className="secondary account-spaced" href="/api/account/data?part=export"><Download size={16} /> Export account data</a>
      <details className="delete-control"><summary>Delete account</summary>
        <p className="subheading">This permanently deletes your profile, verified results and imported history. Sign in again if your last sign-in was over 10 minutes ago.</p>
        <form className="account-form" onSubmit={event => {
          event.preventDefault();
          void action('/api/account/data', { action: 'delete', confirmation: new FormData(event.currentTarget).get('confirmation') });
        }}>
          <label>Type {viewer.profile.username} to confirm<input name="confirmation" maxLength={20} required /></label>
          <button className="danger-button" disabled={busy}>Permanently delete account</button>
        </form>
      </details>
    </section>
  </>;
}

export function PlayerView({ section }: { section: Section }) {
  const router = useRouter();
  const [viewer, setViewer] = useState<Viewer>();
  const [data, setData] = useState<PlayerData>();
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    void (async () => {
      try {
        const account = await accountRequest<Viewer>('/api/account/data', undefined, signal);
        setViewer(account);
        if (account.state === 'account' && section !== 'settings') {
          const part = section === 'profile' ? 'overview' : section;
          setData(await accountRequest<PlayerData>(`/api/account/data?part=${part}&page=${page}`, undefined, signal));
        }
      } catch (cause) { if (!controller.signal.aborted) setError((cause as Error).message); }
    })();
    return () => controller.abort();
  }, [section, page, refresh]);
  const reload = () => { setError(''); setRefresh(value => value + 1); };
  const changePage = (next: number) => { setData(undefined); setError(''); setPage(next); };
  return <AccountFrame reducedMotion={viewer?.state === 'account' && viewer.preferences?.reducedMotion}>
    {error ? <section className="panel player-panel"><h1>Account unavailable</h1><p className="subheading" role="alert">{error}</p>
      <button className="secondary account-spaced" onClick={reload}>Retry</button></section>
      : !viewer ? <p className="account-notice" role="status">Loading your account…</p>
      : viewer.state === 'offline' || viewer.state === 'guest' ? <section className="panel player-panel"><h1>{viewer.state === 'offline' ? 'Accounts are offline' : 'Sign in to view your profile'}</h1>
        <p className="subheading">You can continue playing Classic as a guest.</p><div className="account-spaced"><Link className="primary" href={viewer.state === 'offline' ? '/' : '/login'}>{viewer.state === 'offline' ? 'Play Classic' : 'Sign in'}</Link></div>
      </section> : viewer.state === 'onboarding' ? <section className="panel auth-panel"><h1>Choose your username</h1><p className="subheading">Finish setup to save verified Classic results.</p>
        <ProfileForm finish={reload} />
        <button className="text-button account-spaced" onClick={async () => {
          try { await accountRequest('/api/account/auth', { action: 'logout' }); router.replace('/'); router.refresh(); }
          catch (cause) { setError((cause as Error).message); }
        }}>Sign out</button>
      </section> : viewer.state === 'account' && <>
        <nav className="profile-nav" aria-label="Player account">{navigation.map(([key, href, label, Icon]) =>
          <Link key={key} href={href} aria-current={section === key ? 'page' : undefined}><Icon size={17} />{label}</Link>)}</nav>
        {section === 'settings' ? <Settings viewer={viewer} refresh={reload} />
          : !data ? <p className="account-notice" role="status">Loading player statistics…</p>
          : section === 'profile' ? <Overview profile={viewer.profile} data={data} />
          : section === 'history' ? <>
            <section className="panel player-panel"><h1>Match history</h1><HistoryList matches={data.matches} />
              {(page > 1 || data.hasMore) && <nav className="pagination" aria-label="History pages">
                <button className="secondary" disabled={page === 1} onClick={() => changePage(page - 1)}><ArrowLeft size={15} /> Previous</button>
                <span>Page {page}</span><button className="secondary" disabled={!data.hasMore || page >= 99999} onClick={() => changePage(page + 1)}>Next <ArrowRight size={15} /></button>
              </nav>}
            </section>
            {!!data.guest.length && <section className="panel player-panel privacy-panel"><h2>Imported guest history</h2>
              <p className="subheading">Unverified browser records</p><ul className="account-match-list">{data.guest.map(match => <li key={match.id}>
                <span>{date(match.playedAt)}</span><span>{match.correct}/7 correct</span><strong>{match.score} pts</strong>
              </li>)}</ul></section>}
          </> : <AchievementCollection data={data}/>}
      </>}
  </AccountFrame>;
}
