import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { EnhancedOverview } from '../lib/enhanced/contracts';
import type { RoomView } from '../lib/multiplayer/contracts';

let db: PGlite;
beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  for (const name of (await readdir('supabase/migrations')).sort()) {
    await db.exec(await readFile('supabase/migrations/' + name, 'utf8'));
  }
});
afterAll(async () => db?.close());
async function one<T>(query: string, args: unknown[] = []) {
  return (await db.query<{ value: T }>(query,args)).rows[0].value;
}
it('contains bonuses and distinguishes a shield from a correct answer', async () => {
  const rules = await one('select public.enh_balance() as value');
  const score = (base: number, streak: number, ability: string) => one(
    'select public.enh_score($1,$2,$3,$4::jsonb) as value',
    [base,streak,ability,JSON.stringify(rules)],
  );
  expect(await score(80,2,'focus')).toEqual({ rarity:80, ability:20, streak:6, total:106 });
  expect(await score(80,9,'mark')).toEqual({ rarity:80, ability:20, streak:9, total:109 });
  expect(await score(0,9,'shield')).toEqual({ rarity:0, ability:20, streak:0, total:20 });
  expect(await score(0,9,'focus')).toEqual({ rarity:0, ability:0, streak:0, total:0 });
});

const deck = Array.from({ length: 10 }, (_, i) => ({
  prompt: { id: 'test-' + i, prompt: 'Name a fixture answer.', category: 'Bees', difficulty: 'Beginner' },
  lookup: { honey: 0, alias: 0, pollen: 1 },
  answers: [{ label: 'Honey', weight: 10 }, { label: 'Pollen', weight: 70 }],
}));

type Packet = { view: RoomView; error?: string; notice?: string };
let playerNumber = 0;
async function player(mature = true) {
  const id = randomUUID();
  await db.query('insert into auth.users values($1)', [id]);
  await db.query('insert into public.profiles(user_id,username) values($1,$2)', [id, 'enhanced_' + ++playerNumber]);
  if (mature) await db.query('insert into public.player_totals(user_id,eligible_matches) values($1,5)', [id]);
  return id;
}

const act = (actor: string, room: string | null, action: string, data: object = {}) => one<Packet>(
  'select public.mp_action($1,false,$2,$3,$4::jsonb) as value', [actor, action, room, JSON.stringify(data)],
);
const activate = (actor: string, room: string, round: number, ability: string, requestId = randomUUID()) =>
  act(actor, room, 'ability', { round, ability, requestId });
async function expire(room: string) {
  await db.query("update public.mp_rooms set deadline=clock_timestamp()-interval '1 second' where id=$1", [room]);
}

