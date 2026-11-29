'use client';

import Image from 'next/image';
import Link from 'next/link';
import { Archive, ArrowRight, CalendarDays, Check, CircleHelp, Flower2, Gift, LockKeyhole, Sparkles, Trophy } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccountFrame } from '@/components/account-frame';
import { accountRequest } from '@/components/account-client';
import { CosmeticPreview } from '@/components/cosmetic-art';
import { cosmeticById, firstBloomCatalog } from '@/lib/cosmetics/catalog';
import { archivePageLimit, missionModeLabels, type Mission, type MissionOverview, type Season, type SeasonArchiveResponse, type SeasonResponse, type SeasonStanding } from '@/lib/season/contracts';
import styles from './season-dashboard.module.css';

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const timeFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
});
const formatNumber = new Intl.NumberFormat('en-US');
const firstBloomPreview: Season = {
  id: 'first-bloom', name: 'The First Bloom', status: 'upcoming', startsAt: null, endsAt: null,
  durationDays: 60, maxLevel: 50, resetPercent: 0, xp: 0, level: 0, ranked: null,
  xpLeaderboard: [], rankedLeaderboard: [], rewards: firstBloomCatalog.map((item, index) => ({ level: index + 1, cosmetic: item.id, earned: false })),
};

function DateLabel({ value, dateOnly = false }: { value: string; dateOnly?: boolean }) {
  return <time dateTime={value}>{(dateOnly ? dateFormat : timeFormat).format(new Date(value))}</time>;
}

function timeLeft(value: string, now: number) {
  const minutes = Math.floor((Date.parse(value) - now) / 60_000);
  if (minutes < 0) return 'less than a minute';
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor(minutes / 60) % 24;
  if (days) return `${days}d ${hours}h`;
  return minutes ? `${hours ? `${hours}h ` : ''}${minutes % 60}m` : 'less than a minute';
}

function useSeasonClock(serverNow: string | undefined) {
  const [clock, setClock] = useState<{ origin: string; elapsed: number } | null>(null);
  useEffect(() => {
    if (!serverNow) return;
    const received = Date.now();
    const tick = window.setInterval(() => setClock({ origin: serverNow, elapsed: Date.now() - received }), 15_000);
    return () => window.clearInterval(tick);
  }, [serverNow]);
  if (!serverNow) return 0;
  return Date.parse(serverNow) + (clock?.origin === serverNow ? clock.elapsed : 0);
}

function SeasonNav({ archive }: { archive: boolean }) {
  return <nav className={`profile-nav ${styles.nav}`} aria-label="Season navigation">
    <Link href="/season" aria-current={!archive ? 'page' : undefined}><Flower2 size={16} aria-hidden /> Current season</Link>
    <Link href="/season/archive" aria-current={archive ? 'page' : undefined}><Archive size={16} aria-hidden /> Archive</Link>
    <Link href="/daily"><CalendarDays size={16} aria-hidden /> Daily Challenge</Link>
    <Link href="/cosmetics"><Sparkles size={16} aria-hidden /> Cosmetics</Link>
  </nav>;
}

function SeasonHero({ season, offline, now }: { season: Season | null; offline: boolean; now: number }) {
  const status = season?.status === 'active' ? 'Active' : season?.startsAt ? 'Scheduled' : season || offline ? 'Unscheduled' : 'Between seasons';
  const date = season?.status === 'active' ? season.endsAt : season?.startsAt;
  const phase = season?.status === 'active' ? 'Closes' : 'Opens';
  return <section className={styles.hero} aria-labelledby="season-title">
    <Image className={styles.art} fill src="/hive-art.webp" sizes="(max-width: 1020px) 100vw, 980px" alt="" priority />
    <span className={styles.shade} />
    <div className={styles.heroContent}>
      <p className="eyebrow"><Flower2 size={15} aria-hidden /> SEASONAL PROGRESSION</p>
      <h1 id="season-title">{season?.name ?? 'Buzzillion seasons'}</h1>
      <p className={styles.heroLead}>Earn seasonal XP, complete missions, and unlock cosmetics as you level up.</p>
      <div className={styles.heroMeta}>
        <span className={styles.status} data-active={status === 'Active'}><span className="status-dot" /> {status}</span>
        {date && (Date.parse(date) > now ? <span>{phase} in {timeLeft(date, now)}</span> : <span>Schedule is updating</span>)}
      </div>
      {status === 'Unscheduled' && <p className={styles.muted}>The season has no start or end date yet.</p>}
      {offline && <p className={styles.muted}>Showing the First Bloom preview while the season service is offline.</p>}
      {season?.startsAt && season.endsAt && <p className={styles.muted}><DateLabel value={season.startsAt} /> – <DateLabel value={season.endsAt} /></p>}
    </div>
  </section>;
}

