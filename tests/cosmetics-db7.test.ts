import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { firstBloomCatalog, type CosmeticsView } from '../lib/cosmetics/catalog';

const player = randomUUID();
const existing = randomUUID();
const admin = randomUUID();
const signedUp = randomUUID();
const migration = '20261128000700_cosmetics.sql';
let db: PGlite;

async function value<T>(sql: string, params: unknown[] = []) {
  return (await db.query<{ value: T }>(sql, params)).rows[0].value;
}
async function addProfile(id: string, name: string) {
  await db.query('insert into public.profiles(user_id,username) values($1,$2)', [id, name]);
}
const equip = (owner: string, slot: string, item: string | null) =>
  value<string>('select public.cos_equip($1,$2,$3) as value', [owner, slot, item]);
const grant = (owner: string, item: string, source = 'fixture') =>
  value<boolean>('select public.cos_grant($1,$2,$3) as value', [owner, item, source]);
const toggle = (owner: string, item: string, enabled: boolean) =>
  value<string>('select public.cos_set_enabled($1,$2,$3) as value', [owner, item, enabled]);
const personal = (owner: string) => value<Omit<CosmeticsView, 'state' | 'catalog'> | null>(
  'select public.cos_player_state($1) as value', [owner],
);
const publicGear = (username: string) => value('select public.cos_public_equipped($1) as value', [username]);

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  const migrations = (await readdir('supabase/migrations')).filter(file => file < migration).sort();
  for (const file of migrations) await db.exec(await readFile('supabase/migrations/' + file, 'utf8'));
  await db.query('insert into auth.users(id) values($1),($2),($3),($4)', [existing, player, admin, signedUp]);
  await addProfile(existing, 'early_forager');
  await db.query("insert into public.player_achievements(user_id,key,earned_at) values($1,'first-flight',now())", [existing]);
  await db.exec(await readFile('supabase/migrations/' + migration, 'utf8'));
  await db.exec('set role service_role');
  await addProfile(player, 'cosmetic_forager');
  await db.query('insert into public.season_admins values($1)', [admin]);
}, 30_000);
afterAll(async () => db?.close());

it('ships a complete catalog and awards free cosmetics from profile and verified achievement rows', async () => {
  const catalog = await db.query('select id,slot,collection from public.cos_catalog order by id');
  expect(catalog.rows).toHaveLength(50);
  expect(catalog.rows).toEqual(firstBloomCatalog.map(({ id, slot, collection }) => ({ id, slot, collection }))
    .sort((a, b) => a.id.localeCompare(b.id)));
  expect((await personal(existing))?.ownership).toEqual(expect.arrayContaining([
    expect.objectContaining({ cosmeticId: 'first-bloom-avatar', source: 'profile' }),
    expect.objectContaining({ cosmeticId: 'first-bloom-frame', source: 'achievement:first-flight' }),
  ]));
  expect((await personal(player))?.ownership).toEqual([
    expect.objectContaining({ cosmeticId: 'first-bloom-avatar', source: 'profile' }),
  ]);
  await db.query(`insert into public.player_achievements(user_id,key,earned_at)
    values($1,'first-flight',now()),($1,'perfect-hive',now())`, [player]);
  expect((await personal(player))?.ownership).toEqual(expect.arrayContaining([
    expect.objectContaining({ cosmeticId: 'first-bloom-frame', source: 'achievement:first-flight' }),
    expect.objectContaining({ cosmeticId: 'golden-hive-banner', source: 'achievement:perfect-hive' }),
  ]));
  await expect(grant(player, 'first-bloom-frame', 'season:duplicate')).resolves.toBe(false);
  await expect(grant(player, 'missing-avatar')).resolves.toBe(false);
  expect((await personal(player))?.ownership.find(item => item.cosmeticId === 'first-bloom-frame')?.source)
    .toBe('achievement:first-flight');
});

