begin;

alter table public.cos_catalog drop constraint cos_catalog_collection_check;
alter table public.cos_catalog add constraint cos_catalog_collection_check check (collection in (
  'first-bloom','golden-hive','crimson-swarm','diamond-hive','gummy-glow','neon-pollen','royal-keeper',
  'stillwater','trail-map','twilight-observatory'));

insert into public.cos_catalog(id,collection,slot)
select collection||'-'||slot,collection,slot
from unnest(array['stillwater','trail-map','twilight-observatory']) as collections(collection)
cross join unnest(array['avatar','frame','banner','title','theme','reveal','rank']) as slots(slot);

insert into public.cos_catalog(id,collection,slot) values
  ('stillwater-splash','stillwater','reveal'),
  ('trail-map-compass','trail-map','avatar'),
  ('twilight-observatory-transit','twilight-observatory','banner'),
  ('twilight-observatory-zenith','twilight-observatory','title');

create function public.p9_achievement_catalog()
returns table(ordinal int, key text, title text, description text, target int, cosmetics text[])
language sql immutable set search_path='' as $$
  values
    (10,'p9-rare-flight','Rare Flight','Give three rare answers in one qualifying Classic match.',3,
      array['twilight-observatory-reveal','twilight-observatory-title']),
    (11,'p9-field-notes','Field Notes','Answer correctly in five categories in one qualifying Classic match.',5,
      array['trail-map-avatar','trail-map-title']),
    (12,'p9-knowledge-surveyor','Knowledge Surveyor','Answer five questions correctly in each of eight categories through verified play.',8,
      array['trail-map-frame','trail-map-banner']),
    (13,'p9-daily-rhythm','Daily Rhythm','Get at least five correct answers in the official Daily Challenge on three consecutive UTC days.',3,
      array['stillwater-frame','stillwater-theme']),
    (14,'p9-daily-deep-cut','Daily Deep Cut','Give two rare answers in one completed official Daily Challenge.',2,
      array['stillwater-reveal','stillwater-splash']),
    (15,'p9-rated-debut','Rated Debut','Complete a rated Ranked match that clears the integrity checks.',1,
      array['twilight-observatory-avatar','twilight-observatory-frame']),
    (16,'p9-ranked-breakthrough','Ranked Breakthrough','Finish first in a rated Ranked match that clears the integrity checks.',1,
      array['twilight-observatory-rank','twilight-observatory-zenith']),
    (17,'p9-tactical-flight','Tactical Flight','Make three effective ability plays in one qualifying Enhanced match.',3,
      array['twilight-observatory-theme','twilight-observatory-transit']),
    (18,'p9-circuit-pilot','Circuit Pilot','Complete a qualifying match in both Private Classic and Casual Classic.',2,
      array['stillwater-avatar','stillwater-banner']),
    (19,'p9-four-ways','Four Ways to Fly','Complete a qualifying match in four different modes.',4,
      array['trail-map-theme','trail-map-compass']),
    (20,'p9-mission-mosaic','Mission Mosaic','Complete missions with four different types of objective.',4,
      array['trail-map-reveal','trail-map-rank']),
    (21,'p9-four-weeks','Steady Flight','Play a qualifying match in each of four different UTC weeks.',4,
      array['stillwater-title']),
    (22,'p9-across-the-board','Across the Board','Score at least 350 in a qualifying match in three different modes.',3,
      array['twilight-observatory-banner']),
    (23,'p9-clean-sweep','Clean Sweep','Answer every question correctly in a qualifying match in two different modes.',2,
      array['stillwater-rank']);
$$;

create function public.p9_achievement_progress(p_user uuid)
returns table(ordinal int,key text,title text,description text,progress bigint,target int)
language sql stable set search_path='' as $$
  with verified as (
    select mode,completed_at,facts,(facts->>'correct')::int as correct,(facts->>'rounds')::int as rounds
    from public.p7_game_events
    where user_id=p_user and (facts->>'correct')::int>=greatest(3,((facts->>'rounds')::int+1)/2)
  ), games as (
    select
      max((facts->>'rare')::int) filter (where mode='classic') as rare_classic,
      max((select count(*) from jsonb_each(
        case when jsonb_typeof(facts->'categories')='object' then facts->'categories' else '{}'::jsonb end
      ) c where jsonb_typeof(c.value)='number' and c.value>'0'::jsonb)) filter (where mode='classic') as classic_categories,
      max((facts->>'abilities')::int) filter (where mode='enhanced') as effective_abilities,
      count(distinct mode) filter (where mode in ('private','casual')) as multiplayer_modes,
      count(distinct mode) as modes,
      count(distinct date_trunc('week',completed_at at time zone 'UTC')) as weeks,
      count(distinct mode) filter (where (facts->>'score')::int>=350) as scoring_modes,
      count(distinct mode) filter (where correct=rounds) as perfect_modes
    from verified
  ), knowledge as (
    select count(distinct category) as categories from (
      select category from public.player_categories where user_id=p_user and correct>=5
      union all
      select category from public.mission_categories where user_id=p_user and correct>=5
    ) verified_categories
  ), official as (
    select day,correct,rare from public.daily_challenge_attempts
    where user_id=p_user and kind='official' and completed_at is not null
  ), daily_runs as (
    select count(*) as length
    from (select day-row_number() over(order by day)::int as run from official where correct>=5) consecutive
    group by run
  ), ranked as (
    select count(*) as played,count(*) filter (where r.place=1) as wins
    from public.rank_results r join public.rank_matches m on m.room_id=r.room_id
    where r.user_id=p_user and r.rated and not r.abandoned and m.reason='rated' and cardinality(m.flags)=0
  ), missions as (
    select count(distinct d.kind) as kinds from public.mission_progress p
    join public.mission_assignments a using (duration,starts_on,key)
    join public.mission_definitions d on d.key=a.key and d.effective_on=a.effective_on
    where p.user_id=p_user and p.completed_at is not null
  )
  select c.ordinal,c.key,c.title,c.description,least(c.target,coalesce(m.value,0)),c.target
  from games cross join knowledge cross join ranked cross join missions
  cross join lateral (values
    ('p9-rare-flight',games.rare_classic),
    ('p9-field-notes',games.classic_categories),
    ('p9-knowledge-surveyor',knowledge.categories),
    ('p9-daily-rhythm',(select max(length) from daily_runs)),
    ('p9-daily-deep-cut',(select max(rare) from official)),
    ('p9-rated-debut',ranked.played),
    ('p9-ranked-breakthrough',ranked.wins),
    ('p9-tactical-flight',games.effective_abilities),
    ('p9-circuit-pilot',games.multiplayer_modes),
    ('p9-four-ways',games.modes),
    ('p9-mission-mosaic',missions.kinds),
    ('p9-four-weeks',games.weeks),
    ('p9-across-the-board',games.scoring_modes),
    ('p9-clean-sweep',games.perfect_modes)
  ) m(key,value)
  join public.p9_achievement_catalog() c on c.key=m.key
  order by c.ordinal;