function PersonalProgress({ season }: { season: Season }) {
  const capped = season.level >= season.maxLevel;
  const levelXp = Math.max(0, Math.min(100, season.xp - season.level * 100));
  return <section className={styles.panel} aria-labelledby={`personal-${season.id}`}>
    <div className={styles.sectionHead}>
      <div><h2 id={`personal-${season.id}`}>Your season</h2><p className={styles.muted}>{formatNumber.format(season.xp)} seasonal XP</p></div>
      <strong className={styles.level}>Level {season.level} <small>/ {season.maxLevel}</small></strong>
    </div>
    {capped ? <p className={styles.xpCaption}><Trophy size={18} aria-hidden /> Maximum level reached</p> : <>
      <progress className={styles.progress} aria-label="Progress to the next season level" max={100} value={levelXp} />
      <p className={styles.xpCaption}>{100 - levelXp} XP to level {season.level + 1}</p>
    </>}
    {season.ranked && <p className={styles.xpCaption}>Ranked rating {season.ranked.rating} · {season.ranked.matches} rated matches · {season.ranked.wins} wins</p>}
  </section>;
}

function RewardTrack({ season }: { season: Season }) {
  const rewards = new Map(season.rewards.map(reward => [reward.level, reward]));
  const earned = season.rewards.filter(reward => reward.earned).length;
  return <section id="reward-track" className={styles.panel} aria-labelledby="reward-heading">
    <div className={styles.sectionHead}>
      <div><h2 id="reward-heading"><Gift size={22} aria-hidden /> Reward track</h2><p className={styles.muted}>Preview every level reward.</p></div>
      <span className={styles.muted}>{earned} of {season.rewards.length} unlocked</span>
    </div>
    <ol className={styles.track} role="list" aria-label="Season reward levels">
      {Array.from({ length: season.maxLevel }, (_, index) => {
        const level = index + 1;
        const reward = rewards.get(level);
        const item = reward && cosmeticById(reward.cosmetic);
        const state = !reward ? 'None' : reward.earned ? 'Unlocked' : 'Locked';
        return <li key={level} data-earned={reward?.earned ?? false}>
          <div className={styles.trackTop}><strong>Level {level}</strong><span>{formatNumber.format(level * 100)} XP</span></div>
          <div className={styles.rewardItem}>{item ? <CosmeticPreview item={item} /> : <Gift size={24} aria-hidden />}
            <span>{item?.name ?? reward?.cosmetic ?? 'No reward'}</span></div>
          <small>{reward?.earned ? <Check size={13} aria-hidden /> : reward ? <LockKeyhole size={13} aria-hidden /> : null}{state}</small>
        </li>;
      })}
    </ol>
  </section>;
}

