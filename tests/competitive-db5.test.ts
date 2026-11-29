import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

let db: PGlite;
async function initialize(engine: PGlite) {
  await engine.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';`);
  for (const file of (await readdir('supabase/migrations')).sort()) {
    await engine.exec(await readFile('supabase/migrations/' + file, 'utf8'));
  }
}
beforeAll(async () => { db=await PGlite.create(); await initialize(db); });
afterAll(async () => db?.close());

async function scalar<T>(sql: string, params: unknown[] = []) {
  return (await db.query<{value: T}>(sql, params)).rows[0].value;
}

it('rates equal-skill wins and ties and favors a higher-rated opponent', async () => {
  expect(await scalar('select public.rank_transfer(1000,1000,1,48,6) as value')).toBe(5);
  expect(await scalar('select public.rank_transfer(1000,1000,0.5,48,6) as value')).toBe(0);
  expect(await scalar('select public.rank_transfer(1000,1400,1,48,6) as value')).toBe(9);
});

type Status = {state: string; ticket?: string; offer?: string; roomId?: string; ready?: boolean; notice?: string};
async function person(n: number, guest = false) {
  const id = randomUUID();
  await db.query('insert into auth.users values($1)', [id]);
  if (!guest) await db.query("insert into public.profiles(user_id,username,visibility) values($1,$2,'public')", [id, `queue_player_${n}`]);
  return {id,guest};
}
async function queue(actor: Awaited<ReturnType<typeof person>>, action: string, data: object = {}) {
  return scalar<Status>('select public.queue_action($1,$2,$3,$4::jsonb) as value', [actor.id, actor.guest, action, JSON.stringify(data)]);
}

async function cancel(actor: Awaited<ReturnType<typeof person>>) {
  const current=await queue(actor,'status');
  return queue(actor,'cancel',{ticket:current.ticket,offer:current.offer});
}

it('assigns each queued user once, persists offers, and requeues accepted players after expiry', async () => {
  const people = await Promise.all(Array.from({length: 6}, (_, i) => person(i)));
  const join = {mode:'ranked'};
  await Promise.all(people.map(actor => queue(actor,'join',join)));
  const first = await queue(people[0],'status');
  expect(first.state).toBe('offered');
  expect((await queue(people[0],'join',join)).offer).toBe(first.offer);
  await queue(people[0],'accept',{offer:first.offer});
  expect((await queue(people[0],'status')).ready).toBe(true);
  await db.query("update public.queue_offers set expires_at = now()-interval '1 second' where id=$1", [first.offer]);
  expect((await queue(people[0],'status')).state).toBe('searching');
  expect((await queue(people[1],'status')).state).toBe('idle');
  expect((await cancel(people[0])).state).toBe('idle');
});

const deck = Array.from({length: 7}, (_, i) => ({
  prompt: {id: 'test-' + i, prompt: 'Name a fixture answer.', category: 'Bees', difficulty:'Beginner'},
  lookup: {honey: 0, pollen: 1},
  answers: [{label:'Honey',weight:50},{label:'Pollen',weight:50}],
}));
async function rankedRoom(people: Awaited<ReturnType<typeof person>>[]) {
  await Promise.all(people.map(actor => queue(actor,'join',{mode:'ranked'})));
  const offer = (await queue(people[0],'status')).offer;
  expect(offer).toBeTruthy();
  const active = await Promise.all(people.map(actor => queue(actor,'accept',{offer,deck,bank:'wiki'})));
  const room = active.find(status => status.state==='active')?.roomId;
  expect(room).toBeTruthy();
  expect((await queue(people[0],'accept',{offer,deck,bank:'wiki'})).roomId).toBe(room);
  return room!;
}
function roomCommand(actor: string, room: string | null, action: string, body: object = {}) {
  return scalar<{error?: string; notice?: string; view?: {phase:string; mode:string; code?:string; results?:{round:number}[]; question?:object; rating?:{before:number;after:number}}}>(
    'select public.mp_action($1,false,$2,$3,$4::jsonb) as value',[actor,action,room,JSON.stringify(body)]);
}
async function expire(room: string, phase: string) {
  await db.query("update public.mp_rooms set deadline=clock_timestamp()-interval '1 second' where id=$1 and phase=$2",[room,phase]);
}

