begin;

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z][a-z0-9_]{2,19}$'),
  avatar text not null default 'amber' check (avatar in ('amber','orchid','jade','sky','coral','ivory')),
  visibility text not null default 'private' check (visibility in ('private','public')),
  created_at timestamptz not null default now()
);

create table public.player_preferences (
  user_id uuid primary key references public.profiles(user_id) on delete cascade,
  sound boolean not null,
  reduced_motion boolean not null
);

create table public.guest_history (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  id uuid not null,
  played_at timestamptz not null,
  score smallint not null check (score between 0 and 700),
  correct smallint not null check (correct between 0 and 7),
  primary key (user_id,id)
);
create index guest_history_recent on public.guest_history (user_id,played_at desc,id desc);

create table public.player_matches (
  id uuid primary key,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  mode text not null default 'classic' check (mode = 'classic'),
  score smallint not null check (score between 0 and 700),
  correct smallint not null check (correct between 0 and 7),
  incorrect smallint not null check (correct + incorrect = 7 and incorrect >= 0),
  difficulty text not null check (difficulty in ('Beginner','Intermediate','Advanced','Expert','Endgame','Mixed')),
  category_summary jsonb not null check (jsonb_typeof(category_summary) = 'object'),
  completed_at timestamptz not null,
  duration_ms integer not null check (duration_ms >= 0),
  xp smallint not null check (xp between 0 and 1000)
);
create index player_matches_recent on public.player_matches (user_id, completed_at desc, id desc);

create table public.player_totals (
  user_id uuid primary key references public.profiles(user_id) on delete cascade,
  matches integer not null default 0,
  eligible_matches integer not null default 0,
  best smallint not null default 0,
  lifetime_score bigint not null default 0,
  correct bigint not null default 0,
  incorrect bigint not null default 0,
  xp bigint not null default 0,
  streak integer not null default 0,
  longest_streak integer not null default 0,
  last_play_day date
);

create table public.player_categories (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  category text not null check (category in ('Bees','Fields','Equipment','Items','Mobs and bosses','NPCs','Quests','Amulets','Stickers','Game mechanics')),
  correct bigint not null check (correct >= 0),
  total bigint not null check (total >= correct),
  primary key (user_id,category)
);

create table public.player_days (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  day date not null,
  primary key (user_id,day)
);

create table public.player_achievements (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  key text not null,
  earned_at timestamptz not null,
  primary key (user_id,key)
);

alter table public.profiles enable row level security;
create policy profile_owner on public.profiles for select to authenticated using ((select auth.uid()) = user_id);
create policy profile_public on public.profiles for select to anon using (visibility = 'public');
revoke all on public.profiles from public, anon, authenticated;
grant select (username,avatar,visibility,created_at) on public.profiles to anon;
grant select on public.profiles to authenticated;
grant all on public.profiles to service_role;

