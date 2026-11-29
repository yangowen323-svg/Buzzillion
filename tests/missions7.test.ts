import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

let db: PGlite;
let players = 0;
beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  for (const name of (await readdir('supabase/migrations')).sort()) {
    await db.exec(await readFile('supabase/migrations/' + name, 'utf8'));
  }
}, 30_000);
afterAll(async () => db?.close());

type Mission = {
  key: string; kind: string; title: string; xp: number; target: number; progress: number;
  startsAt: string; endsAt: string; completedAt: string | null; status: 'active' | 'completed';
};
type Achievement = {
  key: string; target: number; progress: number; earnedAt: string | null;
};
type Definition = {
  key: string; kind: string; duration: 'daily' | 'weekly'; title: string; description: string;
  target: number; xp: number; modes: string[]; category: string | null; enabled: boolean;
  effectiveOn: string | null;
};
type Overview = { daily: Mission[]; weekly: Mission[]; achievements: Achievement[] };
type Admin = {
  daily: Mission[]; weekly: Mission[]; definitions: Definition[];
  audit: { key: string; actorId: string; before: Definition; after: Definition }[];
};

async function one<T>(query: string, params: unknown[] = []) {
  return (await db.query<{ value: T }>(query, params)).rows[0].value;
}
async function player(admin = false) {
  const id = randomUUID();
  await db.query('insert into auth.users values($1)', [id]);
  await db.query('insert into public.profiles(user_id,username) values($1,$2)', [id, 'mission_' + ++players]);
  if (admin) await db.query('insert into public.season_admins(user_id) values($1)', [id]);
  return id;
}
const gameFacts = { score: 430, correct: 5, rounds: 7, rare: 2, streak: 5, categories: { Bees: 2, Fields: 3 }, abilities: 0 };
const noAnswers = { score: 0, correct: 0, rounds: 7, rare: 0, streak: 0, categories: {}, abilities: 0 };
function settle(user: string, mode: string, completed: string, key: string = randomUUID(), facts: object = gameFacts) {
  return db.query('select public.p7_record_game($1,$2,$3,$4,$5::jsonb)',
    [user, key, mode, completed, JSON.stringify(facts)]);
}
async function windowAt(user: string, duration: 'daily' | 'weekly', date: string) {
  await db.query('select public.mission_assign($1,$2::date)', [duration,date]);
  return one<Mission[]>('select public.mission_current($1,$2,$3::date) as value', [user,duration,date]);
}
function mission(missions: Mission[], key: string) {
  expect(missions.map(entry => entry.key)).toContain(key);
  return missions.find(entry => entry.key === key)!;
}
const readAdmin = (user: string, action = 'overview', data: object = {}) =>
  one<Admin>('select public.mission_admin($1,$2,$3::jsonb) as value', [user,action,JSON.stringify(data)]);
const overview = (user: string) => one<Overview>('select public.mission_overview($1) as value',[user]);

it('rotates three daily and five weekly missions on UTC boundaries and preserves completed windows', async () => {
  const user = await player();
  const at = '2026-09-20T14:15:00-10:00';
  await db.exec("set timezone = 'Pacific/Honolulu'");
  try {
    await settle(user,'daily',at,'daily:test-zero',noAnswers);
    const day = await windowAt(user,'daily','2026-09-21');
    const week = await windowAt(user,'weekly','2026-09-27');
    expect(day).toHaveLength(3);
    expect(week).toHaveLength(5);
    expect(mission(day,'daily-challenge')).toMatchObject({
      startsAt: '2026-09-21T00:00:00+00:00', endsAt: '2026-09-22T00:00:00+00:00',
      progress: 1, status:'completed', completedAt:'2026-09-21T00:15:00+00:00',
    });
    expect(mission(day,'daily-correct').progress).toBe(0);
    expect(mission(week,'weekly-challenges')).toMatchObject({
      startsAt: '2026-09-21T00:00:00+00:00', endsAt:'2026-09-28T00:00:00+00:00', progress: 1,
    });
    await Promise.all([settle(user,'classic',at,'classic:test-replay'),settle(user,'classic',at,'classic:test-replay')]);
    expect(mission(await windowAt(user,'daily','2026-09-21'),'daily-bees').progress).toBe(2);
    expect(mission(await windowAt(user,'weekly','2026-09-25'),'weekly-bees').progress).toBe(2);
    expect(mission(await windowAt(user,'weekly','2026-09-28'),'weekly-challenges').progress).toBe(0);
    expect(await windowAt(user,'daily','2026-09-22')).not.toEqual(day);
    expect(await one('select count(*)::int as value from public.season_xp_events where user_id=$1',[user])).toBe(0);
  } finally {
    await db.exec('reset timezone');
  }
});

