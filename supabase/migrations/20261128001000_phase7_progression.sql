begin;

-- These are settlement receipts, never client-reported events.
create table public.p7_game_events (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  event_key text not null,
  mode text not null check (mode in ('classic','private','casual','ranked','enhanced','daily')),
  completed_at timestamptz not null,
  facts jsonb not null,
  primary key (user_id,event_key)
);
create index p7_game_history on public.p7_game_events(user_id,completed_at desc,event_key);

create table public.p7_daily_xp_budget (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  day date not null,
  games integer not null check (games between 1 and 6),
  primary key (user_id,day)
);

create table public.p7_opponent_groups (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  opponents_hash text not null,
  day date not null,
  primary key (user_id,day,opponents_hash)
);

-- A player can reconnect to the room after leaving it. Only intentional
-- departures are recorded here, independently of the room's reconnect flag.
create table public.p7_room_exits (
  room_id uuid not null,
  player uuid not null,
  primary key(room_id,player),
  foreign key(room_id,player) references public.mp_members(room_id,id) on delete cascade
);
alter table public.mp_rooms add column p7_settled_at timestamptz;
alter table public.mp_answers add column p7_submitted_at timestamptz;
alter table public.mp_answers alter column p7_submitted_at set default clock_timestamp();

do $$
declare t text;
begin
  foreach t in array array['p7_game_events','p7_daily_xp_budget','p7_opponent_groups','p7_room_exits'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select,insert,update,delete on public.%I to service_role',t);
  end loop;
end;
$$;

create function public.p7_record_game(
  p_user uuid,p_event_key text,p_mode text,p_at timestamptz,p_data jsonb
) returns void language plpgsql set search_path='' as $$
declare
  correct int := (p_data->>'correct')::int;
  rounds int := (p_data->>'rounds')::int;
  utc_day date := (p_at at time zone 'UTC')::date;
  qualifies boolean := correct >= greatest(3,(rounds+1)/2);
begin
  if not coalesce(qualifies,false) and p_mode <> 'daily' then return; end if;
  if not exists (select 1 from public.profiles where user_id=p_user) then return; end if;

  -- Establish season lock order before acquiring Phase 7 player and reward rows.
  perform public.season_maintain(p_at);
  insert into public.p7_game_events values (p_user,p_event_key,p_mode,p_at,p_data)
    on conflict do nothing;
  if not found then return; end if;

  if qualifies and exists (select 1 from public.season_periods
      where status='active' and p_at>=starts_at and p_at<ends_at) then
    insert into public.p7_daily_xp_budget as budget values (p_user,utc_day,1)
      on conflict (user_id,day) do update set games=budget.games+1 where budget.games<6;
    if found then
      perform public.season_add_xp(p_user,p_at,p_event_key,30);
    end if;
  end if;

  perform public.mission_record(p_user,p_mode,p_at,p_data);
  perform public.p7_check_achievements(p_user);
end;
$$;

create function public.p7_record_classic(
  p_user uuid,p_id uuid,p_score int,p_correct int,p_incorrect int,p_difficulty text,
  p_categories jsonb,p_completed_at timestamptz,p_duration_ms int,p_xp int,p_rare int,p_streak int
) returns text[] language plpgsql set search_path='' as $$
declare category_counts jsonb; accepted_at timestamptz;
begin
  accepted_at:=public.season_begin_settlement();
  if public.record_classic(p_user,p_id,p_score,p_correct,p_incorrect,p_difficulty,p_categories,p_completed_at,p_duration_ms,p_xp) then
    select coalesce(jsonb_object_agg(key,value->'correct'),'{}'::jsonb) into category_counts
    from jsonb_each(p_categories);
    perform public.p7_record_game(p_user,'classic:'||p_id,'classic',accepted_at,
      jsonb_build_object('score',p_score,'correct',p_correct,'rounds',7,'rare',p_rare,
        'streak',p_streak,'categories',category_counts,'abilities',0));
  end if;
  return array(select key from public.player_achievements where match_id=p_id and user_id=p_user order by key);
end;
$$;

-- Acquire the season gate before mode settlements can lock profile, rating, or
-- cosmetic rows. The original settlement remains the authority for each mode.
alter function public.mp_finish(public.mp_rooms,timestamptz) rename to mp_finish_gameplay;
create function public.mp_finish(r public.mp_rooms,t timestamptz)
returns void language plpgsql set search_path='' as $$
declare accepted_at timestamptz;
begin
  accepted_at:=public.season_begin_settlement();
  update public.mp_rooms set p7_settled_at=accepted_at where id=r.id;
  perform public.mp_finish_gameplay(r,accepted_at);
end;
$$;
revoke all on function public.mp_finish(public.mp_rooms,timestamptz) from public,anon,authenticated;
grant execute on function public.mp_finish(public.mp_rooms,timestamptz) to service_role;

create function public.p7_track_room_exit()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.playing and not old.departed and new.departed and exists (
    select 1 from public.mp_rooms where id=new.room_id and phase<>'results'
  ) then
    insert into public.p7_room_exits values(new.room_id,new.id) on conflict do nothing;
  end if;
  return new;
end;
$$;
create trigger p7_track_room_exit after update of departed on public.mp_members
  for each row execute function public.p7_track_room_exit();

create function public.p7_settle_room()
returns trigger language plpgsql set search_path='' as $$
declare
  completed timestamptz := new.p7_settled_at;
  minimum_correct int := greatest(3,(new.round+1)/2);
  enhanced boolean := public.enh_enabled(new);
  verified_players uuid[];
  item record;
  mode text := case when enhanced then 'enhanced' else new.mode end;
  facts jsonb;
  group_hash text;
begin
  -- Queue cleanup can mark a deserted room as a result without closing its rounds.
  if completed is null or new.round<>(new.settings->>'rounds')::int or (
    select count(*) from public.mp_rounds where room_id=new.id and closed_at is not null
  )<>new.round then return new; end if;

  if new.mode='ranked' then
    select r.completed_at into completed from public.rank_matches r
      where r.room_id=new.id and r.reason='rated' and cardinality(r.flags)=0;
    if not found then return new; end if;
  elsif not exists (select 1 from public.mp_members m
    where m.room_id=new.id and m.playing and not m.departed and m.seen_at>completed-interval '45 seconds') then
    return new;
  end if;

  select array_agg(m.actor order by m.actor) into verified_players
  from public.mp_standings(new.id) s
    join public.mp_members m on m.room_id=new.id and m.id=s.player
    join public.profiles p on p.user_id=m.actor
    left join public.player_totals c on c.user_id=m.actor
    left join public.rank_results r on r.room_id=new.id and r.user_id=m.actor
  where s.correct>=minimum_correct and not m.guest and not m.departed and not m.abandoned
    and not exists (select 1 from public.p7_room_exits e where e.room_id=m.room_id and e.player=m.id)
    and (m.seen_at>completed-interval '30 seconds' or exists (
      select 1 from public.mp_answers a where a.room_id=m.room_id and a.player=m.id and a.round>=new.round-1
    ))
    and (new.mode='solo-enhanced'
      or (new.mode='ranked' and r.rated and not r.abandoned)
      or (new.mode<>'ranked' and c.eligible_matches>=5));
  if coalesce(cardinality(verified_players),0) <
    (case when new.mode='solo-enhanced' then 1 when new.mode='ranked' then 2 else 3 end)
  then return new; end if;

  perform public.season_maintain(completed);
  for item in
    select m.actor,m.id,s.score,s.correct from public.mp_standings(new.id) s
      join public.mp_members m on m.room_id=new.id and m.id=s.player
    where m.actor=any(verified_players) order by m.actor
  loop
    if new.mode not in ('solo-enhanced','ranked') then
      group_hash := md5(array_remove(verified_players,item.actor)::text);
      insert into public.p7_opponent_groups values(item.actor,group_hash,(completed at time zone 'UTC')::date)
        on conflict do nothing;
      if not found then continue; end if;
    end if;

    with valid as (
      select a.round,q.prompt->>'category' as category,(q.answers->a.choice->>'weight')::int as weight,
        a.round-row_number() over(order by a.round) as run
      from public.mp_answers a join public.mp_rounds q on q.room_id=a.room_id and q.number=a.round
      where a.room_id=new.id and a.player=item.id and a.points>0
    ), groups as (
      select category,count(*) as correct from valid where category is not null group by category
    ), runs as (
      select count(*) as length from valid group by run
    )
    select jsonb_build_object('score',item.score,'correct',item.correct,'rounds',new.round,
      'rare',(select count(*) from valid where weight<=15),
      'streak',coalesce((select max(length) from runs),0),
      'categories',coalesce((select jsonb_object_agg(category,correct) from groups),'{}'::jsonb),
      'abilities',case when enhanced then (
        select count(*) from public.enh_activations a
          join public.enh_round_scores s on s.room_id=a.room_id and s.round=a.round and s.player=a.player
          join public.mp_members m on m.room_id=a.room_id and m.id=a.player
        where a.room_id=new.id and a.player=item.id and (
          (a.ability='inspire' and a.hint is not null and s.rarity>0)
          or (a.ability='haste' and s.rarity>0
            and (new.enh_balance->'abilities'->'haste'->>'power')::int>0 and exists (
              select 1 from public.mp_answers submitted where submitted.room_id=a.room_id
                and submitted.round=a.round and submitted.player=a.player
                and submitted.p7_submitted_at>=a.deadline-make_interval(
                  secs=>(new.enh_balance->'abilities'->'haste'->>'power')::int
                )
            ))
          or (a.ability in ('focus','shield','mark') and s.ability>0)
          or (a.ability='conversion' and m.enh_conversion>0)
        )
      ) else 0 end
    ) into facts;
    perform public.p7_record_game(item.actor,'room:'||new.id,mode,completed,facts);
  end loop;
  return new;
end;
$$;
create trigger p7_settle_room after update of phase on public.mp_rooms
  for each row when (old.phase is distinct from new.phase and new.phase='results')
  execute function public.p7_settle_room();

create function public.p7_cosmetic_achievement()
returns trigger language plpgsql set search_path='' as $$
begin
  perform public.p7_check_achievements(new.user_id);
  return new;
end;
$$;
create trigger p7_cosmetic_achievement after insert on public.cos_ownership
  for each row execute function public.p7_cosmetic_achievement();

select public.p7_check_achievements(user_id)
  from (select distinct user_id from public.cos_ownership where source<>'profile') as earned;

revoke all on function public.p7_record_game(uuid,text,text,timestamptz,jsonb),
  public.p7_record_classic(uuid,uuid,integer,integer,integer,text,jsonb,timestamptz,integer,integer,integer,integer),
  public.p7_track_room_exit(),public.p7_settle_room(),public.p7_cosmetic_achievement() from public,anon,authenticated;
grant execute on function public.p7_record_game(uuid,text,text,timestamptz,jsonb),
  public.p7_record_classic(uuid,uuid,integer,integer,integer,text,jsonb,timestamptz,integer,integer,integer,integer),
  public.p7_track_room_exit(),public.p7_settle_room(),public.p7_cosmetic_achievement() to service_role;

commit;
