begin;

create table public.enh_rules (
  singleton boolean primary key default true check (singleton),
  start_energy int not null default 3 check (start_energy between 0 and 10),
  capacity int not null default 10 check (capacity between 1 and 10 and capacity>=start_energy),
  correct_energy int not null default 1 check (correct_energy between 0 and 2),
  rare_energy int not null default 1 check (rare_energy between 0 and 2),
  rare_weight int not null default 15 check (rare_weight between 1 and 100),
  streak_step int not null default 3 check (streak_step between 0 and 3),
  streak_cap int not null default 9 check (streak_cap between 0 and 9)
);
insert into public.enh_rules default values;

create table public.enh_abilities (
  id text primary key check (id in ('haste','focus','inspire','shield','mark','conversion')),
  cost int not null check (cost between 1 and 10),
  power int not null check (power>=0 and power<=case id
    when 'haste' then 5 when 'focus' then 25 when 'inspire' then 1
    when 'shield' then 20 when 'mark' then 50 when 'conversion' then 2 end),
  cooldown int not null default 1 check (cooldown between 0 and 5)
);
insert into public.enh_abilities values
 ('haste',2,5,1),('focus',3,25,1),('inspire',2,1,1),('shield',2,20,1),
 ('mark',4,50,1),('conversion',1,2,0);

create function public.enh_default_loadout() returns jsonb language sql immutable set search_path='' as $$
  select '["haste","focus","shield"]'::jsonb;
$$;
create function public.enh_loadout_valid(v jsonb) returns boolean language sql immutable set search_path='' as $$
  select case when jsonb_typeof(v)='array' then
    jsonb_array_length(v)=3 and (select count(distinct a)=3 and
      bool_and(a in ('haste','focus','inspire','shield','mark','conversion')) from jsonb_array_elements_text(v) a)
    else false end;
$$;
create function public.enh_balance() returns jsonb language sql stable set search_path='' as $$
  select (to_jsonb(r)-'singleton')||jsonb_build_object('abilities',
    (select jsonb_object_agg(id,to_jsonb(a)-'id') from public.enh_abilities a))
  from public.enh_rules r where singleton;
$$;

alter table public.mp_rooms drop constraint mp_rooms_mode_check;
alter table public.mp_rooms add check (mode in ('private','casual','ranked','solo-enhanced','casual-enhanced'));
alter table public.mp_rooms add column enh_balance jsonb;
alter table public.mp_members
  add column enh_loadout jsonb check (enh_loadout is null or public.enh_loadout_valid(enh_loadout)),
  add column enh_energy int check (enh_energy between 0 and 10),
  add column enh_streak int not null default 0 check (enh_streak between 0 and 15),
  add column enh_best int not null default 0 check (enh_best between 0 and 15),
  add column enh_conversion int not null default 0 check (enh_conversion between 0 and 18);
alter table public.queue_rules drop constraint queue_rules_mode_check;
alter table public.queue_rules add check (mode in ('casual','ranked','casual-enhanced'));
insert into public.queue_rules values ('casual-enhanced',2,6,6,true);
alter table public.queue_entries add column enh_loadout jsonb check (enh_loadout is null or public.enh_loadout_valid(enh_loadout));

create table public.enh_preferences (
  user_id uuid primary key references public.profiles(user_id) on delete cascade,
  loadout jsonb not null check (public.enh_loadout_valid(loadout))
);
create table public.enh_activations (
  room_id uuid not null,
  round int not null,
  player uuid not null,
  request uuid not null,
  ability text not null references public.enh_abilities(id),
  slot int not null check (slot in (0,1)),
  cost int not null check (cost between 1 and 10),
  hint text,
  deadline timestamptz,
  primary key(room_id,round,player,slot),
  unique(room_id,player,request),
  foreign key(room_id,round) references public.mp_rounds(room_id,number) on delete cascade,
  foreign key(room_id,player) references public.mp_members(room_id,id) on delete cascade,
  check ((slot=1)=(ability='conversion'))
);
create index enh_activation_usage on public.enh_activations(room_id,player,ability,round desc);
create table public.enh_round_scores (
  room_id uuid not null,
  round int not null,
  player uuid not null,
  rarity int not null check (rarity between 0 and 100),
  ability int not null check (ability between 0 and 30),
  streak int not null check (streak between 0 and 9),
  energy_gained int not null check (energy_gained between 0 and 4),
  primary key (room_id,round,player),
  foreign key(room_id,round) references public.mp_rounds(room_id,number) on delete cascade,
  foreign key(room_id,player) references public.mp_members(room_id,id) on delete cascade
);
create table public.enh_results (
  room_id uuid not null,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  kind text not null check (kind in ('solo','private','casual')),
  completed_at timestamptz not null,
  score int not null check (score between 0 and 2103),
  correct int not null,
  rounds int not null,
  streak int not null,
  usage jsonb not null,
  won boolean not null,
  xp int not null check (xp between 0 and 30),
  primary key(room_id,user_id)
);
create index enh_results_recent on public.enh_results(user_id,completed_at desc,room_id desc);
create table public.enh_xp_days (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  day date not null,
  primary key(user_id,day)
);
create table public.enh_achievements (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  key text not null,
  earned_at timestamptz not null,
  primary key(user_id,key)
);

