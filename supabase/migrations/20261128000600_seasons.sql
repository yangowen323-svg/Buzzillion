begin;

create table public.season_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table public.season_audit (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  action text not null,
  details jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create table public.season_periods (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 3 and 80 and name=btrim(name)),
  status text not null default 'upcoming' check (status in ('upcoming','active','completed')),
  duration_days int not null default 60 check (duration_days between 1 and 365),
  max_level int not null default 50 check (max_level between 1 and 100),
  reset_percent int not null default 0 check (reset_percent between 0 and 100),
  starts_at timestamptz,
  ends_at timestamptz,
  activated_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check ((starts_at is null and ends_at is null) or
    (starts_at is not null and ends_at is not null and isfinite(starts_at) and isfinite(ends_at) and
      ends_at > starts_at and ends_at <= starts_at+interval '8760 hours')),
  check (status='upcoming' and activated_at is null and completed_at is null or
    status='active' and starts_at is not null and activated_at is not null and completed_at is null or
    status='completed' and starts_at is not null and activated_at is not null and completed_at is not null),
  exclude using gist (tstzrange(starts_at,ends_at,'[)') with &&) where (starts_at is not null)
);
create unique index season_one_active on public.season_periods(status) where status='active';
create unique index season_unique_name on public.season_periods(lower(name));
create index season_status_dates on public.season_periods(status,starts_at,ends_at);
create index season_archive_order on public.season_periods(ends_at desc,id) where status='completed';