it('uses distinct verified modes, max streak, rare totals, total score, and effective Enhanced use', async () => {
  const user = await player();
  const clock = '2026-09-28T00:00:00Z';
  const played = { ...gameFacts, streak: 2, rare: 1 };
  await settle(user,'classic',clock,'classic:first',played);
  await settle(user,'classic',clock,'classic:second',played);
  const firstDay = await windowAt(user,'daily','2026-09-28');
  expect(mission(firstDay,'daily-modes').progress).toBe(1);
  expect(mission(firstDay,'daily-rare')).toMatchObject({ progress:2,status:'completed' });
  expect(mission(firstDay,'daily-streak').progress).toBe(2);
  await settle(user,'enhanced',clock,'enhanced:too-few',{ ...noAnswers, correct:3, score:600, abilities:4 });
  expect(mission(await windowAt(user,'weekly','2026-09-28'),'weekly-enhanced').progress).toBe(0);
  await settle(user,'enhanced',clock,'enhanced:qualifying',{ ...played, score:1200, streak:5, abilities:3 });
  const nextDay = await windowAt(user,'daily','2026-09-28');
  expect(mission(nextDay,'daily-modes')).toMatchObject({ progress:2,status:'completed' });
  expect(mission(nextDay,'daily-streak')).toMatchObject({ progress:4,status:'completed' });
  const nextWeek = await windowAt(user,'weekly','2026-10-03');
  expect(mission(nextWeek,'weekly-enhanced').progress).toBe(3);
  expect(mission(nextWeek,'weekly-honey')).toMatchObject({ progress:2000,status:'completed' });
});

it('checks admin membership, validates rule edits, and audits versions without editing existing windows', async () => {
  const [user,admin] = await Promise.all([player(),player(true)]);
  await expect(readAdmin(user)).rejects.toMatchObject({ code:'42501' });
  const original = await readAdmin(admin);
  const current = original.daily[0];
  const definition = original.definitions.find(entry => entry.key === current.key)!;
  const { effectiveOn, ...fields } = definition;
  expect(effectiveOn).toBeNull();
  await expect(readAdmin(admin,'save',{ ...fields,target:'3' })).rejects.toMatchObject({ code:'22023' });
  await expect(readAdmin(admin,'save',{ ...fields,modes:['classic',null] })).rejects.toMatchObject({ code:'22023' });
  await expect(readAdmin(admin,'save',{ ...fields,unknown:true })).rejects.toMatchObject({ code:'22023' });
  const updated = await readAdmin(admin,'save',{ ...fields,title:'Updated mission title',xp:80 });
  expect(updated.daily).toEqual(original.daily);
  expect(updated.audit[0]).toMatchObject({
    actorId:admin, key:current.key, before:{ title:current.title,xp:current.xp },
    after:{ title:'Updated mission title',xp:80,effectiveOn:current.endsAt.slice(0,10) },
  });
  const tomorrow = current.endsAt.slice(0,10);
  await db.query('select public.mission_assign(\'daily\',d::date) from generate_series($1::date,$1::date+9,interval \'1 day\') d',[tomorrow]);
  const scheduled = await one<string[]>(
    `select array_agg(d.title) as value from public.mission_assignments a
      join public.mission_definitions d using (key,effective_on)
      where a.duration='daily' and a.starts_on >= $1::date and a.key=$2`,[tomorrow,current.key],
  );
  expect(scheduled.length).toBeGreaterThan(0);
  expect(new Set(scheduled)).toEqual(new Set(['Updated mission title']));
  expect(mission((await overview(user)).daily,current.key).title).toBe(current.title);
  await expect(readAdmin(admin,'save',{ ...fields,title:'Too late' })).rejects.toMatchObject({ code:'22023' });
});

it('earns mission XP once inside a season and does not carry completed missions into launch', async () => {
  const [prior,live] = await Promise.all([player(),player()]);
  const times = await one<{ before: string; start: string; after: string }>(`
    select jsonb_build_object('before',date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC' + interval '2 seconds',
      'start',date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC' + interval '3 seconds',
      'after',date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC' + interval '4 seconds') as value`);
  const day = times.start.slice(0,10);
  const seasonal = await windowAt(prior,'daily',day);
  expect(seasonal).toHaveLength(3);
  // Complete any combination of the built-in missions using verified progress in several modes.
  const abundant = { ...gameFacts, score:690, correct:7, rare:7, streak:7, categories:{ Bees:2, Fields:2, Items:3 }, abilities:2 };
  for (const mode of ['classic','enhanced','daily','ranked','casual','private']) {
    await settle(prior,mode,times.before,'prior:' + mode,abundant);
  }
  const earnedBefore = (await windowAt(prior,'daily',day)).filter(row => row.completedAt);
  expect(earnedBefore).toHaveLength(3);
  await db.query(`update public.season_periods set starts_at=$1::timestamptz,ends_at=$1::timestamptz+interval '60 days'
    where name='The First Bloom'`,[times.start]);
  await db.query('select public.season_maintain($1)',[times.after]);
  for (const mode of ['classic','enhanced','daily','ranked','casual','private']) {
    await settle(prior,mode,times.after,'prior:active:' + mode,abundant);
    await Promise.all(Array.from({ length:2 },() => settle(live,mode,times.after,'live:active:' + mode,abundant)));
  }
  const beforeKeys = earnedBefore.map(row => row.key);
  expect(await windowAt(prior,'daily',day)).toEqual(earnedBefore);
  expect(await one<number>(`select count(*)::int as value from public.season_xp_events
    where user_id=$1 and event_key like 'mission:daily:%'`,[prior])).toBe(0);
  const active = (await windowAt(live,'daily',day)).filter(row => row.completedAt);
  expect(active.map(row => row.key)).toEqual(beforeKeys);
  expect(await one<number>(`select coalesce(sum(xp),0)::int as value from public.season_xp_events
    where user_id=$1 and event_key like 'mission:daily:%'`,[live])).toBe(active.reduce((xp,row) => xp + row.xp,0));
});

