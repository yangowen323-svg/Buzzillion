import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

let db: PGlite;
const admin = randomUUID();
const winner = randomUUID();
const challenger = randomUUID();
const privatePlayer = randomUUID();
const firstStart = '2090-01-01T00:00:00.000Z';
const firstEnd = '2090-03-02T00:00:00.000Z';
const inSeason = '2090-01-09T00:30:00.000Z';

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';`);
  const migrations = (await readdir('supabase/migrations')).filter(file => file <= '20261128000700_cosmetics.sql').sort();
  for (const file of migrations) {
    await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));
  }
  for (const [id, username, visibility] of [
    [admin, 'season_admin', 'private'], [winner, 'top_forager', 'public'],
    [challenger, 'runner_up', 'public'], [privatePlayer, 'hidden_bee', 'private'],
  ]) {
    await db.query('insert into auth.users values($1)', [id]);
    await db.query('insert into public.profiles(user_id,username,visibility) values($1,$2,$3)', [id, username, visibility]);
  }
  await db.query('insert into public.season_admins values($1)', [admin]);
}, 30_000);
afterAll(async () => db?.close());

async function scalar<T>(sql: string, params: unknown[] = []) {
  return (await db.query<{ value: T }>(sql, params)).rows[0].value;
}

type Season = {
  id: string;
  name: string;
  status: string;
  rewards: { level: number; cosmetic: string; earned: boolean; earnedAt: string | null }[];
  xpLeaderboard: { rank: number; username: string; value: number }[];
  rankedLeaderboard: { rank: number; username: string; value: number }[];
};
function overview(user: string | null = null) {
  return scalar<{ current: Season | null; upcoming: Season | null; archive: Season[] }>(
    'select public.season_overview($1) as value', [user],
  );
}
function seasonAdmin(action: string, data: object = {}, user = admin) {
  return scalar<{ error?: string; season?: Season; rows?: object[]; preview?: object }>(
    'select public.season_admin($1,$2,$3::jsonb) as value', [user, action, JSON.stringify(data)],
  );
}
function award(user: string, key: string, xp: number, at = inSeason) {
  return db.query('select public.season_add_xp($1,$2,$3,$4)', [user, at, key, xp]);
}

it('seeds the 50-level track as unscheduled, without applying a rating reset', async () => {
  const seed = await overview();
  expect(seed.current).toBeNull();
  expect(seed.upcoming).toMatchObject({
    name: 'The First Bloom', startsAt: null, endsAt: null, status: 'upcoming',
    durationDays: 60, maxLevel: 50, resetPercent: 0, xp: 0, level: 0,
  });
  expect(seed.upcoming?.rewards.map(reward => reward.level)).toEqual(Array.from({ length: 50 }, (_, level) => level + 1));
  expect(seed.upcoming?.rewards.at(-1)).toEqual({ level: 50, cosmetic: 'first-bloom-crown', earned: false, earnedAt: null });
  expect(await scalar('select count(*)::int as value from public.season_rewards r join public.cos_catalog c on c.id=r.cosmetic')).toBe(50);
  await award(winner, 'before-scheduling', 30);
  expect(await scalar('select count(*)::int as value from public.season_xp_events')).toBe(0);
});

