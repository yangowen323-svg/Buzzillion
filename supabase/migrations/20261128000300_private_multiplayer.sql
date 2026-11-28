begin;

create table public.mp_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  created_by uuid not null,
  create_request uuid not null,
  host uuid not null,
  settings jsonb not null,
  phase text not null default 'lobby' check (phase in ('lobby','countdown','question','reveal','results')),
  version integer not null default 1,
  round integer not null default 0,
  roster_size integer not null default 0,
  deadline timestamptz,
  expires_at timestamptz not null default (now() + interval '2 hours'),
  unique(created_by,create_request)
);
create index mp_room_expiry on public.mp_rooms(expires_at);

create table public.mp_members (
  room_id uuid not null references public.mp_rooms(id) on delete cascade,
  actor uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (name ~ '^[A-Za-z0-9_ -]{2,20}$'),
  guest boolean not null,
  ready boolean not null default false,
  spectator boolean not null default false,
  playing boolean not null default false,
  departed boolean not null default false,
  removed boolean not null default false,
  joined_at timestamptz not null default clock_timestamp(),
  seen_at timestamptz not null default clock_timestamp(),
  primary key(room_id,actor),
  unique(room_id,id)
);
create index mp_member_actor on public.mp_members(actor);
create table public.mp_rounds (
  room_id uuid not null references public.mp_rooms(id) on delete cascade,
  number integer not null check (number between 1 and 15),
  prompt jsonb not null,
  lookup jsonb not null,
  answers jsonb not null,
  closed_at timestamptz,
  primary key(room_id,number)
);
create table public.mp_answers (
  room_id uuid not null,
  round integer not null,
  player uuid not null,
  choice integer not null,
  points integer not null default 0 check (points between 0 and 100),
  primary key(room_id,round,player),
  foreign key(room_id,round) references public.mp_rounds(room_id,number) on delete cascade,
  foreign key(room_id,player) references public.mp_members(room_id,id) on delete cascade
);
create index mp_answers_by_player on public.mp_answers(room_id,player);
create table public.mp_signals (
  room_id uuid primary key references public.mp_rooms(id) on delete cascade,
  version integer not null
);
create table public.mp_rates (key text primary key, hits integer not null, ends_at timestamptz not null);

-- Durable account summaries survive expiration of ephemeral room and question records.
create table public.mp_player_results (
  room_id uuid not null,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  completed_at timestamptz not null,
  score integer not null,
  correct integer not null,
  rounds integer not null,
  place integer not null,
  xp integer not null check (xp between 0 and 30),
  primary key(room_id,user_id)
);
create index mp_player_results_history on public.mp_player_results(user_id,completed_at desc);
create table public.mp_player_stats (
  user_id uuid primary key references public.profiles(user_id) on delete cascade,
  matches integer not null,
  best integer not null,
  total_score bigint not null,
  correct bigint not null,
  rounds bigint not null,
  xp bigint not null
);
create table public.mp_xp_days (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  utc_day date not null,
  primary key(user_id,utc_day)
);

