begin;

-- Existing awards retain their timestamps. New awards record their originating match.
alter table public.player_achievements
  add column match_id uuid references public.player_matches(id) on delete cascade;
create index player_achievements_match on public.player_achievements (match_id) where match_id is not null;

create or replace function public.record_classic(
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

  insert into public.player_achievements(user_id,key,earned_at,match_id)
  select p_user, rule.key, p_completed_at, p_id from (values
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
    ('specialist', exists(select 1 from public.player_categories where user_id = p_user and correct >= 25)),
    ('legendary-knowledge', (select count(*) from public.player_categories where user_id = p_user and correct >= 10) >= 5),
    ('supreme-beekeeper', totals.xp >= 21000)
  ) as rule(key, earned) where rule.earned
  on conflict (user_id,key) do nothing;

  return true;
end;
$$;

-- Keep the boolean RPC compatible with previous clients and expose a durable
-- receipt for the current server. Replays read the same receipt.
create function public.record_classic_rewards(
  p_user uuid, p_id uuid, p_score integer, p_correct integer, p_incorrect integer,
  p_difficulty text, p_categories jsonb, p_completed_at timestamptz, p_duration_ms integer, p_xp integer
) returns text[]
language plpgsql
set search_path = ''
as $$
begin
  perform public.record_classic(p_user,p_id,p_score,p_correct,p_incorrect,p_difficulty,p_categories,p_completed_at,p_duration_ms,p_xp);
  return array(select key from public.player_achievements where match_id = p_id and user_id = p_user order by key);
end;
$$;

revoke all on function public.record_classic_rewards(uuid,uuid,integer,integer,integer,text,jsonb,timestamptz,integer,integer) from public, anon, authenticated;
grant execute on function public.record_classic_rewards(uuid,uuid,integer,integer,integer,text,jsonb,timestamptz,integer,integer) to service_role;

-- Account for progress earned before these two achievements were introduced.
insert into public.player_achievements(user_id,key,earned_at)
select user_id,'legendary-knowledge',now()
from public.player_categories where correct >= 10 group by user_id having count(*) >= 5
on conflict (user_id,key) do nothing;

insert into public.player_achievements(user_id,key,earned_at)
select user_id,'supreme-beekeeper',now() from public.player_totals where xp >= 21000
on conflict (user_id,key) do nothing;

commit;
