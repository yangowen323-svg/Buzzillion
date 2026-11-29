begin;

create table public.daily_challenge_decks (
  day date primary key,
  deck jsonb not null check (case when jsonb_typeof(deck)='array' then jsonb_array_length(deck)=7 else false end)
);

create table public.daily_challenge_attempts (
  id uuid primary key default gen_random_uuid(),
  day date not null references public.daily_challenge_decks(day),
  kind text not null check (kind in ('official','practice')),
  user_id uuid references public.profiles(user_id) on delete cascade,
  guest_id uuid,
  request_id uuid not null,
  practice_deck jsonb,
  started_at timestamptz not null,
  deadline timestamptz not null,
  round integer not null default 1 check (round between 1 and 7),
  rounds integer not null default 7 check (rounds=7),
  results jsonb not null default '[]' check (jsonb_typeof(results)='array'),
  score integer not null default 0 check (score between 0 and 700),
  correct integer not null default 0 check (correct between 0 and 7),
  rare integer not null default 0 check (rare between 0 and 7),
  streak integer not null default 0 check (streak between 0 and 7),
  best_streak integer not null default 0 check (best_streak between 0 and 7),
  categories jsonb not null default '{}',
  completed_at timestamptz,
  check ((user_id is null)<>(guest_id is null)),
  check ((kind='official' and user_id is not null and practice_deck is null)
    or (kind='practice' and case when jsonb_typeof(practice_deck)='array'
      then jsonb_array_length(practice_deck)=7 else false end)),
  check (jsonb_array_length(results) in (round-1,round)),
  check (completed_at is null or jsonb_array_length(results)=rounds)
);
create unique index daily_challenge_one_official on public.daily_challenge_attempts(user_id,day) where kind='official';
create index daily_challenge_account_attempts on public.daily_challenge_attempts(user_id,day desc) where user_id is not null;
create index daily_challenge_standings on public.daily_challenge_attempts(day,score desc,correct desc)
  where kind='official' and completed_at is not null;
create index daily_challenge_guest_attempts on public.daily_challenge_attempts(guest_id,day desc) where guest_id is not null;
create index daily_challenge_practice_expiry on public.daily_challenge_attempts(day) where kind='practice';

alter table public.daily_challenge_decks enable row level security;
alter table public.daily_challenge_attempts enable row level security;
revoke all on public.daily_challenge_decks, public.daily_challenge_attempts from public, anon, authenticated;
grant all on public.daily_challenge_decks, public.daily_challenge_attempts to service_role;

create function public.daily_challenge_time() returns timestamptz
language sql volatile set search_path = '' as $$ select clock_timestamp(); $$;

create function public.daily_challenge_clock() returns text
language sql volatile set search_path = '' as $$
  select to_char(public.daily_challenge_time() at time zone 'UTC','YYYY-MM-DD');
$$;

create function public.daily_challenge_day_exists(p_day date) returns boolean
language sql stable set search_path = '' as $$
  select exists(select 1 from public.daily_challenge_decks where day=p_day);
$$;

create function public.daily_challenge_clean(p_day date) returns void
language sql set search_path = '' as $$
  delete from public.daily_challenge_attempts where id in (
    select id from public.daily_challenge_attempts where kind='practice' and day<p_day
    order by day limit 100 for update skip locked
  );
$$;

create function public.daily_challenge_install(p_day date,p_deck jsonb) returns boolean
language plpgsql set search_path = '' as $$
begin
  if p_day is distinct from public.daily_challenge_clock()::date then return false; end if;
  if not public.daily_challenge_day_exists(p_day) then
    insert into public.daily_challenge_decks(day,deck) values(p_day,p_deck) on conflict(day) do nothing;
    if found then
      perform public.daily_challenge_clean(p_day);
    end if;
  end if;
  return true;
end;
$$;

create function public.daily_challenge_practice_exclusions(p_day date) returns text[]
language sql stable set search_path = '' as $$
  select array(select card->'prompt'->>'id' from jsonb_array_elements(d.deck) card)
  from public.daily_challenge_decks d where d.day=p_day;
$$;

-- All views are projections. The private deck, normalized aliases and unplayed prompts
-- never enter an API response.
create function public.daily_challenge_view(a public.daily_challenge_attempts,t timestamptz) returns jsonb
language plpgsql stable set search_path = '' as $$
declare phase text; card jsonb;
begin
  if a.id is null then return null; end if;
  phase := case
    when a.completed_at is not null then 'complete'
    when a.day<>(t at time zone 'UTC')::date then 'expired'
    when jsonb_array_length(a.results)=a.round then 'reveal'
    else 'question'
  end;
  if phase='question' then
    if a.kind='official' then
      select deck->(a.round-1)->'prompt' into card from public.daily_challenge_decks where day=a.day;
    else
      card := a.practice_deck->(a.round-1)->'prompt';
    end if;
  end if;
  return jsonb_build_object('id',a.id,'day',a.day,'kind',a.kind,'phase',phase,'serverNow',t,
    'deadline',case when phase='question' then a.deadline else null end,
    'round',a.round,'rounds',a.rounds,'score',a.score,'correct',a.correct,'results',a.results,
    'prompt',case when card is not null then
      jsonb_build_object('text',card->>'prompt','category',card->>'category','difficulty',card->>'difficulty')
      else null end);