$$;

alter function public.mission_achievement_progress(uuid) rename to mission_achievement_progress_phase7;
create function public.mission_achievement_progress(p_user uuid)
returns table(ordinal int,key text,title text,description text,progress bigint,target int)
language sql stable set search_path='' as $$
  select * from public.mission_achievement_progress_phase7(p_user)
  union all
  select * from public.p9_achievement_progress(p_user);
$$;

create function public.account_extended_achievements(p_user uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'enhanced',coalesce((select jsonb_object_agg(key,earned_at) from public.enh_achievements where user_id=p_user),'{}'::jsonb),
    'career',coalesce((select jsonb_agg(jsonb_build_object(
      'key',p.key,'title',p.title,'description',p.description,'earnedAt',a.earned_at,
      'progress',case when a.earned_at is null then p.progress else p.target end,'target',p.target
    ) order by p.ordinal)
    from public.mission_achievement_progress(p_user) p
    left join public.seasonal_achievements a on a.user_id=p_user and a.key=p.key),'[]'::jsonb)
  );
$$;

-- Existing verified seasonal/mission/timed match settlement uses this entry point.
create or replace function public.p7_check_achievements(p_user uuid) returns void
language sql security definer set search_path='' as $$
  insert into public.seasonal_achievements(user_id,key)
  select p_user,a.key from public.mission_achievement_progress(p_user) a
  where a.progress>=a.target
  order by a.ordinal
  on conflict (user_id,key) do nothing;
$$;

create function public.p9_award_achievement_cosmetics() returns trigger
language plpgsql set search_path='' as $$
declare item text;
begin
  for item in select unnest(c.cosmetics) from public.p9_achievement_catalog() c where c.key=new.key loop
    perform public.cos_grant(new.user_id,item,'achievement:'||new.key);
  end loop;
  return new;
end;
$$;

create trigger p9_award_achievement_cosmetics after insert on public.seasonal_achievements
for each row when (starts_with(new.key,'p9-')) execute function public.p9_award_achievement_cosmetics();

-- A cosmetic from an achievement can unlock collection milestones immediately.
-- Re-check those two milestones without recursively scanning all match receipts.
create or replace function public.p7_cosmetic_achievement() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if starts_with(new.source,'achievement:p9-') then
    insert into public.seasonal_achievements(user_id,key)
    select new.user_id,rule.key
    from (select count(*) as owned from public.cos_ownership
      where user_id=new.user_id and source<>'profile') c
    cross join (values ('cosmetic-collector',1),('cosmetic-showcase',5)) rule(key,target)
    where c.owned>=rule.target
    on conflict (user_id,key) do nothing;
  else
    perform public.p7_check_achievements(new.user_id);
  end if;
  return new;
end;
$$;

-- A clean rating receipt can be awarded to a player below the seasonal
-- completion threshold. Evaluate it when the finalized rank result is inserted.
create function public.p9_check_rated_achievement() returns trigger
language plpgsql set search_path='' as $$
begin
  if exists (select 1 from public.rank_matches where room_id=new.room_id and reason='rated' and cardinality(flags)=0) then
    perform public.p7_check_achievements(new.user_id);
  end if;
  return new;
end;
$$;

create trigger p9_check_rated_achievement after insert on public.rank_results
for each row when (new.rated and not new.abandoned) execute function public.p9_check_rated_achievement();

-- Backfill from retained verified records. Existing earned timestamps and inventory stay intact.
select public.p7_check_achievements(user_id) from (
  select user_id from public.p7_game_events
  union select user_id from public.player_categories where correct>=5
  union select user_id from public.mission_categories where correct>=5
  union select user_id from public.daily_challenge_attempts where kind='official' and completed_at is not null
  union select user_id from public.rank_results where rated and not abandoned
  union select user_id from public.mission_progress where completed_at is not null
) players;

revoke all on function public.p9_achievement_catalog(),public.p9_achievement_progress(uuid),
  public.mission_achievement_progress(uuid),public.mission_achievement_progress_phase7(uuid),
  public.p9_award_achievement_cosmetics(),public.p9_check_rated_achievement(),
  public.account_extended_achievements(uuid) from public,anon,authenticated;
grant execute on function public.p9_achievement_catalog(),public.p9_achievement_progress(uuid),
  public.mission_achievement_progress(uuid),public.mission_achievement_progress_phase7(uuid),
  public.p9_award_achievement_cosmetics(),public.p9_check_rated_achievement(),
  public.account_extended_achievements(uuid) to service_role;

commit;