function RecentAwards({ seasons, missions, now }: { seasons: Season[]; missions: MissionOverview | null; now: number }) {
  const recent = (time: string | null | undefined) => Boolean(time && Date.parse(time) >= now - 7 * 86_400_000);
  const awards = [
    ...seasons.flatMap(season => season.rewards.filter(reward => recent(reward.earnedAt)).map(reward => ({
      key: `${season.id}-${reward.level}`, label: cosmeticById(reward.cosmetic)?.name ?? reward.cosmetic, at: reward.earnedAt!,
    }))),
    ...(missions?.achievements ?? []).filter(award => recent(award.earnedAt)).map(award => ({ key: award.key, label: award.title, at: award.earnedAt! })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 5);
  if (!awards.length) return null;
  return <aside className={styles.awards} aria-labelledby="recent-awards">
    <Gift size={22} aria-hidden /><div><h2 id="recent-awards">Recently unlocked</h2><ul>{awards.map(award => <li key={award.key}>{award.label} <span>· <DateLabel value={award.at} dateOnly /></span></li>)}</ul></div>
  </aside>;
}

function MissionCard({ mission, now, guest }: { mission: Mission; now: number; guest: boolean }) {
  const complete = Boolean(mission.completedAt);
  const status = complete ? 'Completed' : Date.parse(mission.endsAt) <= now ? 'Expired' : Date.parse(mission.startsAt) > now ? 'Scheduled' : guest ? 'Available' : 'In progress';
  const eligible = mission.modes.map(mode => missionModeLabels[mode] ?? mode).join(', ');
  return <li className={styles.mission}>
    <div className={styles.missionHead}><h4>{mission.title}</h4><span className={styles.status} data-active={complete}>{status}</span></div>
    <p>{mission.description}</p>
    <p className={styles.muted}>Eligible: {eligible || 'All verified modes'}{mission.category ? ` · ${mission.category}` : ''}</p>
    {!guest && <progress className={styles.progress} aria-label={`${mission.title} progress`} max={mission.target} value={Math.min(mission.target, mission.progress)} />}
    <div className={styles.missionHead}><small>{guest ? `Target ${mission.target}` : `${Math.min(mission.target, mission.progress)} / ${mission.target}`}</small><strong>+{mission.xp} XP</strong></div>
  </li>;
}

function MissionSchedule({ label, missions, now, guest }: { label: string; missions: Mission[]; now: number; guest: boolean }) {
  const period = missions[0];
  return <section aria-label={`${label} missions`}>
    <h3>{label}</h3>
    {period ? <>
      <p className={styles.muted}><DateLabel value={period.startsAt} /> – <DateLabel value={period.endsAt} /></p>
      <p className={styles.muted}>{Date.parse(period.endsAt) > now ? `Rotation ends in ${timeLeft(period.endsAt, now)}` : 'Rotation ended'}</p>
      <ul className={styles.missions}>{missions.map(mission => <MissionCard key={mission.key} mission={mission} now={now} guest={guest} />)}</ul>
    </> : <p className={styles.muted}>No {label.toLowerCase()} missions are available.</p>}
  </section>;
}

function Missions({ missions, guest, active, now }: { missions: MissionOverview | null; guest: boolean; active: boolean; now: number }) {
  return <>
    <section id="missions" className={styles.panel} aria-labelledby="missions-heading">
      <div className={styles.sectionHead}><div><h2 id="missions-heading"><CalendarDays size={22} aria-hidden /> Missions</h2>
        <p className={styles.muted}>Daily and weekly rotations follow UTC. {missions && !active && 'Mission XP is awarded during an active season.'}</p></div></div>
      {missions ? <div className={styles.split}><MissionSchedule label="Daily" missions={missions.daily} now={now} guest={guest} /><MissionSchedule label="Weekly" missions={missions.weekly} now={now} guest={guest} /></div>
        : <p className={styles.muted}>Missions are temporarily unavailable.</p>}
      {guest && <Link className={`account-inline-link ${styles.signIn}`} href="/login">Sign in to track mission progress <ArrowRight size={16} aria-hidden /></Link>}
    </section>
    {!!missions?.achievements.length && <section id="season-achievements" className={styles.panel} aria-labelledby="season-achievements-heading">
      <div className={styles.sectionHead}><div><h2 id="season-achievements-heading"><Trophy size={22} aria-hidden /> Achievements</h2>
        <p className={styles.muted}>{guest ? `${missions.achievements.length} achievements` : `${missions.achievements.filter(award => award.earnedAt).length} of ${missions.achievements.length} earned`}</p></div></div>
      <ul className={styles.achievements}>{missions.achievements.map(award => <li key={award.key} data-earned={Boolean(award.earnedAt)}>
        <h3>{award.title}</h3><p className={styles.muted}>{award.description}</p>
        {!guest && <><progress className={styles.progress} aria-label={`${award.title} progress`} max={award.target} value={Math.min(award.target, award.progress)} />
          <small>{award.earnedAt ? <>Earned <DateLabel value={award.earnedAt} dateOnly /></> : `${Math.min(award.target, award.progress)} / ${award.target}`}</small></>}
      </li>)}</ul>
    </section>}
  </>;
}

function StandingTable({ title, rows, value }: { title: string; rows: SeasonStanding[]; value: string }) {
  return <section aria-label={title}>
    <h3>{title}</h3>
    {!rows.length ? <p className={styles.muted}>No standings to show.</p> : <table className={styles.standings} aria-label={title}>
      <thead><tr><th scope="col">Place</th><th scope="col">Player</th><th scope="col">{value}</th></tr></thead>
      <tbody>{rows.map(row => <tr key={`${row.rank}-${row.username}`}><td>{row.rank}</td><th scope="row">{row.username}</th><td>{formatNumber.format(row.value)}</td></tr>)}</tbody>
    </table>}
  </section>;
}

function Leaderboards({ season }: { season: Season }) {
  return <div className={styles.split}>
    <StandingTable title="Season XP" rows={season.xpLeaderboard} value="XP" />
    <StandingTable title="Ranked" rows={season.rankedLeaderboard} value="Rating" />
  </div>;
}

function archiveLink(page: number) { return page === 1 ? '/season/archive' : `/season/archive?page=${page}`; }

function SeasonArchive({ data }: { data: SeasonArchiveResponse | null }) {
  const online = data && data.state !== 'offline' ? data : null;
  const archive = online?.archive ?? [];
  return <>
    <header className={styles.archiveHead}><h1>Season archive</h1><p className={styles.muted}>Final season standings, progression, and rewards.</p></header>
    {data?.state === 'offline' && <p className={styles.panel}>The archive is temporarily unavailable.</p>}
    {online && !archive.length && <p className={styles.panel}>{online.page === 1 ? 'There are no completed seasons yet.' : 'There are no completed seasons on this page.'}</p>}
    {archive.map((season, index) => <details key={season.id} className={styles.archive} open={index === 0 || undefined}>
      <summary><span>{season.name}</span>{season.startsAt && season.endsAt && <small><DateLabel value={season.startsAt} dateOnly /> – <DateLabel value={season.endsAt} dateOnly /></small>}</summary>
      <div className={styles.archiveBody}>
        {data?.state === 'account' && <p className={styles.archiveResult}>Your finish: <strong>Level {season.level} / {season.maxLevel}</strong> · <strong>{formatNumber.format(season.xp)} XP</strong> · {season.rewards.filter(reward => reward.earned).length} rewards unlocked</p>}
        {data?.state === 'account' && season.ranked && <p className={styles.archiveResult}>Your ranked snapshot: <strong>{season.ranked.rating} rating</strong> · {season.ranked.matches} rated matches · {season.ranked.wins} wins</p>}
        <Leaderboards season={season} />
        {data?.state === 'account' && season.rewards.some(reward => reward.earned) && <div className={styles.archiveRewards}>
          <h3>Rewards you earned</h3><ul>{season.rewards.filter(reward => reward.earned).map(reward => <li key={reward.level}>{cosmeticById(reward.cosmetic)?.name ?? reward.cosmetic} · Level {reward.level}</li>)}</ul>
        </div>}
      </div>
    </details>)}
    {online && (online.page > 1 || online.hasMore) && <nav className={styles.archivePagination} aria-label="Archive pages">
      {online.page > 1 && <Link className="secondary" href={archiveLink(online.page - 1)}>Newer seasons</Link>}
      <span>Page {online.page}</span>
      {online.hasMore && online.page < archivePageLimit && <Link className="secondary" href={archiveLink(online.page + 1)}>Older seasons</Link>}
    </nav>}
  </>;
}

function useSeasonData<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [requestId, setRequestId] = useState(0);
  const refresh = useCallback(() => { setError(''); setRequestId(id => id + 1); }, []);
  useEffect(() => {
    const controller = new AbortController();
    void accountRequest<T>(path, undefined, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)])).then(result => {
      if (controller.signal.aborted) return;
      setData(result);
      setError('');
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Season data is temporarily unavailable.');
    });
    return () => controller.abort();
  }, [path, requestId]);
  return { data, error, refresh };
}