end;
$$;

create function public.daily_challenge_overview(p_user uuid,p_guest uuid,p_day date) returns jsonb
language plpgsql set search_path = '' as $$
declare
  t timestamptz := public.daily_challenge_time();
  today date := (t at time zone 'UTC')::date;
  official public.daily_challenge_attempts;
  practice public.daily_challenge_attempts;
  has_profile boolean;
  public_rows jsonb;
  personal_rank bigint;
  personal_streak integer := 0;
begin
  if p_day is distinct from today then return jsonb_build_object('error','rollover'); end if;
  select exists(select 1 from public.profiles where user_id=p_user) into has_profile;
  select * into official from public.daily_challenge_attempts where day=today and user_id=p_user and kind='official';
  select * into practice from public.daily_challenge_attempts
    where day=today and kind='practice' and
      (user_id=p_user or (not has_profile and guest_id=p_guest))
    order by started_at desc limit 1;

  select coalesce(jsonb_agg(to_jsonb(r) order by r.rank,r.username),'[]') into public_rows from (
    select rank() over(order by a.score desc,a.correct desc) as rank,p.username,a.score,a.correct
    from public.daily_challenge_attempts a join public.profiles p on p.user_id=a.user_id
    where a.day=today and a.kind='official' and a.completed_at is not null and p.visibility='public'
    order by a.score desc,a.correct desc,p.username limit 50
  ) r;
  if official.completed_at is not null then
    select count(*)+1 into personal_rank
    from public.daily_challenge_attempts a join public.profiles p on p.user_id=a.user_id
    where a.day=today and a.kind='official' and a.completed_at is not null and p.visibility='public'
      and (a.score,a.correct)>(official.score,official.correct);
  end if;
  if has_profile then
    with recursive consecutive(day) as (
      select a.day from public.daily_challenge_attempts a
      where a.user_id=p_user and a.kind='official' and a.completed_at is not null
        and a.day=case when official.completed_at is not null then today else today-1 end
      union all
      select a.day from consecutive c join public.daily_challenge_attempts a on a.day=c.day-1
      where a.user_id=p_user and a.kind='official' and a.completed_at is not null
    )
    select count(*)::integer into personal_streak from consecutive;
  end if;
  return jsonb_build_object('day',today,'serverNow',t,'resetsAt',((today+1)::timestamp at time zone 'UTC'),
    'account',p_user is not null,'profile',has_profile,'official',public.daily_challenge_view(official,t),
    'practice',public.daily_challenge_view(practice,t),'leaderboard',public_rows,
    'rank',personal_rank,'streak',personal_streak);
end;
$$;