do $$
declare t text;
begin
  foreach t in array array['enh_rules','enh_abilities','enh_preferences','enh_activations',
    'enh_round_scores','enh_results','enh_xp_days','enh_achievements'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant all on public.%I to service_role',t);
  end loop;
end;
$$;

create function public.enh_enabled(r public.mp_rooms) returns boolean language sql immutable set search_path='' as $$
  select r.mode in ('solo-enhanced','casual-enhanced') or
    (r.mode='private' and coalesce(r.settings->'enhanced'='true'::jsonb,false));
$$;
create function public.enh_loadout(actor uuid,provided jsonb) returns jsonb language sql stable set search_path='' as $$
  select case when public.enh_loadout_valid(provided) then provided
    else coalesce((select loadout from public.enh_preferences where user_id=actor),public.enh_default_loadout()) end;
$$;
create function public.enh_deadline(r public.mp_rooms,player_id uuid) returns timestamptz
language sql stable set search_path='' as $$
  select coalesce((select a.deadline from public.enh_activations a
    where a.room_id=r.id and a.round=r.round and a.player=player_id and a.slot=0 and r.phase='question'),r.deadline);
$$;
create function public.enh_energy_after(balance jsonb,energy int,weight int) returns int
language sql immutable set search_path='' as $$
  select least((balance->>'capacity')::int,energy+case when weight is null then 0 else
    (balance->>'correct_energy')::int+case when weight<=(balance->>'rare_weight')::int then (balance->>'rare_energy')::int else 0 end end);
$$;
create function public.enh_score(base int,previous_streak int,ability_id text,balance jsonb) returns jsonb
language sql immutable set search_path='' as $$
  with value as (
    select coalesce((balance->'abilities'->ability_id->>'power')::int,0) as power
  ), parts as (
    select base as rarity,case
      when ability_id='focus' then base*power/100
      when ability_id='mark' then greatest(0,base-40)*power/100
      when ability_id='shield' and base=0 then power else 0 end as bonus,
      case when base>0 then least(previous_streak*(balance->>'streak_step')::int,(balance->>'streak_cap')::int) else 0 end as streak
    from value
  )
  select jsonb_build_object('rarity',rarity,'ability',bonus,'streak',streak,'total',rarity+bonus+streak) from parts;
$$;

-- Called while the existing room transaction holds its row lock.
create function public.enh_activate(r public.mp_rooms,m public.mp_members,p_data jsonb) returns text
language plpgsql set search_path='' as $$
declare chosen text:=p_data->>'ability'; request_id uuid:=(p_data->>'requestId')::uuid;
  spec jsonb; cost int; strength int; bucket int; letter text; extra_time timestamptz;
begin
  if not public.enh_enabled(r) or not m.playing or m.removed or m.departed then return 'ability_unavailable'; end if;
  if exists(select 1 from public.enh_activations where room_id=r.id and player=m.id and request=request_id
    and ability=chosen and round=(p_data->>'round')::int) then return 'ability_activated'; end if;
  if not public.mp_gate('ability:'||m.id,8,10) then return 'slow_down'; end if;
  if r.round is distinct from (p_data->>'round')::int or r.enh_balance is null then return 'ability_unavailable'; end if;
  spec:=r.enh_balance->'abilities'->chosen;
  if spec is null or not (coalesce(m.enh_loadout,public.enh_default_loadout()) ? chosen) then return 'ability_unavailable'; end if;
  bucket:=case when chosen='conversion' then 1 else 0 end;
  if clock_timestamp()>=public.enh_deadline(r,m.id) or
    (bucket=1 and (r.phase<>'reveal' or r.round<>(r.settings->>'rounds')::int)) or
    (bucket=0 and (r.phase<>'question' or exists(select 1 from public.mp_answers a
      where a.room_id=r.id and a.round=r.round and a.player=m.id))) then return 'ability_unavailable'; end if;
  if exists(select 1 from public.enh_activations where room_id=r.id and round=r.round and player=m.id and slot=bucket)
    then return 'ability_used'; end if;
  if exists(select 1 from public.enh_activations a where a.room_id=r.id and a.player=m.id and a.ability=chosen and
    a.round>=r.round-(spec->>'cooldown')::int) then return 'ability_cooldown'; end if;
  cost:=(spec->>'cost')::int;
  strength:=(spec->>'power')::int;
  if m.enh_energy is null or m.enh_energy<cost then return 'ability_energy'; end if;
  if chosen='haste' then extra_time:=r.deadline+make_interval(secs=>strength); end if;
  if chosen='inspire' and strength>0 then
    select upper(left(a->>'label',1)) into letter from public.mp_rounds q
    cross join lateral jsonb_array_elements(q.answers) a
    where q.room_id=r.id and q.number=r.round order by md5(r.id::text||m.id::text||r.round::text||(a->>'label')) limit 1;
  end if;
  insert into public.enh_activations values (r.id,r.round,m.id,request_id,chosen,bucket,cost,letter,extra_time)
    on conflict do nothing;
  if not found then return 'ability_used'; end if;
  update public.mp_members set enh_energy=case when bucket=1 then 0 else enh_energy-cost end,
    enh_conversion=case when bucket=1 then (enh_energy-cost)*strength else enh_conversion end
    where room_id=r.id and id=m.id;
  update public.mp_rooms set version=version+1 where id=r.id;
  return 'ability_activated';
end;
$$;

create function public.enh_settle_round(r public.mp_rooms) returns void language sql set search_path='' as $$
  with data as (
    select m.id,m.enh_energy,coalesce(a.points,0) base,
      public.enh_energy_after(r.enh_balance,m.enh_energy,(q.answers->a.choice->>'weight')::int) as energy,
      public.enh_score(coalesce(a.points,0),m.enh_streak,v.ability,r.enh_balance) as parts
    from public.mp_members m
    join public.mp_rounds q on q.room_id=r.id and q.number=r.round
    left join public.mp_answers a on a.room_id=r.id and a.round=r.round and a.player=m.id
    left join public.enh_activations v on v.room_id=r.id and v.round=r.round and v.player=m.id and v.slot=0
    where m.room_id=r.id and m.playing and not m.removed
  ), scored as (
    insert into public.enh_round_scores
    select r.id,r.round,id,(parts->>'rarity')::int,(parts->>'ability')::int,
      (parts->>'streak')::int,energy-enh_energy from data
    on conflict do nothing returning player,rarity,energy_gained
  )
  update public.mp_members m set enh_energy=m.enh_energy+s.energy_gained,
    enh_streak=case when s.rarity>0 then m.enh_streak+1 else 0 end,
    enh_best=greatest(m.enh_best,case when s.rarity>0 then m.enh_streak+1 else 0 end)
  from scored s where m.room_id=r.id and m.id=s.player;
$$;

create function public.enh_unlocks(p_user uuid,p_time timestamptz) returns void
language sql set search_path='' as $$
  with qualifying as (
    select * from public.enh_results where user_id=p_user and correct>=greatest(3,(rounds+1)/2)
  ), summary as (
    select count(*) matches,max(score) best,max(streak) streak,count(*) filter (where correct=rounds) perfect,
      count(*) filter (where won) wins,count(distinct kind) kinds
    from qualifying
  ), usage as (
    select count(distinct a.key) kinds,coalesce(sum(a.value::int),0) uses,
      coalesce(sum(a.value::int) filter (where a.key='conversion'),0) conversions
    from qualifying r cross join lateral jsonb_each_text(r.usage) a
  )
  insert into public.enh_achievements
  select p_user,m.key,p_time from summary s cross join usage u cross join lateral (values
    ('first-enhanced',s.matches>=1),('hive-regular',s.matches>=10),('on-a-roll',s.streak>=5),
    ('flawless-flight',s.perfect>=1),('honey-burst',s.best>=620),('toolkit',u.kinds>=6),
    ('tactical-bee',u.uses>=25),('sweet-finish',u.conversions>=3),
    ('hive-champion',s.wins>=1),('winging-it',s.kinds>=3)
  ) m(key,earned) where m.earned on conflict do nothing;
$$;

create function public.enh_finish(r public.mp_rooms,t timestamptz) returns void
language plpgsql set search_path='' as $$
declare item record; participants int; top_score int; unique_top boolean; reward int; kind text;
begin
  kind:=case r.mode when 'solo-enhanced' then 'solo' when 'casual-enhanced' then 'casual' else 'private' end;
  with finished as (
    select m.id,coalesce(sum(s.rarity+s.ability+s.streak),0)+m.enh_conversion as score,
      coalesce(solo.eligible_matches>=5,false) and not m.guest and
        count(*) filter (where s.rarity>0)>=greatest(3,(r.round+1)/2) as eligible
    from public.mp_members m
    left join public.player_totals solo on solo.user_id=m.actor
    join public.enh_round_scores s on s.room_id=r.id and s.player=m.id
    where m.room_id=r.id and m.playing and not m.removed and not m.departed and not m.abandoned
    group by m.id,m.enh_conversion,m.guest,solo.eligible_matches
    having count(*)=r.round
  ), best as (select max(score) score from finished)
  select (select count(*) from finished where eligible),best.score,
    (select count(*)=1 from finished f where f.score=best.score)
    into participants,top_score,unique_top from best;

  for item in
    select m.actor,
      sum(s.rarity+s.ability+s.streak)::int+m.enh_conversion as score,
      count(*) filter (where s.rarity>0)::int as correct,m.enh_best as streak,
      coalesce(p.eligible_matches,0)>=5 as mature,
      coalesce((select jsonb_object_agg(a.ability,a.uses) from (
        select u.ability,count(*) as uses from public.enh_activations u
        where u.room_id=r.id and u.player=m.id group by u.ability) a),'{}'::jsonb) as usage
    from public.mp_members m join public.profiles profile on profile.user_id=m.actor
    join public.enh_round_scores s on s.room_id=r.id and s.player=m.id
    left join public.player_totals p on p.user_id=m.actor
    where m.room_id=r.id and m.playing and not m.guest and not m.removed and not m.departed and not m.abandoned
    group by m.actor,m.id,m.enh_conversion,m.enh_best,p.eligible_matches
    having count(*)=r.round order by m.actor
  loop
    -- Serialize achievement checks across different completed rooms for the same profile.
    perform 1 from public.profiles where user_id=item.actor for no key update;
    if exists(select 1 from public.enh_results where room_id=r.id and user_id=item.actor) then continue; end if;
    reward:=0;
    if item.mature and item.correct>=greatest(3,(r.round+1)/2) and (kind='solo' or participants>=3) then
      insert into public.enh_xp_days values(item.actor,(t at time zone 'UTC')::date) on conflict do nothing;
      if found then reward:=least(30,8+2*item.correct+item.score/250); end if;
    end if;
    insert into public.enh_results values(r.id,item.actor,kind,t,item.score,item.correct,r.round,item.streak,item.usage,
      kind<>'solo' and item.mature and item.correct>=greatest(3,(r.round+1)/2)
        and participants>=3 and unique_top and item.score=top_score,reward);
    perform public.enh_unlocks(item.actor,t);
  end loop;
end;
$$;

create function public.enh_overview(p_user uuid) returns jsonb language sql stable set search_path='' as $$
  with totals as (
    select count(*) matches,coalesce(max(score),0) best,coalesce(round(avg(score),1),0) average,
      coalesce(max(streak),0) streak,count(*) filter (where won) wins,coalesce(sum(xp),0) xp
    from public.enh_results where user_id=p_user
  ), counts as (
    select a.key,sum(a.value::bigint) uses from public.enh_results r cross join lateral jsonb_each_text(r.usage) a
    where r.user_id=p_user group by a.key
  ), recent as (
    select kind,score,correct,rounds,streak,xp,won,completed_at from public.enh_results
      where user_id=p_user order by completed_at desc,room_id desc limit 12
  )
  select jsonb_build_object('loadout',public.enh_loadout(p_user,null),'balance',public.enh_balance(),
    'stats',to_jsonb(totals),'usage',coalesce((select jsonb_object_agg(key,uses) from counts),'{}'::jsonb),
    'favorite',(select key from counts order by uses desc,key limit 1),
    'recent',coalesce((select jsonb_agg(recent order by completed_at desc) from recent),'[]'::jsonb),
    'achievements',coalesce((select jsonb_object_agg(key,earned_at) from public.enh_achievements where user_id=p_user),'{}'::jsonb))
  from totals;
$$;
create function public.enh_save(p_user uuid,p_loadout jsonb) returns boolean
language plpgsql set search_path='' as $$
begin
  if not public.enh_loadout_valid(p_loadout) or not exists(select 1 from public.profiles where user_id=p_user) then return false; end if;
  insert into public.enh_preferences values(p_user,p_loadout) on conflict(user_id) do update set loadout=excluded.loadout;
  return true;
end;
$$;

create function public.enh_view(r public.mp_rooms,m public.mp_members) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('loadout',public.enh_loadout(m.actor,m.enh_loadout),
    'balance',coalesce(r.enh_balance,public.enh_balance()),'energy',m.enh_energy,
    'streak',m.enh_streak,'best',m.enh_best,'conversion',m.enh_conversion,
    'converted',exists(select 1 from public.enh_activations a where a.room_id=r.id and a.player=m.id and a.slot=1),
    'deadline',case when r.phase='question' then public.enh_deadline(r,m.id) else r.deadline end,
    'canPlay',m.playing and not m.departed and not m.removed,
    'used',(select a.ability from public.enh_activations a where a.room_id=r.id and a.player=m.id and a.round=r.round and a.slot=0),
    'hint',case when r.phase='question' then (select a.hint from public.enh_activations a
      where a.room_id=r.id and a.player=m.id and a.round=r.round and a.slot=0) end,
    'last',coalesce((select jsonb_object_agg(ability,last_round) from (
      select ability,max(round) last_round from public.enh_activations a where a.room_id=r.id and a.player=m.id group by ability
    ) usage),'{}'::jsonb),
    'breakdown',coalesce((select jsonb_agg(jsonb_build_object('round',s.round,'rarity',s.rarity,'ability',s.ability,
      'streak',s.streak,'energy',s.energy_gained) order by s.round)
      from public.enh_round_scores s where s.room_id=r.id and s.player=m.id),'[]'::jsonb),
    'xp',coalesce((select xp from public.enh_results where room_id=r.id and user_id=m.actor),0),
    'won',coalesce((select won from public.enh_results where room_id=r.id and user_id=m.actor),false));
$$;

create or replace function public.mp_standings(p_room uuid)
returns table(player uuid, score integer, correct integer, place integer)
language sql stable set search_path = '' as $$
  with totals as (
    select m.id,coalesce(sum(a.points),0)::integer as score,count(a.choice)::integer as correct
    from public.mp_members m left join public.mp_answers a on a.room_id=m.room_id and a.player=m.id and a.points>0
    where m.room_id=p_room and m.playing and not m.removed and not exists(
      select 1 from public.mp_rooms r where r.id=p_room and public.enh_enabled(r))
    group by m.id
    union all
    select m.id,(coalesce(sum(s.rarity+s.ability+s.streak),0)+case when r.phase='results' then m.enh_conversion else 0 end)::int,
      count(*) filter (where s.rarity>0)::int
    from public.mp_members m join public.mp_rooms r on r.id=m.room_id and public.enh_enabled(r)
    left join public.enh_round_scores s on s.room_id=m.room_id and s.player=m.id
    where m.room_id=p_room and m.playing and not m.removed
    group by m.id,m.enh_conversion,r.phase
  )
  select id,score,correct,rank() over(order by score desc)::integer from totals;
$$;

create or replace function public.mp_finish(r public.mp_rooms,t timestamptz) returns void language plpgsql set search_path = '' as $$
declare item record; reward integer; qualified integer;
begin
  if public.enh_enabled(r) then
    perform public.enh_finish(r,t);
    return;
  elsif r.mode='ranked' then
    perform public.rank_finish(r,t);
    return;
  elsif r.mode='casual' then
    return;
  end if;
  select count(*) into qualified
  from public.mp_standings(r.id) s join public.mp_members m on m.room_id=r.id and m.id=s.player
  join public.player_totals solo on solo.user_id=m.actor
  where not m.guest and solo.eligible_matches>=5 and s.correct>=3;

  -- Consistent lock order across rooms even when participants overlap.
  for item in select m.actor,s.score,s.correct,s.place,coalesce(solo.eligible_matches,0) as eligible
    from public.mp_standings(r.id) s join public.mp_members m on m.room_id=r.id and m.id=s.player
    join public.profiles p on p.user_id=m.actor
    left join public.player_totals solo on solo.user_id=m.actor
    where not m.guest order by m.actor
  loop
    reward:=0;
    if exists(select 1 from public.mp_player_results where room_id=r.id and user_id=item.actor) then continue; end if;
    if qualified>=3 and item.eligible>=5 and item.correct>=3 then
      insert into public.mp_xp_days values(item.actor,(t at time zone 'UTC')::date) on conflict do nothing;
      if found then reward:=least(30,8+2*item.correct+item.score/200); end if;
    end if;
    insert into public.mp_player_results values(r.id,item.actor,t,item.score,item.correct,r.round,item.place,reward) on conflict do nothing;
    if found then
      insert into public.mp_player_stats as stats values(item.actor,1,item.score,item.score,item.correct,r.round,reward)
      on conflict(user_id) do update set matches=stats.matches+1,best=greatest(stats.best,excluded.best),
        total_score=stats.total_score+excluded.total_score,correct=stats.correct+excluded.correct,
        rounds=stats.rounds+excluded.rounds,xp=stats.xp+excluded.xp;
    end if;
  end loop;
end;
$$;

create or replace function public.mp_advance(r public.mp_rooms,t timestamptz) returns public.mp_rooms
language plpgsql set search_path = '' as $$
begin
  if r.deadline is null then return r; end if;
  if r.phase='question' and public.enh_enabled(r) then
    if exists (select 1 from public.mp_members m where m.room_id=r.id and m.playing and not m.removed and not m.departed
      and public.enh_deadline(r,m.id)>t and not exists(select 1 from public.mp_answers a
        where a.room_id=r.id and a.round=r.round and a.player=m.id)) then return r; end if;
  elsif t<r.deadline then return r;
  end if;
  if r.phase='countdown' then
    if public.enh_enabled(r) and r.enh_balance is null then
      update public.mp_rooms set enh_balance=public.enh_balance() where id=r.id returning * into r;
      update public.mp_members m set enh_energy=(r.enh_balance->>'start_energy')::int
        where m.room_id=r.id and m.playing;
    end if;
    update public.mp_rooms set phase='question',deadline=t+make_interval(secs=>(r.settings->>'seconds')::integer),version=version+1
      where id=r.id returning * into r;
  elsif r.phase='question' then
    with counts as (select choice,count(*)::integer as frequency from public.mp_answers
      where room_id=r.id and round=r.round group by choice),
    total as (select coalesce(sum(frequency),0)::integer as valid from counts)
    update public.mp_answers a set points=public.mp_points((q.answers->a.choice->>'weight')::integer,total.valid,c.frequency,r.roster_size)
      from counts c,total,public.mp_rounds q
      where a.room_id=r.id and a.round=r.round and c.choice=a.choice and q.room_id=a.room_id and q.number=a.round;
    if public.enh_enabled(r) then perform public.enh_settle_round(r); end if;
    update public.mp_rounds set closed_at=t where room_id=r.id and number=r.round;
    update public.mp_rooms set phase='reveal',deadline=t+interval '8 seconds',version=version+1 where id=r.id returning * into r;
  elsif r.phase='reveal' then
    if r.round=(r.settings->>'rounds')::integer then
      perform public.mp_finish(r,t);
      if public.enh_enabled(r) then
        update public.mp_members set enh_energy=0 where room_id=r.id and enh_energy is not null;
      end if;
      update public.mp_rooms set phase='results',deadline=null,expires_at=t+interval '30 minutes',version=version+1 where id=r.id returning * into r;
    else
      update public.mp_rooms set phase='countdown',round=round+1,deadline=t+interval '3 seconds',version=version+1
        where id=r.id returning * into r;
    end if;
  end if;
  return r;
end;
$$;

create or replace function public.mp_view(r public.mp_rooms,p_actor uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id',r.id,'code',r.code,'version',r.version,'phase',r.phase,'round',r.round,'settings',r.settings,
    'serverTime',clock_timestamp(),'deadline',r.deadline,'me',me.id,
    'host',(select id from public.mp_members where room_id=r.id and actor=r.host),
    'question',case when r.phase in ('question','reveal')
      then (select prompt from public.mp_rounds where room_id=r.id and number=r.round) end,
    'xp',coalesce((select xp from public.mp_player_results where room_id=r.id and user_id=p_actor),0),
    'members',coalesce((
      select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'guest',m.guest,'ready',m.ready,
        'connected',not m.departed and m.seen_at>statement_timestamp()-interval '22 seconds',
        'spectator',m.spectator,'submitted',exists(select 1 from public.mp_answers a where a.room_id=r.id and a.round=r.round and a.player=m.id),
        'score',coalesce(s.score,0),'place',coalesce(s.place,0)) order by s.place nulls last,m.joined_at,m.id)
      from public.mp_members m left join public.mp_standings(r.id) s on s.player=m.id
      where m.room_id=r.id and not m.removed and (not m.departed or m.playing)), '[]'::jsonb),
    'results',coalesce((
      select jsonb_agg(jsonb_build_object('round',q.number,'question',q.prompt,
        'distribution',coalesce((select jsonb_agg(jsonb_build_object('answer',q.answers->dist.choice->>'label','count',dist.n) order by dist.n desc,dist.choice)
          from (select choice,count(*) as n from public.mp_answers where room_id=r.id and round=q.number group by choice) dist),'[]'::jsonb),
        'scores',coalesce(case when public.enh_enabled(r) then (
          select jsonb_agg(jsonb_build_object('id',s.player,'answer',q.answers->a.choice->>'label',
            'points',s.rarity+s.ability+s.streak) order by s.player)
          from public.enh_round_scores s left join public.mp_answers a
            on a.room_id=s.room_id and a.round=s.round and a.player=s.player
          where s.room_id=r.id and s.round=q.number
        ) else (
          select jsonb_agg(jsonb_build_object('id',a.player,'answer',q.answers->a.choice->>'label','points',a.points) order by a.player)
          from public.mp_answers a where a.room_id=r.id and a.round=q.number
        ) end,'[]'::jsonb)) order by q.number)
      from public.mp_rounds q where q.room_id=r.id and q.closed_at is not null),'[]'::jsonb)
  )||case when public.enh_enabled(r) then jsonb_build_object('enhanced',public.enh_view(r,me)) else '{}'::jsonb end
    from public.mp_members me where me.room_id=r.id and me.actor=p_actor and not me.removed and not me.departed;