it('creates one locked room, keeps unclosed answers private, and atomically settles tied placements and abandonment', async () => {
  const people = await Promise.all(Array.from({length: 6}, (_, i) => person(i+10)));
  const guest = await person(19,true);
  expect((await queue(guest,'join',{mode:'ranked'})).notice).toBe('verified_required');
  const room = await rankedRoom(people);
  expect(await scalar('select count(*)::int as value from public.mp_rooms where mode=$1',['ranked'])).toBe(1);
  expect(await scalar('select count(*)::int as value from public.mp_members where room_id=$1',[room])).toBe(6);
  expect((await queue(people[0],'join',{mode:'casual'})).roomId).toBe(room);
  const code: string = await scalar('select code as value from public.mp_rooms where id=$1',[room]);
  expect((await roomCommand(guest.id,null,'join',{code,name:'Guest'})).error).toBe('room_unavailable');
  expect((await roomCommand(guest.id,room,'sync')).error).toBe('room_unavailable');
  const lock = await roomCommand(people[0].id,room,'settings');
  expect(lock.notice).toBe('public_locked');
  expect(lock.view?.mode).toBe('ranked');
  expect(lock.view).not.toHaveProperty('code');
  await roomCommand(people[5].id,room,'leave');
  for (let round=1; round<=7; round++) {
    await expire(room,'countdown');
    const live = await roomCommand(people[0].id,room,'sync');
    expect(live.view?.phase).toBe('question');
    const valid = await roomCommand(people[0].id,room,'submit',{round,answer:'honey'});
    expect(valid.notice).toBe('accepted');
    expect(valid.view?.results?.map(result=>result.round)).toEqual(Array.from({length:round-1},(_,i)=>i+1));
    expect(JSON.stringify(valid.view?.question)).not.toContain('Honey');
    expect((await roomCommand(people[0].id,room,'submit',{round,answer:'pollen'})).notice).toBe('already_submitted');
    await Promise.all(people.slice(1,4).map(actor => roomCommand(actor.id,room,'submit',{round,answer:'honey'})));
    await roomCommand(people[4].id,room,'sync');
    await expire(room,'question');
    expect((await roomCommand(people[4].id,room,'submit',{round,answer:'pollen'})).notice).toBe('round_closed');
    await expire(room,'reveal');
    const reveal = await roomCommand(people[0].id,room,'sync');
    expect(reveal.view?.phase).toBe(round===7?'results':'countdown');
  }
  expect(await scalar('select sum(rating)::int as value from public.rank_players where user_id=any($1::uuid[])',[people.map(p=>p.id)])).toBe(6000);
  const final = await roomCommand(people[0].id,room,'sync');
  expect(final.view?.rating).toMatchObject({before:1000,after:1010,rated:true,placements:1,placementTarget:5});
  expect(await scalar("select array_agg(place order by place) as value from public.rank_results where room_id=$1",[room])).toEqual([1,1,1,1,5,6]);
  expect(await scalar("select abandoned as value from public.rank_results where room_id=$1 and user_id=$2",[room,people[5].id])).toBe(true);
  expect((await queue(people[5],'join',{mode:'ranked'})).notice).toBe('cooldown');
  await db.query('select public.rank_finish(r,now()) from public.mp_rooms r where id=$1',[room]);
  expect(await scalar('select count(*)::int as value from public.rank_results where room_id=$1',[room])).toBe(6);
  expect(await scalar('select rated_matches as value from public.rank_players where user_id=$1',[people[0].id])).toBe(1);
});