create function public.daily_challenge_play(p_user uuid,p_guest uuid,p_day date,p_action text,
  p_attempt uuid,p_round integer,p_answer text,p_request uuid,p_deck jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  a public.daily_challenge_attempts;
  t timestamptz;
  accepted_at timestamptz;
  today date;
  reset_at timestamptz;
  has_profile boolean := false;
  card jsonb;
  outcome text;
  weight integer;
  points integer := 0;
  category text;
begin
  -- Account deletion cascades from profile to attempts. Take compatible locks
  -- in the same order so a Daily write cannot deadlock with that deletion.
  if p_user is not null then
    perform 1 from public.profiles where user_id=p_user for key share;
    has_profile := found;
  end if;
  if p_action in ('official','practice') then
    if p_request is null then return jsonb_build_object('error','invalid'); end if;
    if p_action='official' and not has_profile then
      return jsonb_build_object('error',case when p_user is null then 'sign_in' else 'profile' end);
    end if;
    if has_profile then p_guest := null; else p_user := null; end if;
    if coalesce(p_user,p_guest) is null then return jsonb_build_object('error','missing'); end if;

    -- Serialize starts per owner and kind. An Official reconnect reuses its attempt
    -- even when a browser lost its original start request.
    perform pg_advisory_xact_lock(hashtextextended('daily:'||p_action||':'||coalesce(p_user,p_guest)::text,0));
    t := public.daily_challenge_time();
    today := (t at time zone 'UTC')::date;
    if p_day is distinct from today then return jsonb_build_object('error','rollover'); end if;
    if p_action='practice' and p_user is not null and not exists(
      select 1 from public.daily_challenge_attempts d
      where d.day=today and d.kind='official' and d.user_id=p_user and d.completed_at is not null
    ) then return jsonb_build_object('error','official_first'); end if;
    select d.* into a from public.daily_challenge_attempts d
      where d.day=today and d.kind=p_action
        and (d.user_id=p_user or d.guest_id=p_guest)
        and (p_action='official' or d.request_id=p_request or d.completed_at is null)
      order by (d.request_id=p_request) desc,d.started_at desc limit 1 for update;
    t := public.daily_challenge_time();
    today := (t at time zone 'UTC')::date;
    if p_day is distinct from today then return jsonb_build_object('error','rollover'); end if;
    reset_at := ((today+1)::timestamp at time zone 'UTC');
    if a.id is null then
      if p_action='practice' then perform public.daily_challenge_clean(today); end if;
      if p_action='practice' and (p_deck is null or exists(
        select 1 from jsonb_array_elements(p_deck) practice
        where (practice->'prompt'->>'id')=any(public.daily_challenge_practice_exclusions(today))
      )) then return jsonb_build_object('error','deck'); end if;
      insert into public.daily_challenge_attempts(day,kind,user_id,guest_id,request_id,practice_deck,started_at,deadline)
      values(today,p_action,p_user,p_guest,p_request,p_deck,t,least(t+interval '25 seconds',reset_at))
      returning * into a;
    end if;
    -- Treat a duplicate start like a sync so reconnect resolves an elapsed deadline.
    p_action := 'sync';
  else
    select d.* into a from public.daily_challenge_attempts d
      where d.id=p_attempt and (d.user_id=p_user or d.guest_id=p_guest) for update;
    if a.id is null then return jsonb_build_object('error','missing'); end if;
    t := public.daily_challenge_time();
    today := (t at time zone 'UTC')::date;
    reset_at := ((today+1)::timestamp at time zone 'UTC');
  end if;

  if a.completed_at is not null or a.day<>today then
    return jsonb_build_object('attempt',public.daily_challenge_view(a,t));
  end if;
  if jsonb_array_length(a.results)=a.round then
    if p_action='next' and p_round=a.round then
      update public.daily_challenge_attempts
      set round=round+1,deadline=least(t+interval '25 seconds',reset_at) where id=a.id returning * into a;
    end if;
  else
    if a.deadline<=t then
      outcome := 'timeout';
    elsif p_round=a.round and p_action='skip' then
      outcome := 'skipped';
    elsif p_round=a.round and p_action='submit' then
      if a.kind='official' then
        select deck->(a.round-1) into card from public.daily_challenge_decks where day=a.day;
      else
        card := a.practice_deck->(a.round-1);
      end if;
      weight := (card->'answers'->((card->'lookup'->>p_answer)::integer)->>'weight')::integer;
      if weight between 1 and 100 then
        outcome := 'correct';
        points := 101-weight;
        category := card->'prompt'->>'category';
      else
        outcome := 'incorrect';
      end if;
    end if;
    if outcome is not null then
      if a.kind='official' and a.round=a.rounds then
        -- The attempt clock decides the Daily result. Acquire the season gate
        -- before persisting completion so XP belongs to the accepting season.
        accepted_at := public.season_begin_settlement();
      end if;
      update public.daily_challenge_attempts d
      set results=d.results||jsonb_build_array(jsonb_build_object('outcome',outcome,'points',points)),
        score=d.score+points,correct=d.correct+(outcome='correct')::integer,
        rare=d.rare+coalesce((weight<=15)::integer,0),
        streak=case when outcome='correct' then d.streak+1 else 0 end,
        best_streak=greatest(d.best_streak,case when outcome='correct' then d.streak+1 else 0 end),
        categories=case when category is not null then
          d.categories||jsonb_build_object(category,coalesce((d.categories->>category)::integer,0)+1)
          else d.categories end,
        completed_at=case when d.round=d.rounds then t else null end
      where d.id=a.id returning * into a;
      if accepted_at is not null then
        perform public.p7_record_game(a.user_id,'daily:'||a.id::text,'daily',accepted_at,
          jsonb_build_object('score',a.score,'correct',a.correct,'rounds',a.rounds,'rare',a.rare,
            'streak',a.best_streak,'categories',a.categories,'abilities',0,'officialDay',a.day));
      end if;
    end if;
  end if;
  return jsonb_build_object('attempt',public.daily_challenge_view(a,t));
end;
$$;

revoke all on function public.daily_challenge_time(),public.daily_challenge_clock(),
  public.daily_challenge_day_exists(date),public.daily_challenge_clean(date),
  public.daily_challenge_install(date,jsonb),public.daily_challenge_practice_exclusions(date),
  public.daily_challenge_view(public.daily_challenge_attempts,timestamptz),
  public.daily_challenge_overview(uuid,uuid,date),
  public.daily_challenge_play(uuid,uuid,date,text,uuid,integer,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.daily_challenge_time(),public.daily_challenge_clock(),
  public.daily_challenge_day_exists(date),public.daily_challenge_clean(date),
  public.daily_challenge_install(date,jsonb),public.daily_challenge_practice_exclusions(date),
  public.daily_challenge_view(public.daily_challenge_attempts,timestamptz),
  public.daily_challenge_overview(uuid,uuid,date),
  public.daily_challenge_play(uuid,uuid,date,text,uuid,integer,text,uuid,jsonb) to service_role;

commit;
