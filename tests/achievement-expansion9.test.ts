import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { achievementRewards } from '../lib/achievements/expansion';
import { achievementCatalog } from '../lib/account/progression';
import type { ExtendedAchievements } from '../lib/account/contracts';
import { cosmeticCatalog, cosmeticSource, firstBloomCatalog } from '../lib/cosmetics/catalog';
import { enhancedAchievements } from '../lib/enhanced/contracts';

const migration = '20261128001600_achievements_and_cosmetics.sql';
const legacy = randomUUID();
const player = randomUUID();
const stranger = randomUUID();
const facts = { score: 544, correct: 6, rounds: 7, rare: 3, streak: 5,
  categories: { Bees: 3 } as Record<string, number>, abilities: 3 };
const recordedAt = '2026-11-24T12:00:00Z';
let db: PGlite;

async function value<T>(sql: string, params: unknown[] = []) {
  return (await db.query<{ value: T }>(sql, params)).rows[0].value;
}
const career = (user: string) => value<ExtendedAchievements>('select public.account_extended_achievements($1) as value', [user]);
const owned = (user: string) => db.query<{ cosmetic_id: string; source: string }>(
  "select cosmetic_id,source from public.cos_ownership where user_id=$1 and source like 'achievement:p9-%' order by cosmetic_id", [user]);
const receipt = (user: string, key: string, mode: string, at: string, data = facts) =>
  db.query('select public.p7_record_game($1,$2,$3,$4,$5::jsonb)', [user, key, mode, at, JSON.stringify(data)]);

async function classic(user: string, id: string) {
  const categories = { Bees: { total: 2, correct: 2 }, Fields: { total: 1, correct: 1 }, NPCs: { total: 1, correct: 1 },
    Items: { total: 2, correct: 1 }, Stickers: { total: 1, correct: 1 } };
  await db.query(`select public.p7_record_classic($1,$2,530,6,1,'Mixed',$3::jsonb,$4,54000,85,3,5)`,
    [user, id, JSON.stringify(categories), recordedAt]);
}

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,is_anonymous boolean not null default false);
    create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  for (const file of (await readdir('supabase/migrations')).filter(file => file < migration).sort()) {
    await db.exec(await readFile('supabase/migrations/' + file, 'utf8'));
  }
  await db.query('insert into auth.users(id) values($1),($2),($3)', [legacy, player, stranger]);
  await db.query(`insert into public.profiles(user_id,username) values
    ($1,'legacy_forager'),($2,'career_forager'),($3,'other_forager')`, [legacy, player, stranger]);
  await classic(legacy, randomUUID());
  await db.query("select public.cos_grant($1,'royal-keeper-frame','legacy-fixture')", [legacy]);
  await db.query("select public.cos_equip($1,'frame','royal-keeper-frame')", [legacy]);
  await db.query("insert into public.enh_achievements values($1,'first-enhanced',$2)", [legacy, recordedAt]);
  await db.query('select public.mission_overview($1)', [legacy]);
  await db.exec(await readFile('supabase/migrations/' + migration, 'utf8'));
});
afterAll(async () => db?.close());

it('preserves the season track and inventory and matches all 50 achievements and 75 cosmetics to their sources', async () => {
  const actual = await db.query('select id,slot,collection from public.cos_catalog order by id');
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
  expect(actual.rows).toEqual(cosmeticCatalog.map(({ id, slot, collection }) => ({ id, slot, collection })).sort(byId));
  expect(actual.rows).toHaveLength(75);
  expect((await db.query('select cosmetic from public.season_rewards order by level')).rows)
    .toEqual(firstBloomCatalog.map(({ id }) => ({ cosmetic: id })));
  expect(await value("select starts_at as value from public.season_periods where name='The First Bloom'")).toBeNull();

  const keys = await db.query<{ key: string; title: string; cosmetics: string[] }>(
    'select key,title,cosmetics from public.p9_achievement_catalog() order by ordinal');
  expect(keys.rows).toEqual(achievementRewards.map(([key, title, cosmetics]) => ({ key, title, cosmetics })));
  expect(new Set(keys.rows.flatMap(({ cosmetics }) => cosmetics)).size).toBe(25);
  for (const award of keys.rows) {
    expect(cosmeticSource('achievement:' + award.key)).toBe(award.title + ' achievement');
    for (const item of award.cosmetics) expect(cosmeticCatalog.find(({ id }) => id === item)?.unlock).toContain(award.title);
  }

  const state = await career(legacy);
  expect(achievementCatalog.length + enhancedAchievements.length + state.career.length).toBe(50);
  expect(state.enhanced['first-enhanced']).toBeTruthy();
  expect(state.career.find(award => award.key === 'p9-field-notes')?.earnedAt).toBeTruthy();
  expect((await owned(legacy)).rows).toHaveLength(4);
  expect(await value('select public.cos_equipped_state($1) as value', [legacy])).toEqual({ frame: 'royal-keeper-frame' });
  expect(await value("select source as value from public.cos_ownership where user_id=$1 and cosmetic_id='royal-keeper-frame'", [legacy]))
    .toBe('legacy-fixture');
  const season = await value<{ achievements: object[] }>('select public.mission_overview($1) as value', [legacy]);
  expect(season.achievements).toEqual(state.career);
});