it('persists nine achievement receipts from verified sources alone', async () => {
  const [user,other] = await Promise.all([player(),player()]);
  const rawDeck = JSON.stringify(Array.from({ length: 7 }, () => ({})));
  await db.query(`insert into public.daily_challenge_decks(day,deck)
    select d::date,$1::jsonb from generate_series(date '2026-07-01',date '2026-07-08',interval '1 day') d
    on conflict do nothing`,[rawDeck]);
  await db.query(`insert into public.daily_challenge_attempts(day,kind,user_id,request_id,started_at,deadline,round,results,score,correct,completed_at,practice_deck)
      select d.day, case when d.day = date '2026-07-08' then 'practice' else 'official' end,
      case when d.day = date '2026-07-08' then $3::uuid else $1::uuid end,gen_random_uuid(),
      d.day,d.day + interval '25 seconds',7,$2::jsonb,
      case when d.day in (date '2026-07-01',date '2026-07-08') then 700 else 0 end,
      case when d.day in (date '2026-07-01',date '2026-07-08') then 7 else 0 end,d.day + interval '3 minutes',
      case when d.day = date '2026-07-08' then d.deck end
    from public.daily_challenge_decks d where d.day between date '2026-07-01' and date '2026-07-08'`,[user,rawDeck,other]);
  await db.exec(`update public.season_periods
    set starts_at=clock_timestamp()-interval '1 minute',ends_at=clock_timestamp()+interval '60 days'
    where name='The First Bloom' and starts_at is null`);
  const active = await one<string>("select starts_at::text as value from public.season_periods where name='The First Bloom'");
  for (let week = 0; week < 12; week++) {
    const ts = new Date(Date.UTC(2026, 7, 3 + week * 7)).toISOString();
    const strong = { ...gameFacts, score:700, correct:7, rare:7, streak:7, categories:{ Bees:7 }, abilities:7 };
    for (const mode of ['classic','enhanced','ranked','daily','casual','private','classic','enhanced']) {
      await settle(user,mode,ts,randomUUID(),strong);
    }
  }
  await db.query("select public.season_add_xp($1,$2,'achievement:verified-season',1000)",[user,active]);
  await db.query('select public.p7_check_achievements($1)',[user]);
  const allAchievements = (await overview(user)).achievements;
  const achievements = allAchievements.filter(a => !a.key.startsWith('p9-'));
  expect(achievements).toHaveLength(9);
  expect(achievements.filter(a => !a.earnedAt || a.progress !== a.target)).toEqual([]);
  const foreign = (await overview(other)).achievements;
  expect(foreign.every(a => !a.earnedAt && a.progress === 0)).toBe(true);
  await db.query('select public.p7_check_achievements($1)',[user]);
  expect((await overview(user)).achievements).toEqual(allAchievements);
});

it('grants only the server access to mission RPCs and protects raw player data', async () => {
  const user = await player();
  await db.exec('set role authenticated');
  try {
    await expect(overview(user)).rejects.toMatchObject({ code:'42501' });
    await expect(readAdmin(user)).rejects.toMatchObject({ code:'42501' });
    await expect(db.query('select * from public.mission_progress')).rejects.toMatchObject({ code:'42501' });
    await expect(db.query('select * from public.seasonal_achievements')).rejects.toMatchObject({ code:'42501' });
  } finally {
    await db.exec('reset role');
  }
  await db.exec('set role service_role');
  try {
    expect((await overview(user)).weekly).toHaveLength(5);
    expect((await db.query('select key from public.mission_progress where user_id=$1',[user])).rows).toEqual([]);
    expect((await db.query('select key from public.seasonal_achievements where user_id=$1',[user])).rows).toEqual([]);
    await expect(db.query('delete from public.mission_progress where user_id=$1',[user])).rejects.toMatchObject({ code:'42501' });
    await expect(db.query('delete from public.seasonal_achievements where user_id=$1',[user])).rejects.toMatchObject({ code:'42501' });
  } finally {
    await db.exec('reset role');
  }
});