it('checks service permissions, database membership, reward IDs, overlap, preview and audit', async () => {
  const seasonId = (await overview()).upcoming!.id;
  await db.exec('set role service_role');
  try {
    await expect(seasonAdmin('schedule', { seasonId, startsAt: firstStart }, winner)).resolves.toEqual({ error: 'forbidden' });
    await expect(db.query("select public.season_audit_write($1,'season.test','{}')", [winner])).rejects.toThrow(/administrator required/i);
    await expect(seasonAdmin('reward', { seasonId, level: 2, cosmetic: 'nonexistent-avatar' })).resolves.toEqual({ error: 'invalid' });
    await expect(seasonAdmin('schedule', { seasonId, startsAt: firstStart })).resolves.toMatchObject({
      season: { id: seasonId, status: 'upcoming', startsAt: '2090-01-01T00:00:00+00:00', endsAt: '2090-03-02T00:00:00+00:00' },
    });
    const later = await seasonAdmin('create', { name: 'Crossing the Meadow', durationDays: 30, maxLevel: 3, resetPercent: 40 });
    expect(later.season).toMatchObject({ name: 'Crossing the Meadow', durationDays: 30, maxLevel: 3, resetPercent: 40 });
    const nextId = later.season!.id;
    await expect(seasonAdmin('schedule', { seasonId: nextId, startsAt: inSeason })).resolves.toEqual({ error: 'conflict' });
    await expect(seasonAdmin('reward', { seasonId: nextId, level: 1, cosmetic: 'diamond-hive-frame' })).resolves.toMatchObject({
      season: { rewards: [{ level: 1, cosmetic: 'diamond-hive-frame' }] },
    });
    await expect(seasonAdmin('reward', { seasonId: nextId, level: 1, cosmetic: null })).resolves.toMatchObject({ season: { rewards: [] } });
    await expect(seasonAdmin('schedule', { seasonId: nextId, startsAt: firstEnd })).resolves.toMatchObject({ season: { status: 'upcoming', id: nextId } });
    expect((await seasonAdmin('preview', { seasonId, xp: 999 })).preview).toEqual({ xp: 999, level: 9, nextLevelXp: 1000 });
    expect((await seasonAdmin('preview', { seasonId: nextId, xp: 310 })).preview).toEqual({ xp: 310, level: 3, nextLevelXp: null });
    expect((await seasonAdmin('audit')).rows).toHaveLength(5);
    expect((await seasonAdmin('audit')).rows?.[0]).toMatchObject({ userId: admin, action: 'season.schedule', details: { seasonId: nextId } });
  } finally {
    await db.exec('reset role');
  }
  for (const role of ['authenticated', 'anon']) {
    await db.exec(`set role ${role}`);
    try {
      await expect(overview(winner)).rejects.toThrow(/permission denied/);
      await expect(seasonAdmin('list')).rejects.toThrow(/permission denied/);
      await expect(db.query('select * from public.season_progress')).rejects.toThrow(/permission denied/);
      await expect(db.query('select * from public.season_audit')).rejects.toThrow(/permission denied/);
      await expect(award(winner, 'from-client', 30)).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec('reset role');
    }
  }
});

it('awards by server event once and preserves earned cosmetics at every crossed level', async () => {
  await db.query(`insert into public.rank_players(user_id,rating,peak,rated_matches,matches,wins,total_place)
    values($1,1500,1600,18,22,10,38),($2,800,1200,14,18,4,52),($3,1700,1710,15,15,12,20)`, [winner, challenger, privatePlayer]);
  await award(winner, 'before-start', 30, '2089-12-31T23:59:59.999Z');
  expect((await overview(winner)).current).toBeNull();
  await award(winner, 'game:first', 30, firstStart);
  await award(winner, 'game:first', 1000, firstStart);
  expect((await overview(winner)).current).toMatchObject({ status: 'active', xp: 30, level: 0 });
  expect(await scalar('select rating as value from public.rank_players where user_id=$1', [winner])).toBe(1500);

  await db.exec("update public.cos_catalog set enabled=false where id='first-bloom-crown'");
  await award(winner, 'mission:track', 5000);
  await award(winner, 'mission:track', 5000);
  const active = (await overview(winner)).current!;
  expect(active).toMatchObject({ xp: 5030, maxLevel: 50, level: 50 });
  expect(active.rewards.every(reward => reward.earned && reward.earnedAt === '2090-01-09T00:30:00+00:00')).toBe(true);
  expect(await scalar('select count(*)::int as value from public.cos_ownership where user_id=$1', [winner])).toBe(50);
  expect(await scalar("select source as value from public.cos_ownership where user_id=$1 and cosmetic_id='first-bloom-avatar'", [winner])).toBe('profile');
  expect(await scalar("select source as value from public.cos_ownership where user_id=$1 and cosmetic_id='first-bloom-crown'", [winner])).toBe(`season:${active.id}:50`);
  expect(await scalar('select count(*)::int as value from public.season_reward_grants where user_id=$1', [winner])).toBe(50);
  expect(await scalar('select count(*)::int as value from public.season_xp_events where user_id=$1', [winner])).toBe(2);
  expect((await seasonAdmin('reward', { seasonId: active.id, level: 2, cosmetic: null })).error).toBe('conflict');
});