do $$
declare t text;
begin
  foreach t in array array['mp_rooms','mp_members','mp_rounds','mp_answers','mp_signals','mp_rates','mp_player_results','mp_player_stats','mp_xp_days'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end;
$$;

-- Realtime publishes only invalidations. The Auth subject, not a supplied user ID,
-- decides whether the subscriber can see a signal.
create function public.mp_can_watch(p_room uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.mp_members m join public.mp_rooms r on r.id=m.room_id
    where m.room_id=p_room and m.actor=(select auth.uid()) and not m.removed and not m.departed and r.expires_at>now());
$$;
revoke all on function public.mp_can_watch(uuid) from public, anon, authenticated;
grant execute on function public.mp_can_watch(uuid) to authenticated, service_role;
create policy mp_watch_signal on public.mp_signals for select to authenticated using (public.mp_can_watch(room_id));
grant select on public.mp_signals to authenticated;

create policy mp_read_own_stats on public.mp_player_stats for select to authenticated using ((select auth.uid())=user_id);
create policy mp_read_own_results on public.mp_player_results for select to authenticated using ((select auth.uid())=user_id);
grant select on public.mp_player_stats, public.mp_player_results to authenticated;

do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.mp_signals;
  end if;
end;
$$;

create function public.mp_signal() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op='INSERT' or new.version is distinct from old.version then
    insert into public.mp_signals(room_id,version) values(new.id,new.version)
    on conflict(room_id) do update set version=excluded.version;
  end if;
  return new;
end;
$$;
create trigger mp_room_signal after insert or update on public.mp_rooms for each row execute function public.mp_signal();

create function public.mp_gate(p_key text,p_max integer,p_seconds integer) returns boolean
language plpgsql set search_path = '' as $$
declare t timestamptz := clock_timestamp();
begin
  insert into public.mp_rates as old(key,hits,ends_at) values(p_key,1,t+make_interval(secs=>p_seconds))
  on conflict(key) do update
    set hits=case when old.ends_at<=t then 1 else old.hits+1 end,
        ends_at=case when old.ends_at<=t then excluded.ends_at else old.ends_at end
    where old.ends_at<=t or old.hits<p_max;
  return found;
end;
$$;

create function public.mp_cleanup() returns integer language plpgsql set search_path = '' as $$
declare removed_count integer;
begin
  delete from public.mp_rooms where id in (
    select id from public.mp_rooms where expires_at<=clock_timestamp() order by expires_at limit 100 for update skip locked
  );
  get diagnostics removed_count = row_count;
  delete from public.mp_rates where key in (
    select key from public.mp_rates where ends_at<=clock_timestamp() order by ends_at limit 1000 for update skip locked
  );
  return removed_count;
end;
$$;

create function public.mp_settings_valid(v jsonb) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
    jsonb_typeof(v)='object' and v->'rounds' in ('5','7','10','15')
      and v->'seconds' in ('15','25','30','45')
      and v->>'maxPlayers' ~ '^(?:[2-9]|1[0-2])$' and jsonb_typeof(v->'maxPlayers')='number'
      and jsonb_typeof(v->'guests')='boolean' and jsonb_typeof(v->'filters')='object'
      and (not ((v->'filters') ? 'category') or v->'filters'->>'category' in
        ('Bees','Fields','Equipment','Items','Mobs and bosses','NPCs','Quests','Amulets','Stickers','Game mechanics'))
      and (not ((v->'filters') ? 'difficulty') or v->'filters'->>'difficulty' in
        ('Beginner','Intermediate','Advanced','Expert','Endgame')),
    false);
$$;

create function public.mp_points(weight integer, valid integer, frequency integer, roster integer) returns integer
language sql immutable strict set search_path = '' as $$
  select 40 + (20 * (101 - weight)) / 100 + (40 * (valid - frequency)) / (greatest(4,roster) - 1);
$$;

create function public.mp_standings(p_room uuid)
returns table(player uuid, score integer, correct integer, place integer)
language sql stable set search_path = '' as $$
  with totals as (
    select m.id,coalesce(sum(a.points),0)::integer as score,count(a.choice)::integer as correct
    from public.mp_members m left join public.mp_answers a on a.room_id=m.room_id and a.player=m.id and a.points>0
    where m.room_id=p_room and m.playing and not m.removed
    group by m.id
  )
  select id,score,correct,rank() over(order by score desc)::integer from totals;
$$;

create function public.mp_finish(r public.mp_rooms,t timestamptz) returns void language plpgsql set search_path = '' as $$
declare item record; reward integer; qualified integer;
begin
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

-- The caller holds the room row lock. A returning client can advance an
-- expired phase without a background worker or an in-memory game timer.
create function public.mp_advance(r public.mp_rooms,t timestamptz) returns public.mp_rooms
language plpgsql set search_path = '' as $$
begin
  if r.deadline is null or t<r.deadline then return r; end if;
  if r.phase='countdown' then
    update public.mp_rooms set phase='question',deadline=t+make_interval(secs=>(r.settings->>'seconds')::integer),version=version+1
      where id=r.id returning * into r;
  elsif r.phase='question' then
    with counts as (select choice,count(*)::integer as frequency from public.mp_answers
      where room_id=r.id and round=r.round group by choice),
    total as (select coalesce(sum(frequency),0)::integer as valid from counts)
    update public.mp_answers a set points=public.mp_points((q.answers->a.choice->>'weight')::integer,total.valid,c.frequency,r.roster_size)
      from counts c,total,public.mp_rounds q
      where a.room_id=r.id and a.round=r.round and c.choice=a.choice and q.room_id=a.room_id and q.number=a.round;
    update public.mp_rounds set closed_at=t where room_id=r.id and number=r.round;
    update public.mp_rooms set phase='reveal',deadline=t+interval '8 seconds',version=version+1 where id=r.id returning * into r;
  elsif r.phase='reveal' then
    if r.round=(r.settings->>'rounds')::integer then
      perform public.mp_finish(r,t);
      update public.mp_rooms set phase='results',deadline=null,expires_at=t+interval '30 minutes',version=version+1 where id=r.id returning * into r;
    else
      update public.mp_rooms set phase='countdown',round=round+1,deadline=t+interval '3 seconds',version=version+1
        where id=r.id returning * into r;
    end if;
  end if;
  return r;