it('locks Solo loadouts and applies Focus, Honey Mark, cooldowns, energy caps and once-only Conversion', async () => {
  const actor = await player();
  const code = 'SULU24';
  const request = randomUUID();
  const loadout = ['focus','mark','conversion'];
  const start = () => one<Packet>('select public.enh_solo($1,false,$2,$3,$4,$5) as value',
    [actor,code,request,JSON.stringify(loadout),JSON.stringify(deck)]);
  const { view } = await start();
  const room = view.id;
  expect((await start()).view.id).toBe(room);
  expect(view).toMatchObject({ mode:'solo-enhanced', phase:'countdown', settings:{ rounds:10 } });
  expect(view.code).toBeUndefined();
  expect((await act(actor, room, 'loadout', { loadout:['haste','shield','mark'] })).notice).toBe('public_locked');
  expect((await activate(actor, room, 1, 'focus')).notice).toBe('ability_unavailable');
  for (let round = 1; round <= 10; round++) {
    await expire(room);
    const opened = await act(actor, room, 'sync');
    expect(opened.view.phase).toBe('question');
    if (round === 1) {
      expect(opened.view.enhanced?.energy).toBe(3);
      const nonce = randomUUID();
      const attempts = await Promise.all([activate(actor,room,round,'focus',nonce), activate(actor,room,round,'focus',nonce)]);
      expect(attempts.map(a=>a.notice)).toEqual(['ability_activated','ability_activated']);
      expect(attempts.map(a=>a.view.enhanced?.energy)).toEqual([0,0]);
      expect((await activate(actor, room, round, 'mark')).notice).toBe('ability_used');
    } else if (round === 2) {
      expect((await activate(actor, room, round, 'focus')).notice).toBe('ability_cooldown');
      expect((await activate(actor, room, round, 'mark')).notice).toBe('ability_energy');
      expect((await activate(actor, room, round, 'haste')).notice).toBe('ability_unavailable');
    } else if (round === 3) {
      expect((await activate(actor, room, round, 'mark')).notice).toBe('ability_activated');
    } else if (round === 10) {
      expect(opened.view.enhanced?.energy).toBe(10);
      expect((await activate(actor, room, round, 'conversion')).notice).toBe('ability_unavailable');
    }
    const finished = await act(actor, room, 'submit', { round, answer:'alias' });
    expect(finished).toMatchObject({ notice:'accepted', view:{ phase:'reveal', enhanced:{ best:round } } });
    const parts = finished.view.enhanced!.breakdown.at(-1)!;
    expect(parts).toEqual({ round, rarity:58, ability:round === 1 ? 14 : round === 3 ? 9 : 0,
      streak:Math.min(9,(round-1)*3), energy:round < 8 ? 2 : 0 });
    expect(finished.view.results.at(-1)?.scores[0].points).toBe(parts.rarity+parts.ability+parts.streak);
    if (round === 10) {
      const converted = await Promise.all(Array.from({ length:3 }, () => activate(actor,room,round,'conversion')));
      expect(converted.map(item=>item.notice)).toEqual(['ability_activated','ability_used','ability_used']);
      expect(converted[2].view.enhanced).toMatchObject({ conversion:18, converted:true, energy:0 });
    }
    await expire(room);
    await Promise.all([act(actor, room, 'sync'), act(actor, room, 'sync')]);
    // The synthetic clock skips the real interval between questions.
    await db.query("update public.mp_rates set ends_at=clock_timestamp()-interval '1 second' where key=any($1::text[])",
      [['answer:'+view.me,'ability:'+view.me]]);
  }
  const final = await act(actor,room,'sync');
  expect(final.view).toMatchObject({ phase:'results', members:[{ score:693 }], enhanced:{ energy:0, xp:30 } });
  const overview = await one<EnhancedOverview>('select public.enh_overview($1) as value',[actor]);
  expect(overview.stats).toMatchObject({ matches:1, streak:10, wins:0, xp:30 });
  expect(overview.usage).toEqual({ mark:1, focus:1, conversion:1 });
  expect(Object.keys(overview.achievements).sort()).toEqual(['first-enhanced','flawless-flight','honey-burst','on-a-roll']);
  for (const table of ['rank_results','mp_player_results']) {
    expect(await one('select count(*)::int as value from public.'+table+' where room_id=$1',[room])).toBe(0);
  }
  expect(await one('select eligible_matches as value from public.player_totals where user_id=$1',[actor])).toBe(5);
});

