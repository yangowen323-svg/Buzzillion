'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { AccountFrame } from '@/components/account-frame';
import { accountRequest } from '@/components/account-client';
import { CosmeticPreview } from '@/components/cosmetic-art';
import { cosmeticById, slotLabels, type Cosmetic } from '@/lib/cosmetics/catalog';
import { categories } from '@/lib/game/schema';
import {
  missionKinds, missionModeLabels, missionModes, seasonAdminInput, type AdminMissionOverview, type DailyValidation,
  type MissionDefinition, type ProgressionPreview, type Season, type SeasonAdminCommand, type SeasonAdminOverview,
} from '@/lib/season/contracts';
import styles from './season-admin.module.css';

const adminPath = '/api/admin/season';
const catalogPath = '/api/cosmetics?view=admin';
const time = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });
const rules: Record<typeof missionKinds[number], string> = {
  matches: 'Verified matches', score: 'Total score', correct: 'Correct answers', rare: 'Rare answers',
  streak: 'Correct answer streak', category: 'Correct answers by category', daily: 'Official Daily Challenge completions',
  abilities: 'Enhanced ability activations', modes: 'Different eligible modes',
};

async function loadAdmin(signal?: AbortSignal) {
  const [season, catalog] = await Promise.allSettled([
    accountRequest<SeasonAdminOverview>(adminPath, undefined, signal),
    accountRequest<{ catalog: Cosmetic[] }>(catalogPath, undefined, signal),
  ]);
  if (season.status === 'rejected') throw season.reason;
  return { data: season.value, catalog: catalog.status === 'fulfilled' ? catalog.value.catalog : [] };
}

type Submit = (command: SeasonAdminCommand, message: string, update?: boolean) => Promise<unknown>;
type FormAction = { submit: Submit; busy: boolean };

function readFields(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}