end;
$$;

create function public.mp_view(r public.mp_rooms,p_actor uuid) returns jsonb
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
        'scores',coalesce((select jsonb_agg(jsonb_build_object('id',a.player,'answer',q.answers->a.choice->>'label','points',a.points) order by a.player)
          from public.mp_answers a where a.room_id=r.id and a.round=q.number),'[]'::jsonb)) order by q.number)
      from public.mp_rounds q where q.room_id=r.id and q.closed_at is not null),'[]'::jsonb)
  ) from public.mp_members me where me.room_id=r.id and me.actor=p_actor and not me.removed and not me.departed;
$$;

create function public.mp_create(p_actor uuid,p_guest boolean,p_name text,p_code text,p_request uuid,p_settings jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare r public.mp_rooms%rowtype; inserted boolean;
begin
  if not public.mp_settings_valid(p_settings) or (p_guest and not (p_settings->>'guests')::boolean) then
    return jsonb_build_object('error','invalid_settings');
  end if;
  insert into public.mp_rooms(code,created_by,create_request,host,settings)
  values(p_code,p_actor,p_request,p_actor,p_settings) on conflict(created_by,create_request) do nothing returning * into r;
  inserted:=found;
  if inserted then
    insert into public.mp_members(room_id,actor,name,guest) values(r.id,p_actor,p_name,p_guest);
  else
    select * into r from public.mp_rooms where created_by=p_actor and create_request=p_request;
    if r.expires_at<=clock_timestamp() then return jsonb_build_object('error','room_unavailable'); end if;
  end if;
  return jsonb_build_object('view',public.mp_view(r,p_actor));
end;
$$;

create function public.mp_action(p_actor uuid,p_guest boolean,p_action text,p_room uuid,p_data jsonb)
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
    elsif not public.mp_settings_valid(p_data->'settings') then notice:='invalid_settings';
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
      update public.mp_members set playing=true where room_id=r.id and not removed and not departed;
      update public.mp_rooms set phase='countdown',round=1,roster_size=count_seats,
        deadline=t+interval '3 seconds',version=version+1 where id=r.id returning * into r;
    end if;
  elsif p_action='submit' then
    if not me.playing or r.phase<>'question' or r.round<>(p_data->>'round')::integer or clock_timestamp()>=r.deadline then notice:='round_closed';
    elsif exists(select 1 from public.mp_answers where room_id=r.id and round=r.round and player=me.id) then notice:='already_submitted';
    elsif not public.mp_gate('answer:'||me.id,8,10) then notice:='slow_down';
    else
      select * into q from public.mp_rounds where room_id=r.id and number=r.round;
      choice:=(q.lookup->>(p_data->>'answer'))::integer;
      if choice is null then notice:='wrong_answer';
      elsif clock_timestamp()>=r.deadline then notice:='round_closed';
      else
        insert into public.mp_answers(room_id,round,player,choice) values(r.id,r.round,me.id,choice);
        update public.mp_rooms set version=version+1 where id=r.id returning * into r;
        notice:='accepted';
      end if;
    end if;
  end if;

  return jsonb_build_object('view',public.mp_view(r,p_actor),'notice',notice);
end;
$$;

-- All mutators and private views stay inaccessible to public PostgREST roles.
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and left(p.proname,3)='mp_' and p.proname<>'mp_can_watch'
  loop
    execute format('revoke all on function %s from public, anon, authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end;
$$;
commit;