it('grants cosmetic rewards once through verified game receipts and keeps ownership and player data private', async () => {
  const id = randomUUID();
  await db.exec('set role service_role');
  try {
    await classic(player, id);
    await classic(player, id);
    await receipt(player, 'room:enhanced-test', 'enhanced', '2026-10-19T12:00Z');
    await receipt(player, 'room:enhanced-test', 'enhanced', '2026-10-19T12:00Z');
    await receipt(player, 'room:private-test', 'private', '2026-10-26T12:00Z');
    await receipt(player, 'room:casual-test', 'casual', '2026-11-02T12:00Z');
    const state = await career(player);
    for (const key of ['p9-rare-flight','p9-field-notes','p9-tactical-flight','p9-circuit-pilot','p9-four-ways',
      'p9-four-weeks','p9-across-the-board']) {
      expect(state.career.find(award => award.key === key)?.earnedAt).toBeTruthy();
    }
    expect((await career(stranger)).career.every(award => award.progress === 0 && !award.earnedAt)).toBe(true);
    const unlocks = (await owned(player)).rows;
    await db.query('select public.p7_check_achievements($1)', [player]);
    expect((await owned(player)).rows).toEqual(unlocks);
    expect(await value("select public.cos_equip($1,'avatar','trail-map-avatar') as value", [player])).toBe('ok');
  } finally {
    await db.exec('reset role');
  }
  await db.exec('set role authenticated');
  try {
    await expect(career(player)).rejects.toThrow(/permission denied/);
    await expect(db.query('select * from public.p9_achievement_progress($1)', [player])).rejects.toThrow(/permission denied/);
  } finally {
    await db.exec('reset role');
  }
});

it('uses completed official Daily and clean rated records without counting practice or flagged games', async () => {
  const deck = JSON.stringify(Array.from({ length: 7 }, () => ({})));
  const addDaily = async (day: string, kind: 'official' | 'practice') => {
    await db.query('insert into public.daily_challenge_decks values($1,$2::jsonb) on conflict do nothing', [day, deck]);
    await db.query(`insert into public.daily_challenge_attempts(day,kind,user_id,request_id,started_at,deadline,round,results,score,correct,rare,completed_at,practice_deck)
      values($1,$2,$3,gen_random_uuid(),$1::date,$1::date+interval '3 minutes',7,$4::jsonb,500,6,2,
      $1::date+interval '2 minutes',case when $2='practice' then $4::jsonb else null end)`, [day, kind, stranger, deck]);
  };
  const rank = async (flags: string[]) => {
    const room = randomUUID();
    await db.query("insert into public.rank_matches values($1,$2,'rated',0,$3::text[])", [room, recordedAt, flags]);
    await db.query('insert into public.rank_results values($1,$2,$3,1,200,3,false,true,1000,1024)', [room, stranger, recordedAt]);
  };
  await addDaily('2026-11-17', 'official');
  await addDaily('2026-11-18', 'practice');
  await addDaily('2026-11-19', 'official');
  await rank(['recent_opponents']);
  await db.query('select public.p7_check_achievements($1)', [stranger]);
  let state = await career(stranger);
  const pending = new Map(state.career.map(award => [award.key, award]));
  expect(pending.get('p9-daily-deep-cut')?.earnedAt).toBeTruthy();
  expect(pending.get('p9-daily-rhythm')).toMatchObject({ earnedAt: null, progress: 1 });
  expect(pending.get('p9-rated-debut')).toMatchObject({ earnedAt: null, progress: 0 });
  await addDaily('2026-11-18', 'official');
  await rank([]);
  state = await career(stranger);
  for (const key of ['p9-daily-rhythm', 'p9-rated-debut', 'p9-ranked-breakthrough']) {
    expect(state.career.find(award => award.key === key)?.earnedAt).toBeTruthy();
  }
});

it('recognizes sustained category breadth, varied objectives and flawless play in two modes', async () => {
  const examples = ['Bees', 'Fields', 'NPCs', 'Items', 'Equipment', 'Mobs and bosses', 'Amulets', 'Stickers'];
  for (let index = 0; index < examples.length; index++) {
    const mode = index % 2 ? 'enhanced' : 'classic';
    const day = `2026-08-0${index + 1}T12:00:00Z`;
    await receipt(player, `variety:${index}`, mode, day, {
      ...facts, score: 650, correct: 7, streak: 7, categories: { [examples[index]]: 7 },
    });
  }
  const state = await career(player);
  for (const key of ['p9-knowledge-surveyor', 'p9-mission-mosaic', 'p9-clean-sweep']) {
    expect(state.career.find(award => award.key === key)?.earnedAt).toBeTruthy();
  }
});
