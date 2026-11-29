begin;

-- Rules are versioned by the first UTC window where an edit can take effect.
create table public.mission_definitions (
  key text not null check (key ~ '^[a-z][a-z0-9-]{1,59}$'),
  effective_on date not null,
  duration text not null check (duration in ('daily','weekly')),
  title text not null check (char_length(title) between 1 and 72),
  description text not null check (char_length(description) between 1 and 240),
  kind text not null check (kind in ('matches','score','correct','rare','streak','category','daily','abilities','modes')),
  target integer not null check (target between 1 and 10000),
  xp integer not null check (xp between 1 and 500),
  modes text[] not null check (cardinality(modes) between 1 and 6),
  category text,
  enabled boolean not null,
  primary key (key,effective_on)
);

create table public.mission_windows (
  duration text not null check (duration in ('daily','weekly')),
  starts_on date not null,
  primary key (duration,starts_on)
);

create table public.mission_assignments (
  duration text not null,
  starts_on date not null,
  position integer not null,
  key text not null,
  effective_on date not null,
  primary key (duration,starts_on,key),
  unique (duration,starts_on,position),
  foreign key (duration,starts_on) references public.mission_windows(duration,starts_on),
  foreign key (key,effective_on) references public.mission_definitions(key,effective_on)
);

create table public.mission_progress (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  duration text not null,
  starts_on date not null,
  key text not null,
  progress integer not null check (progress >= 0),
  seen_modes text[] not null default '{}',
  completed_at timestamptz,
  primary key (user_id,duration,starts_on,key),
  foreign key (duration,starts_on,key) references public.mission_assignments(duration,starts_on,key)
);

create table public.mission_categories (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  category text not null,
  correct bigint not null check (correct > 0),
  primary key (user_id,category)
);

create table public.mission_config_audit (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  key text not null,
  before_rule jsonb,
  after_rule jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);

create table public.seasonal_achievements (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  key text not null,
  earned_at timestamptz not null default clock_timestamp(),
  primary key (user_id,key)
);

insert into public.mission_definitions
  (key,effective_on,duration,title,description,kind,target,xp,modes,category,enabled)
select key,'-infinity'::date,duration,title,description,kind,target,xp,
  case kind
    when 'daily' then array['daily']
    when 'abilities' then array['enhanced']
    else array['classic','private','enhanced','ranked','daily','casual']
  end,category,true
from (values
  ('daily-flight','daily','Take Flight','Finish a qualifying match in any mode.','matches',1,20,null),
  ('daily-honey','daily','Honey Run','Score 350 points across qualifying matches.','score',350,25,null),
  ('daily-correct','daily','Quick Study','Answer 6 questions correctly across qualifying matches.','correct',6,25,null),
  ('daily-rare','daily','Rare Find','Give 2 rare answers across qualifying matches.','rare',2,25,null),
  ('daily-streak','daily','Steady Wings','Get 4 correct answers in a row in a qualifying match.','streak',4,25,null),
  ('daily-bees','daily','Know Your Bees','Answer 2 Bees questions correctly in qualifying matches.','category',2,25,'Bees'),
  ('daily-fields','daily','Field Notes','Answer 2 Fields questions correctly in qualifying matches.','category',2,25,'Fields'),
  ('daily-challenge','daily','Daily Routine','Finish today’s official Daily Challenge.','daily',1,25,null),
  ('daily-enhanced','daily','Buzz Boost','Use 2 effective abilities in qualifying Enhanced matches.','abilities',2,25,null),
  ('daily-modes','daily','Change of Pace','Finish qualifying matches in 2 different modes.','modes',2,30,null),
  ('weekly-flights','weekly','Frequent Flyer','Finish 7 qualifying matches in any mode.','matches',7,45,null),
  ('weekly-honey','weekly','Honey Reserve','Score 2,000 points across qualifying matches.','score',2000,55,null),
  ('weekly-correct','weekly','Hive Scholar','Answer 35 questions correctly across qualifying matches.','correct',35,55,null),
  ('weekly-rare','weekly','Rare Collection','Give 8 rare answers across qualifying matches.','rare',8,55,null),
  ('weekly-streak','weekly','In the Zone','Get 6 correct answers in a row in a qualifying match.','streak',6,60,null),
  ('weekly-bees','weekly','Bee Expert','Answer 8 Bees questions correctly in qualifying matches.','category',8,55,'Bees'),
  ('weekly-items','weekly','Item Expert','Answer 8 Items questions correctly in qualifying matches.','category',8,55,'Items'),
  ('weekly-challenges','weekly','Daily Devotee','Finish 3 official Daily Challenges this week.','daily',3,60,null),
  ('weekly-enhanced','weekly','Ability Specialist','Use 8 effective abilities in qualifying Enhanced matches.','abilities',8,60,null),
  ('weekly-modes','weekly','Across the Hive','Finish qualifying matches in 3 different modes.','modes',3,65,null)
) as seeds(key,duration,title,description,kind,target,xp,category);