it('archives ranked and XP performance at the cutoff and applies the next reset exactly once', async () => {
  await award(challenger, 'starter', 330);
  await award(privatePlayer, 'starter', 6000);
  const room = randomUUID();
  await db.query("insert into public.rank_matches(room_id,completed_at,reason,repeat_pairs) values($1,$2,'rated',0)", [room, inSeason]);
  await db.query(`insert into public.rank_results(room_id,user_id,completed_at,place,score,correct,abandoned,rated,before,after)
    values($1,$2,$5,2,300,5,false,true,1500,1500),($1,$3,$5,3,200,4,false,true,800,800),
      ($1,$4,$5,1,400,7,false,true,1700,1700)`, [room, winner, challenger, privatePlayer, inSeason]);
  const before = (await overview(winner)).current!;
  expect(before.xpLeaderboard).toEqual([
    { rank: 1, username: 'top_forager', value: 5030 }, { rank: 2, username: 'runner_up', value: 330 },
  ]);
  expect(before.rankedLeaderboard).toEqual([
    { rank: 1, username: 'top_forager', value: 1500 }, { rank: 2, username: 'runner_up', value: 800 },
  ]);

  // The rank ledger's pre-insert trigger crosses the date boundary before rank settlement can update ratings.
  const boundary = randomUUID();
  const rankSettlement = "insert into public.rank_matches(room_id,completed_at,reason,repeat_pairs) values($1,$2,'rated',0)";
  await expect(db.transaction(async transaction => {
    await transaction.query(rankSettlement, [boundary, firstEnd]);
    throw new Error('forced settlement rollback');
  })).rejects.toThrow('forced settlement rollback');
  expect((await overview(winner)).current).toMatchObject({ id: before.id, status: 'active' });
  expect(await scalar('select rating as value from public.rank_players where user_id=$1', [winner])).toBe(1500);
  await db.query(rankSettlement, [boundary, firstEnd]);
  expect(await scalar('select to_jsonb(p)-\'user_id\' as value from public.rank_players p where user_id=$1', [winner])).toEqual({
    rating: 1300, peak: 1600, matches: 22, rated_matches: 18, wins: 10, total_place: 38,
  });
  expect(await scalar('select rating as value from public.rank_players where user_id=$1', [challenger])).toBe(880);
  await db.query('update public.rank_players set rating=rating+11 where user_id=$1', [winner]);
  await db.query('select public.season_maintain($1),public.season_maintain($1)', [firstEnd]);
  expect(await scalar('select rating as value from public.rank_players where user_id=$1', [winner])).toBe(1311);
  await award(winner, 'late-old-event', 90, inSeason);
  await award(winner, 'game:first', 30, firstEnd);
  await award(winner, 'first-next-game', 30, firstEnd);
  const after = await overview(winner);
  expect(after.current).toMatchObject({ name: 'Crossing the Meadow', xp: 30, level: 0 });
  expect(after.archive).toHaveLength(1);
  expect(after.archive[0]).toMatchObject({
    id: before.id, status: 'completed', xp: 5030, level: 50, ranked: { rating: 1500, matches: 1, wins: 0 },
    xpLeaderboard: before.xpLeaderboard, rankedLeaderboard: before.rankedLeaderboard,
  });
  expect((await overview(privatePlayer)).archive[0]).toMatchObject({ xp: 6000, level: 50, ranked: { rating: 1700, matches: 1, wins: 1 } });
  expect((await overview()).archive[0]).toMatchObject({ xp: 0, level: 0, ranked: null });
  await db.query("update public.profiles set visibility='private' where user_id=$1", [winner]);
  expect((await overview()).archive[0].rankedLeaderboard).toEqual([{ rank: 2, username: 'runner_up', value: 800 }]);
  expect((await overview()).archive[0].xpLeaderboard).toEqual([{ rank: 2, username: 'runner_up', value: 330 }]);
  expect(await scalar('select count(*)::int as value from public.season_xp_archive where season_id=$1', [before.id])).toBe(3);
  await db.query('delete from auth.users where id=$1', [privatePlayer]);
  expect(await scalar('select count(*)::int as value from public.season_xp_archive where season_id=$1', [before.id])).toBe(2);
  expect(await scalar('select count(*)::int as value from public.season_rank_archive where season_id=$1', [before.id])).toBe(2);
});

it('advances a due rollover during queue maintenance and skips the advisory lock between rollovers', async () => {
  await db.transaction(async transaction => {
    await transaction.query("select public.queue_maintain('2090-03-31T23:59:59Z')");
    const locks = await transaction.query<{ count: number }>(
      "select count(*)::int from pg_locks where locktype='advisory' and pid=pg_backend_pid()",
    );
    expect(locks.rows[0].count).toBe(0);
  });
  const before = await overview(winner);
  expect(before.current).toMatchObject({ name: 'Crossing the Meadow', xp: 30 });
  await db.query("select public.queue_maintain('2090-04-01T00:00:00Z')");
  const after = await overview(winner);
  expect(after.current).toBeNull();
  expect(after.archive[0]).toMatchObject({ id: before.current?.id, status: 'completed', xp: 30 });
});