function LoadStatus({ loading, error, refresh }: { loading: boolean; error: string; refresh: () => void }) {
  if (error) return <div role="alert" className={styles.error}><CircleHelp size={22} aria-hidden /><span>{error}</span>
    <button type="button" className="secondary" onClick={refresh}>Try again</button></div>;
  if (loading) return <p className={styles.panel} role="status">Loading season data…</p>;
  return null;
}

export function SeasonArchiveDashboard({ page }: { page: number }) {
  const { data, error, refresh } = useSeasonData<SeasonArchiveResponse>(`/api/season?archivePage=${page}`);
  return <AccountFrame reducedMotion={data && data.state !== 'offline' ? data.reducedMotion : undefined}>
    <SeasonNav archive />
    <SeasonArchive data={data} />
    <LoadStatus loading={!data} error={error} refresh={refresh} />
  </AccountFrame>;
}

export function SeasonDashboard() {
  const { data, error, refresh } = useSeasonData<SeasonResponse>('/api/season');
  const online = data && data.state !== 'offline' ? data : null;
  const now = useSeasonClock(online?.overview.serverNow);
  const current = online?.overview.current ?? null;
  const upcoming = online?.overview.upcoming ?? null;
  const shown = current ?? upcoming ?? (data?.state === 'offline' ? firstBloomPreview : null);
  const jumped = useRef(false);
  useEffect(() => {
    if (!data || jumped.current) return;
    const id = window.location.hash.slice(1);
    if (['reward-track', 'missions', 'season-achievements'].includes(id)) document.getElementById(id)?.scrollIntoView();
    jumped.current = true;
  }, [data]);
  useEffect(() => {
    if (!online) return;
    const serverTime = Date.parse(online.overview.serverNow);
    const next = [current?.endsAt, upcoming?.startsAt, online.missions?.daily[0]?.endsAt, online.missions?.weekly[0]?.endsAt]
      .flatMap(value => value && Date.parse(value) > serverTime ? [Date.parse(value) - serverTime] : []).sort((a, b) => a - b)[0];
    if (next === undefined || next >= 2_147_482_000) return;
    const timer = window.setTimeout(refresh, next + 1000);
    return () => window.clearTimeout(timer);
  }, [current?.endsAt, online, refresh, upcoming?.startsAt]);
  return <AccountFrame reducedMotion={online?.reducedMotion}>
    <SeasonNav archive={false} />
    {data && <>
      <SeasonHero season={shown} offline={data.state === 'offline'} now={now} />
      {current && upcoming && <p className={`${styles.panel} ${styles.next}`}>Next season <strong>{upcoming.name}</strong> · {upcoming.startsAt ? <DateLabel value={upcoming.startsAt} /> : 'Unscheduled'}</p>}
      {online?.state === 'account' && <RecentAwards seasons={current ? [current, ...online.overview.archive] : online.overview.archive} missions={online.missions} now={now} />}
      {current && online?.state === 'account' && <PersonalProgress season={current} />}
      {shown && <nav className={styles.jumps} aria-label="On this page">
        <a href="#missions">Missions</a><a href="#reward-track">Reward track</a>{online?.missions?.achievements.length ? <a href="#season-achievements">Achievements</a> : null}
      </nav>}
      <Missions missions={online?.missions ?? null} guest={data.state === 'guest'} active={Boolean(current)} now={now} />
      {shown && <RewardTrack season={shown} />}
      {current && <section className={styles.panel} aria-labelledby="season-standings"><div className={styles.sectionHead}><h2 id="season-standings"><Trophy size={22} aria-hidden /> Leaderboards</h2></div><Leaderboards season={current} /></section>}
    </>}
    <LoadStatus loading={!data} error={error} refresh={refresh} />
  </AccountFrame>;
}