-- Both calculation and persistence use UTC dates, regardless of the session timezone.
create function public.mission_window_start(p_duration text,p_day date) returns date
language sql immutable strict set search_path = ''
as $$
  select case p_duration when 'weekly' then date_trunc('week',p_day::timestamp)::date else p_day end
$$;

create function public.mission_assign(p_duration text,p_day date) returns void
language plpgsql set search_path = ''
as $$
declare
  window_start date := public.mission_window_start(p_duration,p_day);
  rotation integer := case p_duration when 'daily' then window_start - date '2026-11-30'
    else (window_start - date '2026-11-30') / 7 end;
  slots integer := case p_duration when 'daily' then 3 else 5 end;
begin
  if exists (select 1 from public.mission_windows w
    where w.duration = p_duration and w.starts_on = window_start) then return; end if;

  -- A first read at reset and an administrator edit may cross the UTC boundary.
  lock table public.mission_config_audit in share mode;
  insert into public.mission_windows(duration,starts_on) values(p_duration,window_start)
  on conflict do nothing;
  if not found then return; end if;

  insert into public.mission_assignments(duration,starts_on,position,key,effective_on)
  with latest as (
    select distinct on (d.key) d.key,d.effective_on,d.enabled
    from public.mission_definitions d
    where d.duration = p_duration and d.effective_on <= window_start
    order by d.key,d.effective_on desc
  ), eligible as (
    select e.key,e.effective_on,(row_number() over(order by e.key collate "C") - 1)::integer as idx,
      count(*) over()::integer as total
    from latest e where e.enabled
  )
  select p_duration,window_start,slot,e.key,e.effective_on
  from eligible e join generate_series(0,slots - 1) as slot
    on e.idx = ((rotation + slot) % e.total + e.total) % e.total;
end;
$$;