it('applies Haste to one deadline, keeps Inspire private, and settles Honey Shield without a correct answer', async () => {
  const [a,b,c,observer] = await Promise.all(Array.from({ length:4 }, () => player()));
  const settings = { rounds:5, seconds:15, maxPlayers:4, guests:true, filters:{}, enhanced:true };
  const privateCode = 'BEE234';
  const { view:{ id:room } } = await one<Packet>('select public.mp_create($1,false,$2,$3,$4,$5) as value',
    [a,'Host',privateCode,randomUUID(),JSON.stringify(settings)]);
  for (const actor of [b,c]) await act(actor,null,'join',{ code:privateCode,name:'Player' });
  for (const actor of [a,b,c]) await act(actor,room,'ready',{ ready:true });
  const equip = await act(c,room,'loadout',{ loadout:['inspire','mark','conversion'] });
  expect(equip.notice).toBe('loadout_saved');
  expect(equip.view.members.find(member=>member.id===equip.view.me)?.ready).toBe(false);
  const ready = await act(c,room,'ready',{ ready:true });
  expect((await act(a,room,'start',{ version:ready.view.version, deck:deck.slice(0,5) })).view.phase).toBe('countdown');
  await expire(room);
  const live = await act(a,room,'sync');
  const hasted = await activate(a,room,1,'haste');
  expect(Date.parse(hasted.view.enhanced!.deadline!)-Date.parse(live.view.deadline!)).toBe(5000);
  expect(hasted.view.enhanced?.energy).toBe(1);
  const hinted = await activate(c,room,1,'inspire');
  expect(['H','P']).toContain(hinted.view.enhanced?.hint);
  expect(hinted.view.results).toEqual([]);
  expect((await act(c,room,'sync')).view.enhanced?.hint).toBe(hinted.view.enhanced?.hint);
  expect((await act(a,room,'sync')).view.enhanced?.hint).toBeNull();
  expect((await act(b,room,'loadout',{ loadout:['inspire','mark','conversion'] })).notice).toBe('ability_unavailable');
  const spectator = await act(observer,null,'join',{ code:privateCode,name:'Spectator' });
  expect(spectator.view.enhanced?.canPlay).toBe(false);
  expect((await activate(observer,room,1,'haste')).notice).toBe('ability_unavailable');
  expect((await activate(b,room,1,'shield')).notice).toBe('ability_activated');
  expect((await act(b,room,'submit',{ round:1,answer:'invalid' })).notice).toBe('wrong_answer');
  await expire(room);
  expect((await act(b,room,'submit',{ round:1,answer:'honey' })).notice).toBe('round_closed');
  expect((await act(c,room,'sync')).view.enhanced?.deadline).not.toBe(hasted.view.enhanced?.deadline);
  const accepted = await act(a,room,'submit',{ round:1,answer:'honey' });
  expect(accepted).toMatchObject({ notice:'accepted', view:{ phase:'reveal' } });
  const shield = await act(b,room,'sync');
  expect(shield.view.enhanced).toMatchObject({ energy:1, streak:0, breakdown:[{ rarity:0, ability:20, energy:0 }] });
  expect(shield.view.results[0].scores.find(score=>score.id===shield.view.me)).toMatchObject({ answer:null,points:20 });
  expect(shield.view.members.find(member=>member.id===shield.view.me)?.score).toBe(20);
  for (let round=2;round<=3;round++) {
    await expire(room);
    await act(b,room,'sync');
    await expire(room);
    await act(b,room,'sync');
    expect((await activate(b,room,round,'shield')).notice).toBe(round===2?'ability_cooldown':'ability_activated');
    if (round===2) await act(b,room,'submit',{ round,answer:'honey' });
    await expire(room);
    const next = await act(b,room,'sync');
    expect(next.view.enhanced).toMatchObject({ streak:round===2?1:0,best:1,hint:null });
  }
});

it('matches Casual Enhanced separately and hides the bank and server-only controls', async () => {
  const [a,b,c,d] = await Promise.all(Array.from({ length:4 }, () => player(false)));
  await db.exec("update public.queue_rules set target_players=2,max_players=2 where mode in ('casual','casual-enhanced')");
  type Queue = { state:string; offer:string; roomId:string };
  const queue = (actor:string, action:string, data:object={}) => one<Queue>(
    'select public.queue_action($1,false,$2,$3::jsonb) as value',[actor,action,JSON.stringify(data)]);
  await queue(a,'join',{ mode:'casual-enhanced',loadout:['inspire','shield','mark'] });
  await queue(b,'join',{ mode:'casual' });
  expect((await queue(a,'status')).state).toBe('searching');
  await queue(d,'join',{ mode:'casual' });
  const offer = await queue(c,'join',{ mode:'casual-enhanced' });
  expect(offer.state).toBe('offered');
  expect((await queue(a,'status')).offer).toBe(offer.offer);
  expect((await queue(b,'status')).offer).not.toBe(offer.offer);
  const accepted = await Promise.all([a,c].map(actor=>queue(actor,'accept',{ offer:offer.offer,enhDeck:deck })));
  const room = accepted.find(result=>result.state==='active')!.roomId;
  expect((await act(a,room,'sync')).view).toMatchObject({ mode:'casual-enhanced', settings:{ rounds:10 },
    enhanced:{ loadout:['inspire','shield','mark'] } });
  expect((await act(b,room,'sync')).error).toBe('room_unavailable');
  await db.exec('set role authenticated');
  try {
    await expect(db.query('select * from public.enh_results')).rejects.toThrow(/permission denied/);
    await expect(db.query('select public.enh_balance()')).rejects.toThrow(/permission denied/);
    await expect(db.query('select * from public.enh_activations')).rejects.toThrow(/permission denied/);
  } finally {
    await db.exec('reset role');
  }
});