function utcValue(value: string | null) { return value ? new Date(value).toISOString().slice(0, 16) : ''; }
function utcInput(value: FormDataEntryValue | null) {
  const ms = value ? Date.parse(`${value}Z`) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

function SeasonSettings({ season, submit, busy }: FormAction & { season?: Season }) {
  return <form className={styles.form} onSubmit={event => {
    const form = readFields(event);
    const data = { name: String(form.get('name')), maxLevel: Number(form.get('maxLevel')), resetPercent: Number(form.get('resetPercent')) };
    const durationDays = Number(form.get('durationDays'));
    if (season) void submit({ action: 'configure', data: { ...data, seasonId: season.id, ...(season.startsAt ? {} : { durationDays }) } }, 'Season settings saved.');
    else void submit({ action: 'create', data: { ...data, durationDays } }, 'Unscheduled season created.');
  }}>
    <label>Season name<input name="name" required minLength={3} maxLength={80} defaultValue={season?.name ?? ''} /></label>
    <div className={styles.fields}>
      <label>Default duration in days<input name="durationDays" type="number" min={1} max={365} defaultValue={season?.durationDays ?? 60} required disabled={!!season?.startsAt} /></label>
      <label>Maximum level<input name="maxLevel" type="number" min={1} max={100} defaultValue={season?.maxLevel ?? 50} required /></label>
      <label>Ranked reset toward 1,000 (%)<input name="resetPercent" type="number" min={0} max={100} defaultValue={season?.resetPercent ?? 0} required /></label>
    </div>
    <button className="secondary" disabled={busy}>{season ? 'Save settings' : 'Create season'}</button>
  </form>;
}

function Schedule({ season, submit, busy }: FormAction & { season: Season }) {
  return <form className={styles.form} onSubmit={event => {
    const form = readFields(event);
    const startsAt = utcInput(form.get('startsAt'));
    if (!startsAt) return;
    const endsAt = utcInput(form.get('endsAt'));
    void submit({ action: 'schedule', data: { seasonId: season.id, startsAt, ...(endsAt ? { endsAt } : {}) } }, 'Season schedule saved.');
  }}>
    <p>Enter a future start time. A blank end uses the season’s {season.durationDays}-day duration.</p>
    <div className={styles.fields}>
      <label>Starts at (UTC)<input name="startsAt" type="datetime-local" defaultValue={utcValue(season.startsAt)} required /></label>
      <label>Ends at (UTC)<input name="endsAt" type="datetime-local" defaultValue={utcValue(season.endsAt)} /></label>
    </div>
    <button className="secondary" disabled={busy}>Save schedule</button>
  </form>;
}

function RewardSettings({ season, catalog, submit, busy }: FormAction & { season: Season; catalog: Cosmetic[] }) {
  const [level, setLevel] = useState(1);
  const assigned = season.rewards.find(row => row.level === level)?.cosmetic;
  return <form className={styles.form} onSubmit={event => {
    const form = readFields(event);
    const cosmetic = String(form.get('cosmetic')) || null;
    void submit({ action: 'reward', data: { seasonId: season.id, level, cosmetic } }, 'Reward track saved.');
  }}>
    <p>{season.rewards.length} reward slots assigned across {season.maxLevel} levels.</p>
    <div className={styles.fields}>
      <label>Reward level<select name="level" value={level} onChange={event => setLevel(Number(event.target.value))}>
        {Array.from({ length: season.maxLevel }, (_, index) => <option key={index + 1} value={index + 1}>Level {index + 1}</option>)}
      </select></label>
      <label>Cosmetic reward<select key={`${level}:${assigned}:${catalog.length}`} name="cosmetic" defaultValue={assigned ?? ''}>
        <option value="">No reward</option>
        {catalog.map(item => <option key={item.id} value={item.id}>{item.name}{item.enabled ? '' : ' (disabled)'}</option>)}
      </select></label>
    </div>
    <button className="secondary" disabled={busy || !catalog.length}>Save reward</button>
  </form>;
}

function Preview({ season, submit, busy }: FormAction & { season: Season }) {
  const [result, setResult] = useState<ProgressionPreview | null>(null);
  const unlocked = result ? season.rewards.filter(reward => reward.level <= result.level) : [];
  return <form className={styles.form} onSubmit={async event => {
    const xp = Number(readFields(event).get('xp'));
    const response = await submit({ action: 'preview', data: { seasonId: season.id, xp } }, 'Progression preview updated.', false) as { preview: ProgressionPreview } | undefined;
    if (response) setResult(response.preview);
  }}>
    <label>Simulated seasonal XP<input name="xp" type="number" min={0} max={1_000_000} step={1} defaultValue={0} required /></label>
    <button className="secondary" disabled={busy}>Preview level</button>
    {result && <div className={styles.result}>
      <strong>{result.xp} XP reaches level {result.level}.</strong> {result.nextLevelXp === null ? 'Maximum level reached.' : `Next level at ${result.nextLevelXp} XP.`}
      <details><summary>{unlocked.length} of {season.rewards.length} reward slots reached</summary>
        <ul>{unlocked.map(reward => <li key={reward.level}>Level {reward.level} · {cosmeticById(reward.cosmetic)?.name ?? reward.cosmetic}</li>)}</ul>
      </details>
    </div>}
  </form>;
}

function MissionSettings({ missions, submit, busy }: FormAction & { missions: AdminMissionOverview }) {
  const [key, setKey] = useState('');
  const definition = missions.definitions.find(mission => mission.key === key);
  const [kind, setKind] = useState<MissionDefinition['kind']>('matches');
  return <>
    <div className={styles.rotations} aria-label="Current mission rotations">
      {(['daily', 'weekly'] as const).map(duration => <div key={duration}>
        <h3>{duration === 'daily' ? 'Daily rotation' : 'Weekly rotation'}</h3>
        {!!missions[duration].length && <><p>Ends {time.format(new Date(missions[duration][0].endsAt))} UTC</p>
          <ul>{missions[duration].map(mission => <li key={mission.key}>{mission.title} · {mission.xp} XP</li>)}</ul></>}
      </div>)}
    </div>
    <label className={styles.control}>Mission definition<select value={key} onChange={event => {
      setKey(event.target.value);
      setKind(missions.definitions.find(mission => mission.key === event.target.value)?.kind ?? 'matches');
    }}><option value="">Create a mission</option>
      {missions.definitions.map(mission => <option key={mission.key} value={mission.key}>{mission.title} ({mission.duration}){mission.enabled ? '' : ' · Disabled'}</option>)}
    </select></label>
    {definition?.effectiveOn && <p>Latest version effective {definition.effectiveOn} (UTC).</p>}
    <form key={`${key}:${definition?.effectiveOn}:${definition?.enabled}`} className={styles.form} onSubmit={event => {
      const form = readFields(event);
      const category = form.get('category') as MissionDefinition['category'];
      const data: MissionDefinition = {
        key: definition?.key ?? String(form.get('key')), duration: definition?.duration ?? form.get('duration') as MissionDefinition['duration'],
        title: String(form.get('title')), description: String(form.get('description')), kind,
        target: Number(form.get('target')), xp: Number(form.get('xp')), modes: form.getAll('modes') as MissionDefinition['modes'],
        enabled: form.has('enabled'), ...(kind === 'category' && category ? { category } : {}),
      };
      void submit({ action: 'mission', data }, 'Mission saved for the next rotation.');
    }}>
      <div className={styles.fields}>
        <label>Mission key<input name="key" pattern={'[a-z][a-z0-9\\-]{1,59}'} title="2–60 lowercase letters, digits, or hyphens, starting with a letter" defaultValue={definition?.key ?? ''} required readOnly={!!definition} /></label>
        <label>Rotation<select name="duration" defaultValue={definition?.duration ?? 'daily'} disabled={!!definition}><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>
        <label>Progress tracked<select name="kind" value={kind} onChange={event => setKind(event.target.value as MissionDefinition['kind'])}>
          {missionKinds.map(value => <option key={value} value={value}>{rules[value]}</option>)}
        </select></label>
      </div>
      <label>Title<input name="title" maxLength={72} required defaultValue={definition?.title ?? ''} /></label>
      <label>Description<textarea name="description" rows={3} maxLength={240} required defaultValue={definition?.description ?? ''} /></label>
      <div className={styles.fields}>
        <label>Target<input name="target" type="number" min={1} max={10_000} defaultValue={definition?.target ?? 1} required /></label>
        <label>Seasonal XP<input name="xp" type="number" min={1} max={500} defaultValue={definition?.xp ?? 25} required /></label>
        {kind === 'category' && <label>Category<select name="category" defaultValue={definition?.category ?? ''} required>
          <option value="">Select a category</option>{categories.map(category => <option key={category}>{category}</option>)}
        </select></label>}
      </div>
      <fieldset className={styles.modes}><legend>Eligible modes</legend>{missionModes.map(mode => <label key={mode}>
        <input name="modes" type="checkbox" value={mode} defaultChecked={definition?.modes.includes(mode) ?? mode === 'classic'} />{missionModeLabels[mode]}
      </label>)}</fieldset>
      <label className={styles.checkbox}><input name="enabled" type="checkbox" defaultChecked={definition?.enabled ?? true} /> Enabled in the next rotation</label>
      <button className="secondary" disabled={busy}>Save mission</button>
    </form>
  </>;
}

function CosmeticSettings({ catalog, toggle, busy }: { catalog: Cosmetic[]; toggle: (item: Cosmetic) => void; busy: boolean }) {
  const [id, setId] = useState('');
  const item = catalog.find(cosmetic => cosmetic.id === id) ?? catalog[0];
  if (!item) return <p>Cosmetic catalog unavailable.</p>;
  return <div className={styles.form}>
    <label>Catalog item<select value={item.id} onChange={event => setId(event.target.value)}>{catalog.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
    <div className={styles.cosmetic}><CosmeticPreview item={item} /><div>
      <h3>{item.name}</h3><p>{slotLabels[item.slot]} · {item.rarity} · {item.enabled ? 'Enabled' : 'Disabled'}</p><p>{item.unlock}</p>
      <button type="button" className="secondary" onClick={() => toggle(item)} disabled={busy}>{item.enabled ? 'Disable cosmetic' : 'Enable cosmetic'}</button>
    </div></div>
  </div>;
}

function DailyPreview({ submit, busy }: FormAction) {
  const [result, setResult] = useState<DailyValidation | null>(null);
  const source = result?.source === 'wiki' ? 'Wiki bank' : result?.source === 'seed' ? 'Seed bank' : 'Unavailable';
  return <>
    <p>Validate today’s UTC challenge and question count.</p>
    <button className={`secondary ${styles.dailyButton}`} type="button" disabled={busy} onClick={async () => {
      const response = await submit({ action: 'validateDaily' }, 'Daily generation checked.', false) as DailyValidation | undefined;
      if (response) setResult(response);
    }}>Validate today’s challenge</button>
    {result && <p className={styles.result}><strong>{result.status === 'valid' ? 'Daily generation valid' : 'Daily generation unavailable'}</strong> · {result.rounds} rounds · {source} · {result.stored ? 'Already published' : 'Pending publication'}</p>}
  </>;
}

function AuditLog({ data }: { data: SeasonAdminOverview }) {
  const entries = [
    ...data.audit.map(entry => ({ key: `season:${entry.id}`, action: entry.action, actor: entry.userId, at: entry.createdAt, info: entry.details })),
    ...data.missions.audit.map((entry, index) => ({ key: `mission:${index}`, action: `mission.${entry.action} · ${entry.key}`, actor: entry.actorId, at: entry.createdAt, info: { before: entry.before, after: entry.after } })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (!entries.length) return <p>No configuration changes recorded.</p>;
  return <ul className={styles.audit}>{entries.map(entry => <li key={entry.key}>
    <details><summary><strong>{entry.action}</strong> <time dateTime={entry.at}>{time.format(new Date(entry.at))} UTC</time></summary>
      <p>Actor {entry.actor ?? 'System'}</p>{entry.info && <pre>{JSON.stringify(entry.info, null, 2)}</pre>}</details>
  </li>)}</ul>;
}

function RewardTransactions({ data }: { data: SeasonAdminOverview }) {
  if (!data.transactions.length) return <p>No reward transactions recorded.</p>;
  const seasonNames = new Map(data.seasons.map(season => [season.id, season.name]));
  const kindLabels = { xp: 'Seasonal XP', reward: 'Track reward', cosmetic: 'Cosmetic' };
  return <ul className={styles.transactions}>
    {data.transactions.map((row, index) => <li key={`${row.kind}:${row.userId}:${row.at}:${index}`}>
      <strong>{kindLabels[row.kind]}{row.xp !== null && ` · ${row.xp} XP`}</strong>
      <span>{row.detail}</span>
      <time dateTime={row.at}>{time.format(new Date(row.at))} UTC</time>
      <small>Player {row.userId}{row.seasonId && ` · ${seasonNames.get(row.seasonId) ?? row.seasonId}`}</small>
    </li>)}
  </ul>;
}

export function SeasonAdmin() {
  const [data, setData] = useState<SeasonAdminOverview | null>(null);
  const [catalog, setCatalog] = useState<Cosmetic[]>([]);
  const [seasonId, setSeasonId] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [requestId, reload] = useState(0);

  async function refresh() {
    const next = await loadAdmin();
    setData(next.data);
    setCatalog(next.catalog);
  }

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    void loadAdmin(signal).then(next => {
      if (controller.signal.aborted) return;
      setData(next.data);
      setCatalog(next.catalog);
    }).catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Unable to load season administration.'); });
    return () => controller.abort();
  }, [requestId]);

  async function submit(command: SeasonAdminCommand, message: string, update = true) {
    const parsed = seasonAdminInput.safeParse(command);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check your inputs.');
      setNotice('');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await accountRequest<unknown>(adminPath, parsed.data);
      if (command.action === 'create') setSeasonId((response as { season: Season }).season.id);
      setNotice(message);
      if (update) await refresh();
      return response;
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to complete this request.'); }
    finally { setBusy(false); }
  }

  async function toggle(item: Cosmetic) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await accountRequest('/api/cosmetics', { action: 'setEnabled', cosmeticId: item.id, enabled: !item.enabled });
      setNotice(`${item.name} ${item.enabled ? 'disabled' : 'enabled'}.`);
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to update this cosmetic.'); }
    finally { setBusy(false); }
  }

  const selected = data?.seasons.find(season => season.id === seasonId) ?? data?.seasons.find(season => season.status === 'upcoming') ?? data?.seasons[0];
  const mayEdit = selected?.status === 'upcoming';
  return <AccountFrame>
    <header className={styles.header}><h1>Season administration</h1><Link className="account-inline-link" href="/season">View player season</Link></header>
    <nav className="profile-nav" aria-label="Administration">
      <Link href="/admin/questions">Questions</Link><Link href="/admin/feedback">Beta feedback</Link>
      <Link href="/admin/season" aria-current="page">Season administration</Link>
    </nav>
    <nav className={`profile-nav ${styles.nav}`} aria-label="Admin sections">
      <a href="#admin-seasons">Seasons</a><a href="#admin-missions">Missions</a><a href="#admin-cosmetics">Cosmetics</a>
      <a href="#admin-daily">Daily generation</a><a href="#admin-audit">Audit log</a><a href="#admin-transactions">Reward transactions</a>
    </nav>
    <div className={styles.feedback}>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {notice && <p role="status" className={styles.result}>{notice}</p>}
      {!data && !error && <p role="status">Loading season administration…</p>}
      {!data && error && <button className="secondary" onClick={() => { setError(''); reload(count => count + 1); }}>Try again</button>}
    </div>
    {data && <>
      <section className={styles.panel} id="admin-seasons" aria-labelledby="admin-seasons-title">
        <h2 id="admin-seasons-title">Seasons and reward tracks</h2>
        <details className={styles.editor}><summary>Create an unscheduled season</summary><SeasonSettings submit={submit} busy={busy} /></details>
        {selected && <>
          <label className={styles.control}>Season<select value={selected.id} onChange={event => setSeasonId(event.target.value)}>
            {data.seasons.map(season => <option key={season.id} value={season.id}>{season.name} · {season.status === 'upcoming' && !season.startsAt ? 'unscheduled' : season.status}</option>)}
          </select></label>
          {mayEdit && <>
            <details className={styles.editor}><summary>Configure season settings</summary><SeasonSettings key={selected.id} season={selected} submit={submit} busy={busy} /></details>
            <details className={styles.editor}><summary>Schedule season</summary><Schedule key={selected.id} season={selected} submit={submit} busy={busy} /></details>
            <details className={styles.editor}><summary>Edit reward track</summary><RewardSettings key={`${selected.id}:${selected.maxLevel}`} season={selected} catalog={catalog} submit={submit} busy={busy} /></details>
          </>}
          <details className={styles.editor}><summary>Preview seasonal progression</summary><Preview key={selected.id} season={selected} submit={submit} busy={busy} /></details>
        </>}
      </section>
      <section className={styles.panel} id="admin-missions" aria-labelledby="admin-missions-title"><h2 id="admin-missions-title">Missions</h2><MissionSettings missions={data.missions} submit={submit} busy={busy} /></section>
      <section className={styles.panel} id="admin-cosmetics" aria-labelledby="admin-cosmetics-title"><h2 id="admin-cosmetics-title">Cosmetics</h2><CosmeticSettings catalog={catalog} toggle={toggle} busy={busy} /></section>
      <section className={styles.panel} id="admin-daily" aria-labelledby="admin-daily-title"><h2 id="admin-daily-title">Daily generation</h2><DailyPreview submit={submit} busy={busy} /></section>
      <section className={styles.panel} id="admin-audit" aria-labelledby="admin-audit-title"><h2 id="admin-audit-title">Audit log</h2><AuditLog data={data} /></section>
      <section className={styles.panel} id="admin-transactions" aria-labelledby="admin-transactions-title"><h2 id="admin-transactions-title">Reward transactions</h2><RewardTransactions data={data} /></section>
    </>}
  </AccountFrame>;
}