-- p7_record_game acquires the season lock and records the unique game before calling this.
create function public.mission_record(p_user uuid,p_mode text,p_at timestamptz,p_data jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  play_day date;
  played_correct integer;
  played_rounds integer;
  qualifies boolean;
  rule record;
  contribution integer;
  new_progress integer;
  paid_at timestamptz;
begin
  if p_user is null or p_mode is null or p_mode not in ('classic','private','enhanced','ranked','daily','casual')
    or p_at is null or not isfinite(p_at) or jsonb_typeof(p_data) is distinct from 'object'
    or jsonb_typeof(p_data->'categories') is distinct from 'object' then
    raise exception 'Invalid mission settlement' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(array['score','correct','rounds','rare','streak','abilities']) as field
      where jsonb_typeof(p_data->field) is distinct from 'number' or (p_data->>field) !~ '^[0-9]{1,5}$')
    or exists (select 1 from jsonb_each(p_data->'categories') as c
      where jsonb_typeof(c.value) is distinct from 'number' or (c.value #>> '{}') !~ '^[0-9]{1,2}$') then
    raise exception 'Invalid mission settlement' using errcode = '22023';
  end if;

  played_rounds := (p_data->>'rounds')::integer;
  played_correct := (p_data->>'correct')::integer;
  if played_rounds not between 1 and 99 or played_correct > played_rounds
    or (p_data->>'rare')::integer > played_correct or (p_data->>'streak')::integer > played_correct
    or (p_data->>'abilities')::integer > played_rounds + 1
    or (select coalesce(sum((c.value #>> '{}')::integer),0)
      from jsonb_each(p_data->'categories') c) > played_correct then
    raise exception 'Invalid mission counters' using errcode = '22023';
  end if;

  qualifies := played_correct >= greatest(3,(played_rounds + 1) / 2);
  if not qualifies and p_mode <> 'daily' then return; end if;

  play_day := (p_at at time zone 'UTC')::date;
  -- An on-time official result belongs to its challenge date even if
  -- the seasonal settlement queue reaches it shortly after UTC midnight.
  if p_mode = 'daily' and p_data ? 'officialDay' then
    if jsonb_typeof(p_data->'officialDay') is distinct from 'string'
      or (p_data->>'officialDay') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or (p_data->>'officialDay')::date not between play_day-1 and play_day then
      raise exception 'Invalid official challenge date' using errcode = '22023';
    end if;
    play_day := (p_data->>'officialDay')::date;
  end if;
  perform public.mission_assign('daily',play_day);
  perform public.mission_assign('weekly',play_day);
  if qualifies then
    insert into public.mission_categories as existing (user_id,category,correct)
    select p_user,c.key,c.value::integer from jsonb_each_text(p_data->'categories') c
    where c.value::integer > 0
    order by c.key collate "C"
    on conflict (user_id,category) do update set correct = existing.correct + excluded.correct;
  end if;

  for rule in
    select a.starts_on,d.*
    from public.mission_assignments a
    join public.mission_definitions d using (key,effective_on)
    where ((a.duration = 'daily' and a.starts_on = play_day)
      or (a.duration = 'weekly' and a.starts_on = public.mission_window_start('weekly',play_day)))
      and p_mode = any(d.modes) and (qualifies or d.kind = 'daily')
    order by a.duration,a.key
  loop
    contribution := case rule.kind
      when 'matches' then 1
      when 'daily' then 1
      when 'modes' then 1
      when 'category' then coalesce((p_data->'categories'->>rule.category)::integer,0)
      else (p_data->>rule.kind)::integer end;
    continue when contribution = 0;

    insert into public.mission_progress as existing (user_id,duration,starts_on,key,progress,seen_modes)
    values(p_user,rule.duration,rule.starts_on,rule.key,least(rule.target,contribution),
      case when rule.kind = 'modes' then array[p_mode] else array[]::text[] end)
    on conflict (user_id,duration,starts_on,key) do update set
      progress = least(rule.target,case
        when rule.kind = 'streak' then greatest(existing.progress,excluded.progress)
        when rule.kind = 'modes' and p_mode = any(existing.seen_modes) then existing.progress
        else existing.progress + excluded.progress
      end),
      seen_modes = case when rule.kind = 'modes' and not (p_mode = any(existing.seen_modes))
        then array_append(existing.seen_modes,p_mode) else existing.seen_modes end
    where existing.completed_at is null
    returning progress into new_progress;

    if found and new_progress >= rule.target then
      update public.mission_progress
      set completed_at = p_at
      where user_id = p_user and duration = rule.duration and starts_on = rule.starts_on and key = rule.key
        and completed_at is null
      returning completed_at into paid_at;

      if found then
        perform public.season_add_xp(p_user,paid_at,
          'mission:' || rule.duration || ':' || to_char(rule.starts_on,'YYYY-MM-DD') || ':' || rule.key,rule.xp);
      end if;
    end if;
  end loop;
end;
$$;

create function public.mission_current(p_user uuid,p_duration text,p_day date) returns jsonb
language sql stable set search_path = '' set timezone = 'UTC'
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'key',d.key,'duration',a.duration,'title',d.title,'description',d.description,'kind',d.kind,
    'modes',d.modes,'category',d.category,'startsAt',a.starts_on::timestamp at time zone 'UTC',
    'endsAt',(a.starts_on + case a.duration when 'daily' then 1 else 7 end)::timestamp at time zone 'UTC',
    'progress',coalesce(p.progress,0),'target',d.target,'xp',d.xp,'completedAt',p.completed_at,
    'status',case when p.completed_at is null then 'active' else 'completed' end
  ) order by a.position),'[]'::jsonb)
  from public.mission_assignments a
  join public.mission_definitions d using (key,effective_on)
  left join public.mission_progress p on p.user_id = p_user and p.duration = a.duration
    and p.starts_on = a.starts_on and p.key = a.key
  where a.duration = p_duration and a.starts_on = public.mission_window_start(p_duration,p_day)
$$;

create function public.mission_achievement_progress(p_user uuid)
returns table(ordinal integer,key text,title text,description text,progress bigint,target integer)
language plpgsql stable set search_path = ''
as $$
begin
  return query
    with daily as (
      select count(*) as finished,count(*) filter (where a.correct = a.rounds) as perfect
      from public.daily_challenge_attempts a
      where a.user_id = p_user and a.kind = 'official' and a.completed_at is not null
    ), season as (
      select coalesce(max(s.level),0)::bigint as best
      from public.season_progress s where s.user_id = p_user
    ), cosmetics as (
      select count(*) as owned from public.cos_ownership o where o.user_id = p_user and o.source <> 'profile'
    ), category as (
      select coalesce(max(c.correct),0) as best from public.mission_categories c where c.user_id = p_user
    ), weekly as (
      select count(*) as finished from public.mission_progress m
      where m.user_id = p_user and m.duration = 'weekly' and m.completed_at is not null
    )
    select rules.ordinal,rules.key,rules.title,rules.description,least(rules.value,rules.target),rules.target
    from daily,season,cosmetics,category,weekly,
    lateral (values
      (1,'daily-debut','Daily Debut','Complete your first official Daily Challenge.',daily.finished,1),
      (2,'daily-regular','Daily Regular','Complete 7 official Daily Challenges.',daily.finished,7),
      (3,'daily-perfection','Daily Perfection','Answer every question correctly in an official Daily Challenge.',daily.perfect,1),
      (4,'season-rising-star','Rising Star','Reach level 5 in a season.',season.best,5),
      (5,'season-veteran','Season Veteran','Reach level 10 in a season.',season.best,10),
      (6,'cosmetic-collector','Collector','Own an earned cosmetic.',cosmetics.owned,1),
      (7,'cosmetic-showcase','Showcase','Own 5 different earned cosmetics.',cosmetics.owned,5),
      (8,'category-master','Category Master','Answer 50 questions correctly in a single category across qualifying matches.',category.best,50),
      (9,'weekly-regular','Weekly Regular','Complete 10 weekly missions.',weekly.finished,10)
    ) as rules(ordinal,key,title,description,value,target);
end;
$$;

create function public.p7_check_achievements(p_user uuid) returns void
language sql security definer set search_path = ''
as $$
  insert into public.seasonal_achievements(user_id,key)
  select p_user,a.key from public.mission_achievement_progress(p_user) a
  where a.progress >= a.target
  order by a.ordinal
  on conflict (user_id,key) do nothing
$$;

create function public.mission_overview(p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC'
as $$
declare
  today date := (statement_timestamp() at time zone 'UTC')::date;
  awards jsonb;
begin
  perform public.mission_assign('daily',today);
  perform public.mission_assign('weekly',today);

  select jsonb_agg(jsonb_build_object(
    'key',a.key,'title',a.title,'description',a.description,'earnedAt',earned.earned_at,
    'progress',case when earned.earned_at is null then a.progress else a.target end,'target',a.target
  ) order by a.ordinal)
  into awards
  from public.mission_achievement_progress(p_user) a
  left join public.seasonal_achievements earned on earned.user_id = p_user and earned.key = a.key;

  return jsonb_build_object('daily',public.mission_current(p_user,'daily',today),
    'weekly',public.mission_current(p_user,'weekly',today),'achievements',awards);
end;
$$;

create function public.mission_definition_view(p_rule public.mission_definitions) returns jsonb
language sql immutable strict set search_path = ''
as $$
  select jsonb_build_object(
    'key',p_rule.key,'duration',p_rule.duration,'title',p_rule.title,'description',p_rule.description,
    'kind',p_rule.kind,'target',p_rule.target,'xp',p_rule.xp,'modes',p_rule.modes,'category',p_rule.category,
    'enabled',p_rule.enabled,'effectiveOn',case when isfinite(p_rule.effective_on) then p_rule.effective_on end
  )
$$;

create function public.mission_admin(p_user uuid,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC'
as $$
declare
  today date := (statement_timestamp() at time zone 'UTC')::date;
  new_rule public.mission_definitions;
  previous public.mission_definitions;
  definitions jsonb;
  audit jsonb;
  enabled_rules integer;
begin
  if not exists (select 1 from public.season_admins a where a.user_id = p_user) then
    raise exception 'Mission administration requires a season administrator' using errcode = '42501';
  end if;
  if p_action = 'save' then
    if jsonb_typeof(p_data) is distinct from 'object' then
      raise exception 'Invalid mission definition' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_object_keys(p_data) as field
        where field not in ('key','duration','title','description','kind','target','xp','modes','category','enabled'))
      or exists (select 1 from unnest(array['key','duration','title','description','kind']) as field
        where jsonb_typeof(p_data->field) is distinct from 'string')
      or exists (select 1 from unnest(array['target','xp']) as field
        where jsonb_typeof(p_data->field) is distinct from 'number' or (p_data->>field) !~ '^[0-9]{1,5}$')
      or jsonb_typeof(p_data->'enabled') is distinct from 'boolean'
      or jsonb_typeof(p_data->'modes') is distinct from 'array'
      or coalesce(jsonb_typeof(p_data->'category'),'null') not in ('string','null') then
      raise exception 'Invalid mission definition' using errcode = '22023';
    end if;

    new_rule.key := p_data->>'key';
    new_rule.duration := p_data->>'duration';
    new_rule.kind := p_data->>'kind';
    new_rule.title := btrim(p_data->>'title');
    new_rule.description := btrim(p_data->>'description');
    new_rule.target := (p_data->>'target')::integer;
    new_rule.xp := (p_data->>'xp')::integer;
    new_rule.modes := array(select jsonb_array_elements_text(p_data->'modes'));
    new_rule.category := p_data->>'category';
    new_rule.enabled := (p_data->>'enabled')::boolean;

    if new_rule.key !~ '^[a-z][a-z0-9-]{1,59}$'
      or new_rule.duration not in ('daily','weekly')
      or new_rule.kind not in ('matches','score','correct','rare','streak','category','daily','abilities','modes')
      or char_length(new_rule.title) not between 1 and 72
      or char_length(new_rule.description) not between 1 and 240
      or new_rule.target not between 1 and 10000
      or new_rule.xp not between 1 and 500
      or cardinality(new_rule.modes) not between 1 and 6
      or not new_rule.modes <@ array['classic','private','enhanced','ranked','daily','casual']
      or (select count(distinct m) from unnest(new_rule.modes) as m) <> cardinality(new_rule.modes)
      or (new_rule.kind = 'category' and (new_rule.category is null
        or new_rule.category not in ('Bees','Fields','Equipment','Items','Mobs and bosses','NPCs',
          'Quests','Amulets','Stickers','Game mechanics')))
      or (new_rule.kind <> 'category' and new_rule.category is not null)
      or (new_rule.kind = 'daily' and (new_rule.modes <> array['daily']
        or new_rule.target > case new_rule.duration when 'daily' then 1 else 7 end))
      or (new_rule.kind = 'abilities' and new_rule.modes <> array['enhanced'])
      or (new_rule.kind = 'modes' and new_rule.target not between 2 and cardinality(new_rule.modes))
      or (new_rule.kind = 'streak' and new_rule.target > 20) then
      raise exception 'Invalid mission rules' using errcode = '22023';
    end if;

    -- Serialize writes to version histories. Game settlement and reads never need this lock.
    lock table public.mission_config_audit in share row exclusive mode;
    new_rule.effective_on := public.mission_window_start(new_rule.duration,today)
      + case new_rule.duration when 'daily' then 1 else 7 end;
    select * into previous from public.mission_definitions d
      where d.key = new_rule.key order by d.effective_on desc limit 1;
    if found and previous.duration <> new_rule.duration then
      raise exception 'Mission duration is fixed for an existing key' using errcode = '22023';
    end if;
    if exists (select 1 from public.mission_windows w
      where w.duration = new_rule.duration and w.starts_on >= new_rule.effective_on) then
      raise exception 'Mission rotation is already assigned for this window' using errcode = '22023';
    end if;

    insert into public.mission_definitions as d
      (key,effective_on,duration,title,description,kind,target,xp,modes,category,enabled)
    values(new_rule.key,new_rule.effective_on,new_rule.duration,new_rule.title,new_rule.description,
      new_rule.kind,new_rule.target,new_rule.xp,new_rule.modes,new_rule.category,new_rule.enabled)
    on conflict (key,effective_on) do update set title = excluded.title,description = excluded.description,
      kind = excluded.kind,target = excluded.target,xp = excluded.xp,modes = excluded.modes,
      category = excluded.category,enabled = excluded.enabled;

    select count(*) into enabled_rules from (
      select distinct on (d.key) d.enabled
      from public.mission_definitions d
      where d.duration = new_rule.duration and d.effective_on <= new_rule.effective_on
      order by d.key,d.effective_on desc
    ) next_rules where next_rules.enabled;
    if enabled_rules < (case new_rule.duration when 'daily' then 3 else 5 end) then
      raise exception 'Enable enough missions to fill the next window' using errcode = '22023';
    end if;

    insert into public.mission_config_audit(actor_id,action,key,before_rule,after_rule)
      values(p_user,p_action,new_rule.key,public.mission_definition_view(previous),public.mission_definition_view(new_rule));
  elsif p_action is distinct from 'overview' then
    raise exception 'Unknown mission admin action' using errcode = '22023';
  end if;

  perform public.mission_assign('daily',today);
  perform public.mission_assign('weekly',today);
  select coalesce(jsonb_agg(public.mission_definition_view(d) order by d.duration,d.key),'[]'::jsonb)
  into definitions from (
    select distinct on (m.key) m.* from public.mission_definitions m order by m.key,m.effective_on desc
  ) d;
  select coalesce(jsonb_agg(jsonb_build_object(
    'actorId',a.actor_id,'action',a.action,'key',a.key,'before',a.before_rule,'after',a.after_rule,'createdAt',a.created_at
  ) order by a.id desc),'[]'::jsonb)
  into audit from (select * from public.mission_config_audit order by id desc limit 30) a;
  return jsonb_build_object('definitions',definitions,'daily',public.mission_current(null,'daily',today),
    'weekly',public.mission_current(null,'weekly',today),'audit',audit);
end;
$$;

do $$
declare
  relation text;
  routine regprocedure;
begin
  foreach relation in array array['mission_definitions','mission_windows','mission_assignments',
    'mission_progress','mission_categories','mission_config_audit','seasonal_achievements']
  loop
    execute format('alter table public.%I enable row level security',relation);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role',relation);
  end loop;
  for routine in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
    and (p.proname like 'mission\_%' escape '\' or p.proname = 'p7_check_achievements')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role',routine);
  end loop;
end;
$$;

grant execute on function public.mission_record(uuid,text,timestamptz,jsonb) to service_role;
grant execute on function public.mission_overview(uuid) to service_role;
grant execute on function public.mission_admin(uuid,text,jsonb) to service_role;
grant execute on function public.p7_check_achievements(uuid) to service_role;
grant select on public.mission_progress,public.seasonal_achievements to service_role;
revoke all on sequence public.mission_config_audit_id_seq from public, anon, authenticated, service_role;

commit;