it('simulates 10,000 matches across every loadout with a bounded score and conserved energy', async () => {
  await db.exec(await readFile('tests/support/enhanced-simulation.sql','utf8'));
  const result = await one<{
    matches:number; maximum:number; minimum:number; average:number; baseline:number;
    earned:number; spent:number; remaining:number; usage:Record<string,number>; strategies:unknown[];
  }>('select pg_temp.simulate_enhanced() as value');
  console.info('Enhanced simulation', JSON.stringify(result));
  expect(result.matches).toBe(10_000);
  expect(result.strategies).toHaveLength(20);
  expect(Object.values(result.usage).every(uses=>uses>0)).toBe(true);
  expect(result.earned+3*result.matches).toBe(result.spent+result.remaining);
  expect(result.minimum).toBeGreaterThanOrEqual(0);
  expect(result.maximum).toBeLessThanOrEqual(1408);
  expect(result.average).toBeGreaterThan(result.baseline);
},60_000);

it('checks every loadout under different skill, timing, strategy, and roster assumptions', async () => {
  await db.exec(await readFile('tests/support/enhanced-matrix9.sql', 'utf8'));
  const matrix = await one<{
    scenario: string; strategy: string; loadout: string[]; average: number; baseline: number; max: number;
    trials: number; earned: number; spent: number; ending: number; usage: number[]; contribution: number[];
    spendByAbility: number[];
  }[]>('select pg_temp.enhanced_matrix() as value');
  const groups = new Map<string, typeof matrix>();
  const byAbility = Array.from({ length: 6 }, () => ({ uses: 0, points: 0, energy: 0 }));
  let maximum = 0;
  for (const row of matrix) {
    const key = row.scenario + '/' + row.strategy;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
    expect(row.trials).toBe(48);
    expect(row.earned + 3 * row.trials).toBe(row.spent + row.ending);
    expect(row.spent).toBe(row.spendByAbility.reduce((total, energy) => total + energy, 0));
    expect(row.average).toBeGreaterThanOrEqual(row.baseline);
    expect(row.max).toBeLessThanOrEqual(1408);
    maximum = Math.max(maximum, row.max);
    byAbility.forEach((ability, index) => {
      ability.uses += row.usage[index];
      ability.points += row.contribution[index];
      ability.energy += row.spendByAbility[index];
    });
  }
  expect(groups.size).toBe(15);
  expect(matrix.length).toBe(300);
  expect(byAbility.every(ability => ability.energy > 0 && ability.points > 0)).toBe(true);
  const leaders = Array.from(groups, ([group, rows]) => {
    expect(new Set(rows.map(row => row.loadout.join('/'))).size).toBe(20);
    expect(new Set(rows.map(row => row.baseline)).size).toBe(1);
    const [winner, runnerUp] = rows.toSorted((left, right) => right.average - left.average);
    return { group, baseline: winner.baseline, loadout: winner.loadout, score: winner.average,
      lead: +(winner.average - runnerUp.average).toFixed(2),
      phase6Leader: rows.find(row => row.loadout.join('/') === 'haste/inspire/conversion')?.average };
  });
  console.info('Enhanced matrix (synthetic)', JSON.stringify({ games: 14_400, maximum, leaders, byAbility }));
}, 60_000);