do $$
declare t text;
begin
  foreach t in array array['player_preferences','guest_history','player_matches','player_totals','player_categories','player_days','player_achievements'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy owner_read on public.%I for select to authenticated using ((select auth.uid()) = user_id)', t);
  end loop;
end;
$$;

create function public.record_classic(
  p_user uuid, p_id uuid, p_score integer, p_correct integer, p_incorrect integer,
  p_difficulty text, p_categories jsonb, p_completed_at timestamptz, p_duration_ms integer, p_xp integer
) returns boolean
language plpgsql
set search_path = ''
as $$
declare
  totals public.player_totals%rowtype;
  play_day date;
  latest integer;
  longest integer;
begin
  if p_correct is null or p_incorrect is null or p_correct + p_incorrect <> 7
    or (p_correct = 0 and (p_score <> 0 or p_xp <> 0))
    or p_score > p_correct * 100
    or jsonb_typeof(p_categories) is distinct from 'object'
    or (select sum((value->>'total')::integer) from jsonb_each(p_categories)) is distinct from 7::bigint
    or (select sum((value->>'correct')::integer) from jsonb_each(p_categories)) is distinct from p_correct::bigint
    or exists (select 1 from jsonb_each(p_categories) where (value->>'total')::integer not between 1 and 7
      or (value->>'correct')::integer not between 0 and (value->>'total')::integer) then
    raise exception 'Invalid Classic summary' using errcode = '22023';
  end if;

  insert into public.player_matches(id,user_id,score,correct,incorrect,difficulty,category_summary,completed_at,duration_ms,xp)
  values(p_id,p_user,p_score,p_correct,p_incorrect,p_difficulty,p_categories,p_completed_at,p_duration_ms,p_xp)
  on conflict (id) do nothing;
  if not found then
    if not exists(select 1 from public.player_matches where id = p_id and user_id = p_user) then
      raise exception 'Match owner mismatch' using errcode = '22023';
    end if;
    return false;
  end if;

  -- Serialize aggregate writes for an owner before changing category or streak rows.
  insert into public.player_totals as t (user_id,matches,eligible_matches,best,lifetime_score,correct,incorrect,xp)
  values(p_user,1,(p_correct > 0)::integer,p_score,p_score,p_correct,p_incorrect,p_xp)
  on conflict (user_id) do update set
    matches = t.matches + 1, eligible_matches = t.eligible_matches + excluded.eligible_matches, best = greatest(t.best, excluded.best),
    lifetime_score = t.lifetime_score + excluded.lifetime_score,
    correct = t.correct + excluded.correct, incorrect = t.incorrect + excluded.incorrect, xp = t.xp + excluded.xp
  returning * into totals;

  insert into public.player_categories as c (user_id,category,correct,total)
  select p_user, key,(value->>'correct')::integer,(value->>'total')::integer from jsonb_each(p_categories)
  on conflict (user_id,category) do update set correct = c.correct + excluded.correct, total = c.total + excluded.total;

  if p_correct > 0 then
    play_day := (p_completed_at at time zone 'UTC')::date;
    insert into public.player_days values (p_user,play_day) on conflict do nothing;
    if found then
      with days as (
        select day, day - row_number() over(order by day)::integer as island
        from public.player_days where user_id = p_user
      ), runs as (select max(day) as last_day, count(*)::integer as length from days group by island)
      select (array_agg(length order by last_day desc))[1], max(length), max(last_day) into latest,longest,play_day from runs;
      update public.player_totals set streak = latest, longest_streak = longest, last_play_day = play_day where user_id = p_user
      returning * into totals;
    end if;
  end if;

  insert into public.player_achievements(user_id,key,earned_at)
  select p_user, rule.key, p_completed_at from (values
    ('first-flight', totals.matches >= 1),
    ('perfect-hive', p_correct = 7),
    ('honey-hoarder', totals.lifetime_score >= 5000),
    ('encyclopedia', (select count(*) from public.player_categories where user_id = p_user and correct >= 3) = 10),
    ('dedicated-beekeeper', totals.longest_streak >= 7),
    ('warm-wings', totals.eligible_matches >= 5),
    ('regular-forager', totals.eligible_matches >= 25),
    ('hundred-flights', totals.eligible_matches >= 100),
    ('sweet-start', p_score >= 300),
    ('golden-run', p_score >= 500),
    ('full-comb', p_score >= 600),
    ('quick-study', totals.correct >= 25),
    ('seasoned-scout', totals.correct >= 100),
    ('three-day-bloom', totals.longest_streak >= 3),
    ('specialist', exists(select 1 from public.player_categories where user_id = p_user and correct >= 25))
  ) as rule(key, earned) where rule.earned
  on conflict (user_id,key) do nothing;

  return true;
end;
$$;

revoke all on function public.record_classic(uuid,uuid,integer,integer,integer,text,jsonb,timestamptz,integer,integer) from public, anon, authenticated;
grant execute on function public.record_classic(uuid,uuid,integer,integer,integer,text,jsonb,timestamptz,integer,integer) to service_role;

-- Bound the unverified private import, even if several requests arrive together.
create function public.import_guest_history(p_user uuid, p_rows jsonb)
returns void language plpgsql set search_path = ''
as $$
begin
  perform 1 from public.profiles where user_id = p_user for update;
  if not found then raise exception 'Profile required'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 100 then
    raise exception 'Invalid guest history';
  end if;
  insert into public.guest_history(user_id,id,played_at,score,correct)
  select p_user, entry.id, entry.played_at, entry.score, entry.correct
  from jsonb_to_recordset(p_rows) as entry(id uuid, played_at timestamptz, score integer, correct integer)
  on conflict (user_id,id) do nothing;
  delete from public.guest_history as h where h.user_id = p_user and h.id in
    (select id from public.guest_history where user_id = p_user order by played_at desc,id desc offset 100);
end;
$$;
revoke all on function public.import_guest_history(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.import_guest_history(uuid,jsonb) to service_role;

commit;