it('equips only owned items in matching slots and discloses public-profile slots selectively', async () => {
  await expect(equip(signedUp, 'avatar', 'first-bloom-avatar')).resolves.toBe('no_profile');
  await expect(equip(player, 'frame', 'first-bloom-avatar')).resolves.toBe('unavailable');
  await expect(equip(player, 'avatar', 'diamond-hive-avatar')).resolves.toBe('not_owned');
  await expect(equip(player, 'avatar', 'first-bloom-avatar')).resolves.toBe('ok');
  await expect(grant(player, 'diamond-hive-avatar')).resolves.toBe(true);
  await expect(equip(player, 'avatar', 'diamond-hive-avatar')).resolves.toBe('ok');
  await expect(grant(player, 'royal-keeper-theme')).resolves.toBe(true);
  await expect(equip(player, 'theme', 'royal-keeper-theme')).resolves.toBe('ok');
  expect((await personal(player))?.equipped).toEqual({ avatar: 'diamond-hive-avatar', theme: 'royal-keeper-theme' });
  await db.query('insert into public.player_preferences(user_id,sound,reduced_motion) values($1,false,true)', [player]);
  await expect(value('select public.cos_player_presentation($1) as value', [player])).resolves.toEqual({
    equipped: { avatar: 'diamond-hive-avatar', theme: 'royal-keeper-theme' }, reducedMotion: true,
  });
  expect(await publicGear('cosmetic_forager')).toEqual({});
  await db.query("update public.profiles set visibility='public' where user_id=$1", [player]);
  expect(await publicGear('cosmetic_forager')).toEqual({ avatar: 'diamond-hive-avatar' });
  await expect(equip(player, 'avatar', null)).resolves.toBe('ok');
  expect((await personal(player))?.equipped).toEqual({ theme: 'royal-keeper-theme' });
});

it('audits administrator changes and keeps earned cosmetics and saved equipment during disable', async () => {
  await expect(toggle(player, 'first-bloom-avatar', false)).resolves.toBe('forbidden');
  await expect(toggle(admin, 'missing-avatar', false)).resolves.toBe('missing');
  await expect(equip(existing, 'avatar', 'first-bloom-avatar')).resolves.toBe('ok');
  await expect(toggle(admin, 'first-bloom-avatar', false)).resolves.toBe('ok');
  await expect(toggle(admin, 'first-bloom-avatar', false)).resolves.toBe('ok');
  expect((await personal(existing))).toMatchObject({
    equipped: {}, savedEquipment: { avatar: 'first-bloom-avatar' },
    ownership: expect.arrayContaining([expect.objectContaining({ cosmeticId: 'first-bloom-avatar' })]),
  });
  await expect(equip(existing, 'avatar', 'first-bloom-avatar')).resolves.toBe('unavailable');
  await addProfile(signedUp, 'signed_up_forager');
  expect((await personal(signedUp))?.ownership).toEqual([
    expect.objectContaining({ cosmeticId: 'first-bloom-avatar', source: 'profile' }),
  ]);
  await expect(toggle(admin, 'first-bloom-avatar', true)).resolves.toBe('ok');
  expect((await personal(existing))?.equipped).toEqual({ avatar: 'first-bloom-avatar' });
  const audit = await db.query('select user_id,action,details from public.season_audit order by id');
  expect(audit.rows).toEqual([false, true].map(enabled => ({
    user_id: admin, action: 'cosmetics.set_enabled',
    details: { cosmeticId: 'first-bloom-avatar', enabled, previousEnabled: !enabled },
  })));
});

it('denies cosmetics tables and owner/admin RPCs to signed-out and authenticated clients', async () => {
  await db.exec('reset role');
  for (const role of ['anon', 'authenticated']) {
    await db.exec('set role ' + role);
    try {
      await expect(db.query('select * from public.cos_ownership')).rejects.toThrow(/permission denied/);
      await expect(db.query('select * from public.cos_catalog')).rejects.toThrow(/permission denied/);
      await expect(db.query('delete from public.cos_equipped')).rejects.toThrow(/permission denied/);
      await expect(personal(player)).rejects.toThrow(/permission denied/);
      await expect(value('select public.cos_player_presentation($1) as value', [player])).rejects.toThrow(/permission denied/);
      await expect(publicGear('cosmetic_forager')).rejects.toThrow(/permission denied/);
      await expect(grant(player, 'neon-pollen-title')).rejects.toThrow(/permission denied/);
      await expect(equip(player, 'theme', null)).rejects.toThrow(/permission denied/);
      await expect(toggle(admin, 'first-bloom-avatar', false)).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec('reset role');
    }
  }
  await db.query('delete from auth.users where id=$1', [existing]);
  expect(await value('select count(*)::int as value from public.cos_ownership where user_id=$1', [existing])).toBe(0);
  expect(await value('select count(*)::int as value from public.cos_equipped where user_id=$1', [existing])).toBe(0);
});
