import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { achievementCatalog } from '../lib/account/progression';

const alice = 'bcef9e73-70ee-4617-96ca-f975f3c24431';
const bob = 'ccef9e73-70ee-4617-96ca-f975f3c24431';
const match = (id: number) => `becf9e73-70ee-4617-96ca-${String(id).padStart(12, '0')}`;
let db: PGlite;
const points = JSON.stringify({ Bees: { correct: 7, total: 7 } });

async function as(role: string, run: () => Promise<void>) {
  await db.exec(`set role ${role}`);
  try { await run(); } finally { await db.exec('reset role'); }
}
async function record(id: number, day: string, user = alice) {
  return db.query('select public.record_classic($1,$2,600,7,0,$3,$4,$5,20000,125) as inserted',
    [user, match(id), 'Expert', points, new Date(day).toISOString()]);
}

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/20261128000100_accounts.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261128000200_achievement_progress.sql', import.meta.url), 'utf8'));
  await db.query('insert into auth.users values ($1),($2)', [alice, bob]);
  await db.query("insert into public.profiles(user_id,username,visibility) values ($1,'alpha','private'), ($2,'bravo','public')", [alice, bob]);
}, 30_000);
afterAll(async () => { await db?.close(); });

describe('PostgreSQL migration on PGlite', () => {
  it('restricts public fields, owner data and the score RPC', async () => {
    await as('anon', async () => {
      expect((await db.query('select username from public.profiles')).rows).toEqual([{ username: 'bravo' }]);
      await expect(db.query('select user_id from public.profiles')).rejects.toThrow(/permission denied/);
      await expect(db.query('select * from public.player_matches')).rejects.toThrow(/permission denied/);
    });
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [alice]);
    await as('authenticated', async () => {
      expect((await db.query('select username from public.profiles')).rows).toEqual([{ username: 'alpha' }]);
      await expect(db.query("update public.profiles set username='tampered'")).rejects.toThrow(/permission denied/);
      await expect(record(1, '2026-11-22')).rejects.toThrow(/permission denied/);
    });
  });

  it('records replayed and competing arrivals once, awards streak milestones and derives exact totals', async () => {
    await as('service_role', async () => {
      const results = await Promise.all([record(1, '2026-11-22'), record(1, '2026-11-22'), record(2, '2026-11-21')]);
      expect(results.map(r => r.rows[0])).toEqual([{ inserted: true }, { inserted: false }, { inserted: true }]);
      for (let day = 23; day <= 27; day++) await record(day, `2026-11-${day}`);
      await expect(record(1, '2026-11-22', bob)).rejects.toThrow(/owner mismatch/);
      await expect(db.query('select public.record_classic($1,$2,700,0,7,$3,$4,$5,10,500)',
        [alice, match(9), 'Expert', '{"Bees":{"total":7,"correct":0}}', '2026-11-27T00:00:00Z'])).rejects.toThrow(/Invalid Classic summary/);
    });
    const totals = (await db.query('select matches, best, lifetime_score::int, correct::int, xp::int, streak, longest_streak from public.player_totals')).rows[0];
    expect(totals).toEqual({ matches: 7, best: 600, lifetime_score: 4200, correct: 49, xp: 875, streak: 7, longest_streak: 7 });
    const awards = (await db.query<{ key: string }>('select key from public.player_achievements')).rows.map(row => row.key);
    expect(awards).toEqual(expect.arrayContaining(['first-flight', 'perfect-hive', 'dedicated-beekeeper', 'specialist']));
    expect(awards).not.toContain('honey-hoarder');
    expect(awards.every(key => achievementCatalog.some(item => item[0] === key))).toBe(true);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [bob]);
    await as('authenticated', async () => {
      expect((await db.query('select * from public.player_matches')).rows).toEqual([]);
      expect((await db.query('select * from public.player_totals')).rows).toEqual([]);
    });
  });

  it('returns the same match-scoped unlocks on retries and keeps rewards owner-only', async () => {
    const replay = (id: number, owner = alice) => db.query(
      'select public.record_classic_rewards($1,$2,600,7,0,$3,$4,$5,20000,125) as unlocks',
      [owner, match(id), 'Expert', points, '2026-11-29T00:00:00Z'],
    );
    await as('authenticated', async () => {
      await expect(replay(31)).rejects.toThrow(/permission denied/);
    });
    await db.query('update public.player_totals set xp=20900 where user_id=$1', [alice]);
    await as('service_role', async () => {
      const results = await Promise.all([replay(31), replay(31), replay(32)]);
      expect(results.map(r => r.rows[0])).toEqual([
        { unlocks: ['supreme-beekeeper'] }, { unlocks: ['supreme-beekeeper'] }, { unlocks: ['honey-hoarder'] },
      ]);
      await expect(replay(31, bob)).rejects.toThrow(/owner mismatch/);
    });
    expect((await db.query('select xp::int from public.player_totals where user_id=$1', [alice])).rows).toEqual([{ xp: 21150 }]);
  });

  it('isolates imported history and cascades account deletion', async () => {
    const history = JSON.stringify([{ id:match(1), played_at:'2026-11-28T02:00:00Z', score:700, correct:7 }]);
    await as('service_role', async () => {
      await db.query('select public.import_guest_history($1,$2)', [bob, history]);
      await db.query('select public.import_guest_history($1,$2)', [bob, history]);
    });
    expect((await db.query('select score from public.guest_history')).rows).toEqual([{ score:700 }]);
    expect((await db.query('select matches from public.player_totals where user_id=$1', [bob])).rows).toEqual([]);
    await as('service_role', async () => {
      await db.query('select public.record_classic($1,$2,0,0,7,$3,$4,$5,1000,0)',
        [bob, match(8), 'Expert', '{"Bees":{"total":7,"correct":0}}', '2026-11-28T00:00:00Z']);
    });
    expect((await db.query('select matches,eligible_matches,xp::int,streak from public.player_totals where user_id=$1', [bob])).rows)
      .toEqual([{ matches:1, eligible_matches:0, xp:0, streak:0 }]);
    expect((await db.query('select key from public.player_achievements where user_id=$1', [bob])).rows).toEqual([{key:'first-flight'}]);
    await db.query('delete from auth.users where id in ($1,$2)', [alice,bob]);
    for (const table of ['profiles','guest_history','player_matches','player_totals','player_categories','player_days','player_achievements','player_preferences']) {
      expect((await db.query(`select count(*)::int from public.${table}`)).rows).toEqual([{ count:0 }]);
    }
  });
});