$$;

create or replace function public.mp_action_private(p_actor uuid,p_guest boolean,p_action text,p_room uuid,p_data jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare r public.mp_rooms%rowtype; me public.mp_members%rowtype; t timestamptz; next_host uuid;
  count_seats integer; choice integer; q public.mp_rounds%rowtype; notice text; was_connected boolean;
begin
  if p_action='join' then
    select * into r from public.mp_rooms where code=p_data->>'code' for update;
  else
    select * into r from public.mp_rooms where id=p_room for update;
  end if;
  t:=clock_timestamp();
  if r.id is null or r.expires_at<=t then return jsonb_build_object('error','room_unavailable'); end if;
  select * into me from public.mp_members where room_id=r.id and actor=p_actor;
  if me.removed then return jsonb_build_object('error','room_unavailable'); end if;

  if p_action='join' and (me.id is null or me.departed) then
    if (p_guest and not (r.settings->>'guests')::boolean) or r.phase='results' then
      return jsonb_build_object('error','room_unavailable');
    end if;
    select count(*) into count_seats from public.mp_members where room_id=r.id and not removed and (not departed or playing);
    if (not coalesce(me.playing,false) and count_seats>=(r.settings->>'maxPlayers')::integer)
      or (me.id is null and (select count(*) from public.mp_members where room_id=r.id)>=60) then
      return jsonb_build_object('error','room_unavailable');
    end if;
    insert into public.mp_members as old(room_id,actor,name,guest,spectator,seen_at)
    values(r.id,p_actor,p_data->>'name',p_guest,r.phase<>'lobby',t)
    on conflict(room_id,actor) do update set departed=false,seen_at=excluded.seen_at
    returning * into me;
    update public.mp_rooms set version=version+1 where id=r.id returning * into r;
  elsif me.id is null or me.departed then
    return jsonb_build_object('error','room_unavailable');
  end if;

  was_connected:=me.seen_at>t-interval '22 seconds';
  if me.seen_at<=t-interval '4 seconds' then
    update public.mp_members set seen_at=t where room_id=r.id and actor=p_actor;
    if not was_connected then update public.mp_rooms set version=version+1 where id=r.id returning * into r; end if;
  end if;
  if p_action='leave' then
    update public.mp_members set departed=true,ready=false where room_id=r.id and actor=p_actor;
    update public.mp_rooms set version=version+1 where id=r.id returning * into r;
  end if;

  if not exists(select 1 from public.mp_members where room_id=r.id and actor=r.host
      and not removed and not departed and seen_at>t-interval '22 seconds') then
    select actor into next_host from public.mp_members where room_id=r.id and not removed and not departed
      and not spectator and seen_at>t-interval '22 seconds' order by joined_at,id limit 1;
    if next_host is not null then
      update public.mp_rooms set host=next_host,version=version+1 where id=r.id returning * into r;
    end if;
  end if;
  if p_action='leave' then return jsonb_build_object('left',true); end if;

  r:=public.mp_advance(r,t);
  if p_action in ('settings','remove','start') and (r.host<>p_actor or r.phase<>'lobby') then
    notice:='host_only';
  elsif p_action='settings' then
    if r.version<>(p_data->>'version')::integer then notice:='stale';
    elsif not public.mp_settings_valid(p_data->'settings') or
      public.enh_enabled(r) is distinct from coalesce(p_data->'settings'->'enhanced'='true'::jsonb,false)
      then notice:='invalid_settings';
    elsif (select count(*) from public.mp_members where room_id=r.id and not removed and not departed)>(p_data->'settings'->>'maxPlayers')::integer
       or (not (p_data->'settings'->>'guests')::boolean and exists(select 1 from public.mp_members where room_id=r.id and not removed and not departed and guest)) then
      notice:='settings_conflict';
    else
      update public.mp_members set ready=false where room_id=r.id and not removed;
      update public.mp_rooms set settings=p_data->'settings',version=version+1 where id=r.id returning * into r;
    end if;
  elsif p_action='remove' then
    update public.mp_members set removed=true,departed=true,ready=false where room_id=r.id and id=(p_data->>'target')::uuid and actor<>p_actor and not removed;
    if found then update public.mp_rooms set version=version+1 where id=r.id returning * into r; end if;
  elsif p_action='ready' then
    if r.phase<>'lobby' then notice:='already_started';
    else
      update public.mp_members set ready=(p_data->>'ready')::boolean where room_id=r.id and actor=p_actor and ready is distinct from (p_data->>'ready')::boolean;
      if found then update public.mp_rooms set version=version+1 where id=r.id returning * into r; end if;
    end if;
  elsif p_action='start' then
    select count(*) into count_seats from public.mp_members where room_id=r.id and not removed and not departed;
    if r.version<>(p_data->>'version')::integer then notice:='stale';
    elsif count_seats<2 or exists(select 1 from public.mp_members where room_id=r.id and not removed and not departed
      and (not ready or seen_at<=t-interval '22 seconds')) then notice:='not_ready';
    elsif jsonb_typeof(p_data->'deck') is distinct from 'array' or jsonb_array_length(p_data->'deck')<>(r.settings->>'rounds')::integer then
      notice:='deck_unavailable';
    else
      insert into public.mp_rounds(room_id,number,prompt,lookup,answers)
      select r.id,ord::integer,item->'prompt',item->'lookup',item->'answers'
      from jsonb_array_elements(p_data->'deck') with ordinality as deck(item,ord);
      update public.mp_members m set playing=true,
        enh_loadout=case when public.enh_enabled(r) then public.enh_loadout(m.actor,m.enh_loadout) end
        where room_id=r.id and not removed and not departed;
      update public.mp_rooms set phase='countdown',round=1,roster_size=count_seats,
        deadline=t+interval '3 seconds',version=version+1 where id=r.id returning * into r;
    end if;
  elsif p_action='loadout' then
    if public.enh_enabled(r) and r.phase='lobby' and public.enh_loadout_valid(p_data->'loadout') then
      update public.mp_members set enh_loadout=p_data->'loadout',ready=false where room_id=r.id and id=me.id;
      update public.mp_rooms set version=version+1 where id=r.id returning * into r;
      notice:='loadout_saved';
    else notice:='ability_unavailable'; end if;
  elsif p_action='ability' then
    select * into me from public.mp_members where room_id=r.id and actor=p_actor;
    notice:=public.enh_activate(r,me,p_data);
    select * into r from public.mp_rooms where id=r.id;
  elsif p_action='submit' then
    if not me.playing or r.phase<>'question' or r.round<>(p_data->>'round')::integer or clock_timestamp()>=public.enh_deadline(r,me.id) then notice:='round_closed';
    elsif exists(select 1 from public.mp_answers where room_id=r.id and round=r.round and player=me.id) then notice:='already_submitted';
    elsif not public.mp_gate('answer:'||me.id,8,10) then notice:='slow_down';
    else
      select * into q from public.mp_rounds where room_id=r.id and number=r.round;
      choice:=(q.lookup->>(p_data->>'answer'))::integer;
      if choice is null then notice:='wrong_answer';
      elsif clock_timestamp()>=public.enh_deadline(r,me.id) then notice:='round_closed';
      else
        insert into public.mp_answers(room_id,round,player,choice) values(r.id,r.round,me.id,choice);
        update public.mp_rooms set version=version+1 where id=r.id returning * into r;
        if public.enh_enabled(r) then r:=public.mp_advance(r,clock_timestamp()); end if;
        notice:='accepted';
      end if;
    end if;
  end if;

  return jsonb_build_object('view',public.mp_view(r,p_actor),'notice',notice);
end;
$$;

create or replace function public.mp_action(p_actor uuid,p_guest boolean,p_action text,p_room uuid,p_data jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare r public.mp_rooms%rowtype; packet jsonb; result jsonb; placement_map jsonb; r_status public.rank_matches%rowtype;
begin
  if p_action='join' then
    select * into r from public.mp_rooms where code=p_data->>'code' for update;
    if r.id is null or r.mode<>'private' then
      return jsonb_build_object('error','room_unavailable');
    end if;
    return public.mp_action_private(p_actor,p_guest,p_action,p_room,p_data);
  end if;
  select * into r from public.mp_rooms where id=p_room for update;
  if r.id is null or r.mode='private' then
    return public.mp_action_private(p_actor,p_guest,p_action,p_room,p_data);
  end if;
  if r.expires_at<=clock_timestamp() or not exists(select 1 from public.mp_members
    where room_id=r.id and actor=p_actor and not removed and not departed) then
    return jsonb_build_object('error','room_unavailable');
  end if;
  if p_action not in ('sync','submit','leave') and not (public.enh_enabled(r) and p_action='ability') then
    packet:=public.mp_action_private(p_actor,p_guest,'sync',p_room,'{}');
    packet:=packet||jsonb_build_object('notice','public_locked');
  else
    if p_action='leave' and (r.mode='ranked' or public.enh_enabled(r)) then
      r:=public.mp_advance(r,clock_timestamp());
      if r.phase<>'results' then
        update public.mp_members set abandoned=true where room_id=r.id and actor=p_actor;
      end if;
    end if;
    packet:=public.mp_action_private(p_actor,p_guest,p_action,p_room,p_data);
  end if;
  if packet->'view' is null then return packet; end if;
  result:=((packet->'view')-'host'-'code')||jsonb_build_object('mode',r.mode);
  if r.mode='ranked' and result->>'phase'='results' then
    select * into r_status from public.rank_matches where room_id=r.id;
    select jsonb_object_agg(m.id,rr.place) into placement_map
      from public.rank_results rr join public.mp_members m on m.room_id=rr.room_id and m.actor=rr.user_id where rr.room_id=r.id;
    result:=jsonb_set(result,'{members}',coalesce((
      select jsonb_agg(member||jsonb_build_object('place',coalesce((placement_map->>(member->>'id'))::int,0))
        order by coalesce((placement_map->>(member->>'id'))::int,0),member->>'id')
      from jsonb_array_elements(result->'members') member
    ),'[]'::jsonb));
    result:=result||jsonb_build_object('rating',(
      select jsonb_build_object('before',rr.before,'after',rr.after,'rated',rr.rated,'abandoned',rr.abandoned,
        'reason',r_status.reason,'repeatPairs',r_status.repeat_pairs,'placements',p.rated_matches,
        'placementTarget',(select placement_matches from public.rank_rules where singleton))
      from public.rank_results rr join public.rank_players p on p.user_id=rr.user_id where rr.room_id=r.id and rr.user_id=p_actor));
  end if;
  return jsonb_set(packet,'{view}',result);
end;
$$;

create or replace function public.queue_form(p_mode text,t timestamptz) returns void
language plpgsql set search_path='' as $$
declare rules public.queue_rules%rowtype; anchor record; selected uuid[]; effective int; wanted int; offer_id uuid;
begin
  select * into rules from public.queue_rules where mode=p_mode;
  -- Examine up to 24 anchors so one isolated skill band does not block the queue.
  for anchor in select e.actor,e.joined_at,coalesce(p.rating,1000) as rating
    from public.queue_entries e left join public.rank_players p on p.user_id=e.actor
    where e.mode=p_mode and e.offer is null order by e.joined_at,e.actor limit 24 loop
    effective:=case when anchor.joined_at<=t-interval '60 seconds' then rules.min_players else rules.target_players end;
    wanted:=case when effective=rules.min_players and anchor.joined_at<=t-interval '60 seconds'
      then rules.max_players else rules.target_players end;
    select array_agg(pick.actor) into selected from (
      select e.actor from public.queue_entries e left join public.rank_players p on p.user_id=e.actor
      where e.mode=p_mode and e.offer is null and (p_mode<>'ranked' or
        abs(coalesce(p.rating,1000)-anchor.rating)<=least(500,100+50*floor(extract(epoch from t-anchor.joined_at)/15)))
      order by (e.actor=anchor.actor) desc,e.joined_at,e.actor limit wanted
    ) pick;
    if coalesce(cardinality(selected),0)>=effective then
      insert into public.queue_offers(mode,expires_at,size)
        values(p_mode,t+interval '20 seconds',cardinality(selected)) returning id into offer_id;
      update public.queue_entries set offer=offer_id,accepted=false where actor=any(selected);
      return;
    end if;
  end loop;
end;
$$;

create or replace function public.queue_launch(p_offer public.queue_offers,p_deck jsonb,t timestamptz) returns uuid
language plpgsql set search_path='' as $$
declare r uuid; first_user uuid; invite text; configured_guests boolean; attempt int; rounds int:=case when p_offer.mode='casual-enhanced' then 10 else 7 end;
begin
  if jsonb_typeof(p_deck) is distinct from 'array' or jsonb_array_length(p_deck)<>rounds then return null; end if;
  select actor into first_user from public.queue_entries where offer=p_offer.id order by joined_at,actor limit 1;
  select guests into configured_guests from public.queue_rules where mode=p_offer.mode;
  -- Public room codes are internal, never accepted by the private join endpoint.
  for attempt in 1..10 loop
    select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789',1+floor(random()*32)::int,1),'')
      into invite from generate_series(1,6);
    insert into public.mp_rooms(code,created_by,create_request,host,settings,phase,round,roster_size,deadline,mode)
      values(invite,first_user,p_offer.id,first_user,
        jsonb_build_object('rounds',rounds,'seconds',25,'maxPlayers',p_offer.size,'guests',configured_guests,'filters','{}'::jsonb),
        'countdown',1,p_offer.size,t+interval '5 seconds',p_offer.mode)
      on conflict(code) do nothing returning id into r;
    exit when r is not null;
  end loop;
  if r is null then return null; end if;
  insert into public.mp_members(room_id,actor,name,guest,ready,playing,seen_at,enh_loadout)
    select r,actor,name,guest,true,true,t,enh_loadout from public.queue_entries where offer=p_offer.id;
  insert into public.mp_rounds(room_id,number,prompt,lookup,answers)
    select r,ord::int,item->'prompt',item->'lookup',item->'answers'
    from jsonb_array_elements(p_deck) with ordinality as deck(item,ord);
  update public.queue_offers set room_id=r where id=p_offer.id;
  return r;
end;
$$;

create or replace function public.queue_action(p_actor uuid,p_guest boolean,p_action text,p_data jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare t timestamptz; e public.queue_entries%rowtype; o public.queue_offers%rowtype;
  rules public.queue_rules%rowtype; cooldown timestamptz; player_name text; result_room uuid; notice text;
begin
  -- The advisory lock spans assignment, acceptance, expiry and membership creation.
  perform pg_advisory_xact_lock(560930081);
  t:=clock_timestamp();
  perform public.queue_maintain(t);
  select * into e from public.queue_entries where actor=p_actor;
  if e.offer is not null then select * into o from public.queue_offers where id=e.offer; end if;
  if o.room_id is not null then
    if exists(select 1 from public.mp_members where room_id=o.room_id and actor=p_actor and departed) then
      return jsonb_build_object('state','idle','notice','active_abandoned','serverTime',t);
    end if;
    return jsonb_build_object('state','active','mode',o.mode,'roomId',o.room_id,'serverTime',t);
  end if;

  if p_action='join' and e.actor is null then
    select * into rules from public.queue_rules where mode=p_data->>'mode';
    if rules.mode is null then return jsonb_build_object('state','idle','notice','unavailable'); end if;
    if p_guest then
      if not rules.guests then return jsonb_build_object('state','idle','notice','verified_required'); end if;
      player_name:=p_data->>'name';
    else
      select username into player_name from public.profiles where user_id=p_actor;
      if player_name is null then return jsonb_build_object('state','idle','notice','profile_required'); end if;
    end if;
    if rules.mode='ranked' then
      select until_at into cooldown from public.queue_cooldowns where actor=p_actor and until_at>t;
      if cooldown is not null then return jsonb_build_object('state','idle','notice','cooldown','deadline',cooldown,'serverTime',t); end if;
    end if;
    insert into public.queue_entries(actor,mode,name,guest,joined_at,seen_at,enh_loadout)
      values(p_actor,rules.mode,player_name,p_guest,t,t,case when rules.mode='casual-enhanced' then public.enh_loadout(p_actor,p_data->'loadout') end) returning * into e;
  elsif p_action='cancel' and e.actor is not null then
    if e.ticket::text is distinct from p_data->>'ticket' then
      notice:='search_changed';
    elsif e.offer is not null and e.offer::text is distinct from p_data->>'offer' then
      notice:='offer_changed';
    else
      delete from public.queue_entries where actor=p_actor;
      if o.id is not null then
        update public.queue_entries set offer=null,accepted=false,seen_at=t where offer=o.id;
        delete from public.queue_offers where id=o.id;
      end if;
      return jsonb_build_object('state','idle','serverTime',t);
    end if;
  elsif p_action='accept' then
    if o.id is null or o.id::text is distinct from p_data->>'offer' then
      notice:='offer_expired';
    else
      update public.queue_entries set accepted=true,seen_at=t where actor=p_actor;
      if (select count(*) from public.queue_entries where offer=o.id and accepted)=o.size then
        if o.mode<>'ranked' or p_data->>'bank'='wiki' then
          result_room:=public.queue_launch(o,case when o.mode='casual-enhanced' then p_data->'enhDeck' else p_data->'deck' end,t);
        end if;
        if result_room is not null then
          return jsonb_build_object('state','active','mode',o.mode,'roomId',result_room,'serverTime',t);
        end if;
        notice:='question_bank';
      end if;
    end if;
  end if;

  if e.actor is null then return jsonb_build_object('state','idle','notice',notice,'serverTime',t); end if;
  if e.offer is null then
    if e.seen_at<t-interval '4 seconds' then update public.queue_entries set seen_at=t where actor=p_actor; end if;
    perform public.queue_form(e.mode,t);
  end if;
  select * into e from public.queue_entries where actor=p_actor;
  if e.offer is not null then
    select * into o from public.queue_offers where id=e.offer;
    return jsonb_build_object('state','offered','mode',e.mode,'ticket',e.ticket,'offer',o.id,'ready',e.accepted,
      'deadline',o.expires_at,'serverTime',t,'joinedAt',e.joined_at,'notice',notice);
  end if;
  return jsonb_build_object('state','searching','mode',e.mode,'ticket',e.ticket,'serverTime',t,'joinedAt',e.joined_at,'notice',notice);
end;
$$;

create function public.enh_solo(p_actor uuid,p_guest boolean,p_code text,p_request uuid,p_loadout jsonb,p_deck jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare r public.mp_rooms%rowtype;
begin
  if not public.enh_loadout_valid(p_loadout) or jsonb_typeof(p_deck) is distinct from 'array'
     or jsonb_array_length(p_deck)<>10 then return jsonb_build_object('error','invalid_settings'); end if;
  insert into public.mp_rooms(code,created_by,create_request,host,settings,phase,round,roster_size,deadline,mode)
    values(p_code,p_actor,p_request,p_actor,'{"rounds":10,"seconds":25,"maxPlayers":2,"guests":true,"filters":{}}',
      'countdown',1,1,clock_timestamp()+interval '3 seconds','solo-enhanced')
    on conflict(created_by,create_request) do nothing returning * into r;
  if found then
    insert into public.mp_members(room_id,actor,name,guest,ready,playing,enh_loadout)
      values(r.id,p_actor,'You',p_guest,true,true,p_loadout);
    insert into public.mp_rounds(room_id,number,prompt,lookup,answers)
      select r.id,ord::int,item->'prompt',item->'lookup',item->'answers'
      from jsonb_array_elements(p_deck) with ordinality as d(item,ord);
  else
    select * into r from public.mp_rooms where created_by=p_actor and create_request=p_request;
    if r.mode<>'solo-enhanced' or r.expires_at<=clock_timestamp() then return jsonb_build_object('error','room_unavailable'); end if;
  end if;
  return jsonb_build_object('view',((public.mp_view(r,p_actor)-'host'-'code')||jsonb_build_object('mode',r.mode)));
end;
$$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and left(p.proname,4)='enh_'
  loop
    execute format('revoke all on function %s from public, anon, authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end;
$$;
commit;