it('uses global tied ranks for search and removes private profiles from every view immediately', async () => {
  const [one,two,three] = await Promise.all([person(30),person(31),person(32)]);
  await db.query('insert into public.rank_players(user_id,rating,peak,rated_matches,wins) values($1,1200,1200,5,2),($2,1200,1200,5,2),($3,1000,1000,5,1)',[one.id,two.id,three.id]);
  const board = (search: string, player: string) => scalar<{rows:{rank:number;username:string}[];player:{rank:number;username:string}|null}>(
    "select public.leaderboard_read('rating','Bees',$1,$2,1) as value",[search,player]);
  const found = await board('queue_player_3','queue_player_32');
  const ours = found.rows.filter(row=>['queue_player_30','queue_player_31','queue_player_32'].includes(row.username));
  expect(ours.slice(0,2)).toMatchObject([{rank:1,username:'queue_player_30'},{rank:1,username:'queue_player_31'}]);
  expect(found.player?.rank).toBeGreaterThan(2);
  await db.query("update public.profiles set visibility='private' where user_id=$1",[one.id]);
  expect((await board('queue_player_30','queue_player_30'))).toMatchObject({rows:[],player:null});
  await db.exec('set role authenticated');
  try {
    await expect(db.query("select public.leaderboard_read('rating','Bees','','',1)")).rejects.toThrow(/permission denied/);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[two.id]);
    expect(await scalar('select count(*)::int as value from public.rank_results')).toBe(0);
    expect(await scalar('select count(*)::int as value from public.rank_players')).toBe(1);
  } finally {
    await db.exec('reset role');
  }
});

it('expires idle searches across reconnects and uses the wider band only after waiting', async () => {
  const [anchor,...others] = await Promise.all(Array.from({length:6},(_,i)=>person(i+40)));
  for (const actor of others) {
    await db.query('insert into public.rank_players(user_id,rating,peak) values($1,1220,1220)',[actor.id]);
  }
  await queue(anchor,'join',{mode:'ranked'});
  await Promise.all(others.map(actor=>queue(actor,'join',{mode:'ranked'})));
  expect((await queue(anchor,'status')).state).toBe('searching');
  await db.query("update public.queue_entries set joined_at=now()-interval '46 seconds' where actor=$1",[anchor.id]);
  expect((await queue(anchor,'status')).state).toBe('offered');
  const old=await queue(anchor,'status');
  expect((await cancel(anchor)).state).toBe('idle');
  await queue(anchor,'join',{mode:'ranked'});
  expect((await queue(anchor,'cancel',{ticket:old.ticket,offer:old.offer})).notice).toBe('search_changed');
  await cancel(anchor);
  await db.query("update public.queue_entries set seen_at=now()-interval '40 seconds' where actor=$1",[others[0].id]);
  expect((await queue(others[0],'status')).state).toBe('idle');
  await Promise.all(others.slice(1).map(cancel));
});

it('voids deserted matches, records cooldowns, and releases queue entries', async () => {
  const people=await Promise.all(Array.from({length:6},(_,i)=>person(i+50)));
  const room=await rankedRoom(people);
  await db.query("update public.mp_members set seen_at=now()-interval '46 seconds' where room_id=$1",[room]);
  expect((await queue(people[0],'join',{mode:'ranked'})).notice).toBe('cooldown');
  expect(await scalar("select reason as value from public.rank_matches where room_id=$1",[room])).toBe('low_participation');
  expect(await scalar('select count(*)::int as value from public.rank_results where room_id=$1 and abandoned and "before"="after" and place=6',[room])).toBe(6);
  expect(await scalar('select count(*)::int as value from public.queue_entries where actor=any($1::uuid[])',[people.map(p=>p.id)])).toBe(0);
});

it('caps repeated-pair transfers after two rated meetings without banning the group',async()=>{
  const people=await Promise.all(Array.from({length:6},(_,i)=>person(i+60)));
  for(let i=0;i<3;i++){
    const room=await rankedRoom(people);
    await db.query("update public.mp_rooms set round=7,phase='reveal',deadline=now()-interval '1 second' where id=$1",[room]);
    await db.query('insert into public.mp_answers(room_id,round,player,choice,points) select room_id,1,id,0,50 from public.mp_members where room_id=$1',[room]);
    await roomCommand(people[0].id,room,'sync');
    expect(await scalar('select reason as value from public.rank_matches where room_id=$1',[room])).toBe(i===2?'repeat_opponents':'rated');
    if(i===2) expect(await scalar('select repeat_pairs as value from public.rank_matches where room_id=$1',[room])).toBe(15);
  }
  expect((await queue(people[0],'join',{mode:'ranked'})).state).toBe('searching');
  await cancel(people[0]);
});