create table public.season_rewards (
  season_id uuid not null references public.season_periods(id) on delete cascade,
  level int not null check (level between 1 and 100),
  cosmetic text not null check (cosmetic ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  primary key(season_id,level)
);
create table public.season_progress (
  season_id uuid not null references public.season_periods(id) on delete cascade,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  xp bigint not null check (xp >= 0),
  level int not null check (level between 0 and 100),
  primary key(season_id,user_id)
);
create index season_progress_user on public.season_progress(user_id);
create index season_progress_board on public.season_progress(season_id,xp desc,user_id);
create table public.season_xp_events (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  event_key text not null check (char_length(event_key) between 1 and 256),
  season_id uuid not null references public.season_periods(id) on delete cascade,
  occurred_at timestamptz not null,
  xp int not null check (xp > 0),
  primary key(user_id,event_key)
);
create index season_xp_event_period on public.season_xp_events(season_id);
create index season_xp_event_recent on public.season_xp_events(occurred_at desc,user_id,event_key);
create table public.season_reward_grants (
  season_id uuid not null,
  user_id uuid not null,
  level int not null,
  earned_at timestamptz not null,
  primary key(season_id,user_id,level),
  foreign key(season_id,user_id) references public.season_progress(season_id,user_id) on delete cascade,
  foreign key(season_id,level) references public.season_rewards(season_id,level)
);
create index season_reward_grants_recent on public.season_reward_grants(earned_at desc,user_id,level);

create table public.season_xp_archive (
  season_id uuid not null references public.season_periods(id) on delete cascade,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  xp bigint not null,
  level int not null,
  rank bigint,
  primary key(season_id,user_id)
);
create index season_xp_archive_user on public.season_xp_archive(user_id);
create index season_xp_archive_board on public.season_xp_archive(season_id,rank,user_id) where rank is not null;
create table public.season_rank_archive (
  season_id uuid not null references public.season_periods(id) on delete cascade,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  rating int not null,
  matches bigint not null,
  wins bigint not null,
  rank bigint,
  primary key(season_id,user_id)
);
create index season_rank_archive_user on public.season_rank_archive(user_id);
create index season_rank_archive_board on public.season_rank_archive(season_id,rank,user_id) where rank is not null;
create index rank_results_season_window on public.rank_results(completed_at,user_id) where rated and not abandoned;

with first_season as (
  insert into public.season_periods(name) values ('The First Bloom') returning id
), collections as (
  select * from unnest(array['first-bloom','golden-hive','crimson-swarm','diamond-hive',
    'gummy-glow','neon-pollen','royal-keeper']) with ordinality as c(collection,ordinal)
), slots as (
  select * from unnest(array['avatar','frame','banner','title','theme','reveal','rank']) with ordinality as s(slot,ordinal)
)
insert into public.season_rewards(season_id,level,cosmetic)
select id,(collections.ordinal-1)*7+slots.ordinal,collection||'-'||slot
from first_season cross join collections cross join slots
union all select id,50,'first-bloom-crown' from first_season;

create function public.season_audit_write(p_user uuid,p_action text,p_details jsonb) returns void
language plpgsql security invoker set search_path='' as $$
begin
  if not exists(select 1 from public.season_admins where user_id=p_user) then
    raise exception 'Season administrator required' using errcode='42501';
  end if;
  if p_action is null or p_action !~ '^[a-z][a-z0-9_.]{0,79}$' or jsonb_typeof(p_details) is distinct from 'object' then
    raise exception 'Invalid season audit entry' using errcode='22023';
  end if;
  insert into public.season_audit(user_id,action,details) values(p_user,p_action,p_details);
end;
$$;

create function public.season_rated_players(p_starts timestamptz,p_ends timestamptz)
returns table(user_id uuid,rating int,matches bigint,wins bigint) language sql stable security invoker set search_path='' as $$
  select r.user_id,p.rating,count(*),count(*) filter (where r.place=1)
  from public.rank_results r join public.rank_players p on p.user_id=r.user_id
  where r.rated and not r.abandoned and r.completed_at>=p_starts and r.completed_at<p_ends
  group by r.user_id,p.rating;
$$;

create function public.season_maintain(p_at timestamptz) returns void
language plpgsql security invoker set search_path='' as $$
declare season public.season_periods%rowtype;
begin
  if p_at is null or not isfinite(p_at) then return; end if;
  -- Ranked settlements take this lock before creating or changing rank-player rows.
  -- XP and admin writes take it before changing season state, so every snapshot has one cutoff.
  perform pg_advisory_xact_lock(560930082);
  loop
    select * into season from public.season_periods where status='active';
    if found then
      if season.ends_at>p_at then return; end if;
      insert into public.season_xp_archive(season_id,user_id,xp,level,rank)
      select season.id,s.user_id,s.xp,s.level,case when p.visibility='public' then
        rank() over(partition by (p.visibility='public') order by s.xp desc) end
      from public.season_progress s join public.profiles p on p.user_id=s.user_id
      where s.season_id=season.id;
      insert into public.season_rank_archive(season_id,user_id,rating,matches,wins,rank)
      select season.id,s.user_id,s.rating,s.matches,s.wins,case when p.visibility='public' then
        rank() over(partition by (p.visibility='public') order by s.rating desc) end
      from public.season_rated_players(season.starts_at,season.ends_at) s
      join public.profiles p on p.user_id=s.user_id;
      update public.season_periods set status='completed',completed_at=season.ends_at where id=season.id;
    end if;

    select * into season from public.season_periods where status='upcoming' and starts_at<=p_at order by starts_at limit 1;
    if not found then return; end if;
    if season.reset_percent>0 then
      update public.rank_players set rating=least(peak,round(1000+(rating::numeric-1000)*(100-season.reset_percent)/100)::int)
      where rating<>1000;
    end if;
    update public.season_periods set status='active',activated_at=season.starts_at where id=season.id;
  end loop;
end;
$$;

-- Obtain the cutover lock before reading the time used for a settlement.
-- A settlement that waits for rollover belongs to the period that accepts it.
create function public.season_begin_settlement() returns timestamptz
language plpgsql security invoker set search_path='' as $$
declare accepted_at timestamptz;
begin
  perform pg_advisory_xact_lock(560930082);
  accepted_at:=clock_timestamp();
  perform public.season_maintain(accepted_at);
  return accepted_at;
end;
$$;

create function public.season_maintain_if_due(p_at timestamptz) returns void
language plpgsql security invoker set search_path='' as $$
begin
  if exists(select 1 from public.season_periods where (status='active' and ends_at<=p_at) or
    (status='upcoming' and starts_at<=p_at)) then
    perform public.season_maintain(p_at);
  end if;
end;
$$;

alter function public.queue_maintain(timestamptz) rename to queue_maintain_base;
create function public.queue_maintain(t timestamptz) returns void
language plpgsql security invoker set search_path='' as $$
begin
  -- Update ratings before matching. Check before the queue can hold any cooldown rows needed by ranked settlements.
  perform public.season_maintain_if_due(t);
  perform public.queue_maintain_base(t);
end;
$$;

create function public.season_before_rank_settlement() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  perform public.season_maintain(new.completed_at);
  return new;
end;
$$;
create trigger season_before_rank_settlement before insert on public.rank_matches
for each row execute function public.season_before_rank_settlement();

create function public.season_add_xp(p_user uuid,p_at timestamptz,p_key text,p_xp int) returns void
language plpgsql security invoker set search_path='' as $$
declare season public.season_periods%rowtype; reached int; reward record;
begin
  if p_user is null or p_at is null or p_xp is null or p_xp<=0 or
    p_key is null or char_length(p_key) not between 1 and 256 then return; end if;
  perform public.season_maintain(p_at);
  select * into season from public.season_periods where status='active' and starts_at<=p_at and p_at<ends_at;
  if not found or not exists(select 1 from public.profiles where user_id=p_user) then return; end if;

  insert into public.season_xp_events(user_id,event_key,season_id,occurred_at,xp) values(p_user,p_key,season.id,p_at,p_xp)
  on conflict(user_id,event_key) do nothing;
  if not found then return; end if;

  insert into public.season_progress as previous(season_id,user_id,xp,level)
  values(season.id,p_user,p_xp,least(season.max_level,p_xp/100))
  on conflict(season_id,user_id) do update set xp=previous.xp+excluded.xp,
    level=least(season.max_level,(previous.xp+excluded.xp)/100)
  returning level into reached;

  -- Cosmetics are installed by the next migration. Already-owned items still count as season rewards.
  for reward in select r.level,r.cosmetic from public.season_rewards r
    where r.season_id=season.id and r.level<=reached and not exists (
      select 1 from public.season_reward_grants g where g.season_id=season.id and g.user_id=p_user and g.level=r.level
    ) order by r.level
  loop
    if public.cos_grant(p_user,reward.cosmetic,'season:'||season.id||':'||reward.level) or
      exists(select 1 from public.cos_ownership where user_id=p_user and cosmetic_id=reward.cosmetic) then
      insert into public.season_reward_grants(season_id,user_id,level,earned_at)
      values(season.id,p_user,reward.level,p_at) on conflict do nothing;
    end if;
  end loop;
end;
$$;

create function public.season_view(s public.season_periods,p_user uuid,p_boards boolean default true)
returns jsonb language sql stable security invoker set search_path='' as $$
  with xp_entries as (
    select a.rank,p.username,a.xp as value
    from public.season_xp_archive a join public.profiles p on p.user_id=a.user_id
    where p_boards and s.status='completed' and a.season_id=s.id and a.rank is not null and p.visibility='public'
    union all
    select rank() over(order by sp.xp desc),p.username,sp.xp
    from public.season_progress sp join public.profiles p on p.user_id=sp.user_id
    where p_boards and s.status='active' and sp.season_id=s.id and p.visibility='public'
    order by rank,username limit 20
  ), rating_entries as (
    select a.rank,p.username,a.rating as value
    from public.season_rank_archive a join public.profiles p on p.user_id=a.user_id
    where p_boards and s.status='completed' and a.season_id=s.id and a.rank is not null and p.visibility='public'
    union all
    select rank() over(order by sp.rating desc),p.username,sp.rating
    from public.season_rated_players(s.starts_at,s.ends_at) sp join public.profiles p on p.user_id=sp.user_id
    where p_boards and s.status='active' and p.visibility='public'
    order by rank,username limit 20
  ), own_progress as (
    select xp,level from public.season_xp_archive where s.status='completed' and season_id=s.id and user_id=p_user
    union all
    select xp,level from public.season_progress where s.status='active' and season_id=s.id and user_id=p_user
  ), own_rating as (
    select rating,matches,wins from public.season_rank_archive where s.status='completed' and season_id=s.id and user_id=p_user
    union all
    select rating,matches,wins from public.season_rated_players(s.starts_at,s.ends_at) where s.status='active' and user_id=p_user
  )
  select jsonb_build_object('id',s.id,'name',s.name,'status',s.status,'startsAt',s.starts_at,'endsAt',s.ends_at,
    'durationDays',s.duration_days,'maxLevel',s.max_level,'resetPercent',s.reset_percent,
    'xp',coalesce((select xp from own_progress),0),'level',coalesce((select level from own_progress),0),
    'ranked',(select to_jsonb(own_rating) from own_rating),
    'rewards',coalesce((select jsonb_agg(jsonb_build_object('level',r.level,'cosmetic',r.cosmetic,
      'earned',g.earned_at is not null,'earnedAt',g.earned_at) order by r.level)
      from public.season_rewards r left join public.season_reward_grants g on g.season_id=r.season_id and g.level=r.level and g.user_id=p_user
      where r.season_id=s.id),'[]'::jsonb),
    'xpLeaderboard',coalesce((select jsonb_agg(x order by rank,username) from xp_entries x),'[]'::jsonb),
    'rankedLeaderboard',coalesce((select jsonb_agg(x order by rank,username) from rating_entries x),'[]'::jsonb));
$$;

create function public.season_overview(p_user uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare observed_at timestamptz:=clock_timestamp();
begin
  perform public.season_maintain_if_due(observed_at);
  return jsonb_build_object('serverNow',observed_at,
    'current',(select public.season_view(s,p_user) from public.season_periods s where s.status='active'),
    'upcoming',(select public.season_view(s,p_user) from public.season_periods s
      where s.status='upcoming' order by s.starts_at nulls last,s.created_at limit 1),
    'archive',coalesce((select jsonb_agg(public.season_view(s,p_user) order by s.ends_at desc) from (
      select * from public.season_periods where status='completed' order by ends_at desc limit 12) s),'[]'::jsonb));
end;
$$;

create function public.season_archive(p_user uuid,p_page int) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare requested int:=greatest(1,least(1000,coalesce(p_page,1)));
begin
  perform public.season_maintain_if_due(clock_timestamp());
  return (
    with entries as materialized (
      select s as season from public.season_periods s where s.status='completed'
      order by s.ends_at desc,s.id offset (requested-1)*12 limit 13
    ), page_entries as (
      select season from entries order by (season).ends_at desc,(season).id limit 12
    )
    select jsonb_build_object('page',requested,'hasMore',(select count(*)>12 from entries),
      'archive',coalesce((select jsonb_agg(public.season_view(season,p_user) order by (season).ends_at desc,(season).id)
        from page_entries),'[]'::jsonb))
  );
end;
$$;

create function public.season_admin(p_user uuid,p_action text,p_data jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  season public.season_periods%rowtype;
  observed_at timestamptz;
  starts timestamptz;
  ends timestamptz;
  reward_level int;
  cosmetic_id text;
  preview_xp bigint;
  duration int;
  level_limit int;
  reset int;
  season_name text;
begin
  if not exists(select 1 from public.season_admins where user_id=p_user) then
    return jsonb_build_object('error','forbidden');
  end if;
  if p_action is null or p_action not in ('list','create','configure','schedule','reward','preview','audit','transactions','advance') or
    jsonb_typeof(p_data) is distinct from 'object' then
    return jsonb_build_object('error','invalid');
  end if;
  if p_action='audit' then
    return jsonb_build_object('rows',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'userId',a.user_id,
      'action',a.action,'details',a.details,'createdAt',a.created_at) order by a.id desc) from (
        select * from public.season_audit order by id desc limit 100) a),'[]'::jsonb));
  end if;
  if p_action='transactions' then
    return (
      with recent_xp as (
        select 'xp'::text as kind,user_id,season_id,occurred_at as at,event_key as detail,xp
        from public.season_xp_events order by occurred_at desc,user_id,event_key limit 75
      ), recent_rewards as (
        select 'reward'::text as kind,g.user_id,g.season_id,g.earned_at as at,'Level '||g.level||' · '||r.cosmetic as detail,null::int as xp
        from public.season_reward_grants g join public.season_rewards r using (season_id,level)
        order by g.earned_at desc,g.user_id,g.level limit 75
      ), recent_cosmetics as (
        select 'cosmetic'::text as kind,c.user_id,null::uuid as season_id,c.acquired_at as at,
          c.cosmetic_id||' · '||c.source as detail,null::int as xp
        from public.cos_ownership c order by c.acquired_at desc,c.user_id,c.cosmetic_id limit 75
      ), recent as (
        select * from recent_xp union all select * from recent_rewards union all select * from recent_cosmetics
        order by at desc,kind,user_id,detail limit 75
      )
      select jsonb_build_object('rows',coalesce(jsonb_agg(jsonb_build_object(
        'kind',kind,'userId',user_id,'seasonId',season_id,'at',at,'detail',detail,'xp',xp
      ) order by at desc,kind,user_id,detail),'[]'::jsonb)) from recent
    );
  end if;

  perform pg_advisory_xact_lock(560930082);
  observed_at:=clock_timestamp();
  perform public.season_maintain(observed_at);
  if p_action in ('list','advance') then
    if p_action='advance' then perform public.season_audit_write(p_user,'season.advance','{}'::jsonb); end if;
    return jsonb_build_object('seasons',coalesce((select jsonb_agg(public.season_view(s,p_user,false)
      order by case s.status when 'active' then 0 when 'upcoming' then 1 else 2 end,
        case when s.status='upcoming' then s.starts_at end nulls last,s.ends_at desc nulls last,s.created_at)
      from public.season_periods s),'[]'::jsonb));
  end if;

  if p_action<>'create' then
    select * into season from public.season_periods where id=(p_data->>'seasonId')::uuid;
    if not found then return jsonb_build_object('error','season_unavailable'); end if;
  end if;
  if p_action='preview' then
    select coalesce((p_data->>'xp')::bigint,(select xp from public.season_progress where season_id=season.id and user_id=p_user),0)
      into preview_xp;
    if preview_xp<0 then return jsonb_build_object('error','invalid'); end if;
    reward_level:=least(season.max_level,preview_xp/100);
    return jsonb_build_object('season',public.season_view(season,p_user,false),'preview',jsonb_build_object(
      'xp',preview_xp,'level',reward_level,'nextLevelXp',case when reward_level<season.max_level then (reward_level+1)*100 end));
  end if;
  if p_action<>'create' and season.status<>'upcoming' then return jsonb_build_object('error','conflict'); end if;

  case p_action
    when 'create','configure' then
      season_name:=coalesce(btrim(p_data->>'name'),season.name);
      duration:=coalesce((p_data->>'durationDays')::int,season.duration_days,60);
      level_limit:=coalesce((p_data->>'maxLevel')::int,season.max_level,50);
      reset:=coalesce((p_data->>'resetPercent')::int,season.reset_percent,0);
      if season_name is null or char_length(season_name) not between 3 and 80 or duration not between 1 and 365 or
        level_limit not between 1 and 100 or reset not between 0 and 100 then
        return jsonb_build_object('error','invalid');
      end if;
      if p_action='create' then
        insert into public.season_periods(name,duration_days,max_level,reset_percent)
        values(season_name,duration,level_limit,reset) returning * into season;
      else
        if (season.starts_at is not null and season.duration_days<>duration) or
          exists(select 1 from public.season_rewards where season_id=season.id and level>level_limit) then
          return jsonb_build_object('error','conflict');
        end if;
        update public.season_periods set name=season_name,duration_days=duration,max_level=level_limit,reset_percent=reset
        where id=season.id returning * into season;
      end if;
    when 'schedule' then
      starts:=case when p_data->>'startsAt'='now' then observed_at else (p_data->>'startsAt')::timestamptz end;
      ends:=coalesce((p_data->>'endsAt')::timestamptz,starts+season.duration_days*interval '24 hours');
      if starts is null or not isfinite(starts) or not isfinite(ends) or starts<observed_at or
        ends<=starts or ends>starts+interval '8760 hours' then
        return jsonb_build_object('error','invalid');
      end if;
      update public.season_periods set starts_at=starts,ends_at=ends,
        duration_days=ceil(extract(epoch from (ends-starts))/86400)::int where id=season.id;
      perform public.season_maintain(observed_at);
      select * into season from public.season_periods where id=season.id;
    when 'reward' then
      reward_level:=(p_data->>'level')::int;
      cosmetic_id:=p_data->>'cosmetic';
      if reward_level is null or reward_level not between 1 and season.max_level or not (p_data ? 'cosmetic') or
        (cosmetic_id is not null and not exists(select 1 from public.cos_catalog where id=cosmetic_id)) then
        return jsonb_build_object('error','invalid');
      end if;
      if cosmetic_id is null then
        delete from public.season_rewards where season_id=season.id and level=reward_level;
      else
        insert into public.season_rewards(season_id,level,cosmetic) values(season.id,reward_level,cosmetic_id)
        on conflict(season_id,level) do update set cosmetic=excluded.cosmetic;
      end if;
  end case;
  perform public.season_audit_write(p_user,'season.'||p_action,p_data||jsonb_build_object('seasonId',season.id));
  return jsonb_build_object('season',public.season_view(season,p_user,false));
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    return jsonb_build_object('error','invalid');
  when exclusion_violation or unique_violation then
    return jsonb_build_object('error','conflict');
end;
$$;

do $$
declare t text; f regprocedure;
begin
  foreach t in array array['season_admins','season_audit','season_periods','season_rewards','season_progress',
    'season_xp_events','season_reward_grants','season_xp_archive','season_rank_archive'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from public, anon, authenticated',t);
    execute format('grant select,insert,update,delete on table public.%I to service_role',t);
  end loop;
  foreach f in array array['public.season_audit_write(uuid,text,jsonb)','public.season_rated_players(timestamptz,timestamptz)',
    'public.season_maintain(timestamptz)','public.season_begin_settlement()',
    'public.season_maintain_if_due(timestamptz)','public.queue_maintain(timestamptz)',
    'public.season_before_rank_settlement()',
    'public.season_add_xp(uuid,timestamptz,text,integer)','public.season_view(public.season_periods,uuid,boolean)',
    'public.season_overview(uuid)','public.season_archive(uuid,integer)','public.season_admin(uuid,text,jsonb)']::regprocedure[] loop
    execute format('revoke all on function %s from public, anon, authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end;
$$;
revoke all on sequence public.season_audit_id_seq from public, anon, authenticated;
grant usage on sequence public.season_audit_id_seq to service_role;

commit;