it('runs 8,000 deterministic six-player matches without inflation and separates stronger players',async()=>{
  await db.exec(await readFile('tests/support/rank-simulation.sql','utf8'));
  const result=await scalar<{matches:number;pool:number;averageLower:number;averageUpper:number;upperPlacementGain:number;largestMovement:number;minimum:number}>(
    'select pg_temp.simulate_rating() as value');
  console.info('Rating simulation',result);
  expect(result.matches).toBe(8000);
  expect(result.pool).toBe(48_000);
  expect(result.averageUpper-result.averageLower).toBeGreaterThan(200);
  expect(result.upperPlacementGain).toBeGreaterThan(0);
  expect(result.largestMovement).toBeLessThanOrEqual(50);
  expect(result.minimum).toBeGreaterThanOrEqual(0);
}, 30_000);

it('restores a pending accepted offer after closing and reopening the database',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'buzz-queue-'));
  let engine=await PGlite.create(folder);
  const idA=randomUUID(),idB=randomUUID();
  async function command(id:string,action:string,data:object={}){
    return (await engine.query<{value:Status}>('select public.queue_action($1,true,$2,$3::jsonb) as value',[id,action,JSON.stringify(data)])).rows[0].value;
  }
  try{
    await initialize(engine);
    await engine.exec("update public.queue_rules set target_players=2,max_players=2 where mode='casual'");
    await engine.query('insert into auth.users values($1),($2)',[idA,idB]);
    await command(idA,'join',{mode:'casual',name:'Bee One'});
    const found=await command(idB,'join',{mode:'casual',name:'Bee Two'});
    expect(found.state).toBe('offered');
    await command(idB,'accept',{offer:found.offer,deck});
    await engine.close();
    engine=await PGlite.create(folder);
    expect(await command(idB,'status')).toMatchObject({state:'offered',offer:found.offer,ready:true});
    const ready=await command(idA,'accept',{offer:found.offer,deck});
    expect(ready.state).toBe('active');
    expect((await command(idB,'status')).roomId).toBe(ready.roomId);
  }finally {
    await engine.close();
    await rm(folder,{recursive:true,force:true});
  }
}, 30_000);

it('keeps solo score, competitive wins, mastery and imported guest data separate',async()=>{
  const [elite,rookie]=await Promise.all([person(70),person(71)]);
  await db.query('insert into public.player_totals(user_id,matches,best,lifetime_score) values($1,2,400,700),($2,3,350,900)',[elite.id,rookie.id]);
  await db.query("insert into public.player_categories(user_id,category,correct,total) values($1,'Fields',12,14),($2,'Fields',13,13)",[elite.id,rookie.id]);
  await db.query('insert into public.guest_history(user_id,id,played_at,score,correct) values($1,gen_random_uuid(),now(),700,7)',[elite.id]);
  await db.query('insert into public.rank_players(user_id,rating,peak,rated_matches,matches,wins) values($1,1230,1230,5,5,3),($2,1030,1030,5,5,1)',[elite.id,rookie.id]);
  const rows=async(metric:string)=> (await scalar<{rows:{username:string;value:number}[]}>(
    "select public.leaderboard_read($1,'Fields','queue_player_7','',1) as value",[metric])).rows.map(({username,value})=>[username,value]);
  expect(await rows('classic')).toEqual([['queue_player_70',400],['queue_player_71',350]]);
  expect(await rows('lifetime')).toEqual([['queue_player_71',900],['queue_player_70',700]]);
  expect(await rows('wins')).toEqual([['queue_player_70',3],['queue_player_71',1]]);
  expect(await rows('mastery')).toEqual([['queue_player_70',8571]]);
});
