begin;

create table public.classic_sessions (
  id uuid primary key,
  browser_hash text not null check (browser_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid references public.profiles(user_id) on delete cascade,
  started_at timestamptz not null,
  expires_at timestamptz not null,
  completed_at timestamptz,
  questions jsonb not null check (case when jsonb_typeof(questions)='array' then jsonb_array_length(questions)=7 else false end),
  game jsonb not null check (jsonb_typeof(game)='object'),
  awards text[],
  check (expires_at>started_at and expires_at<=started_at+interval '24 hours'),
  check (completed_at is null or completed_at>=started_at),
  check (awards is null or (user_id is not null and completed_at is not null))
);
create index classic_sessions_expiry on public.classic_sessions(expires_at);
create index classic_sessions_owner on public.classic_sessions(user_id) where user_id is not null;

alter table public.classic_sessions enable row level security;
revoke all on public.classic_sessions from public,anon,authenticated;
grant select,insert,update,delete on public.classic_sessions to service_role;

create function public.classic_session_start(p_id uuid,p_browser_hash text,p_user uuid,p_questions jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  t timestamptz;
  ms bigint;
  owner_id uuid;
  initial_game jsonb;
begin
  -- The browser can only request play. A verified Auth identity with a real
  -- profile becomes the immutable account owner; all other starts are guests.
  select user_id into owner_id from public.profiles where user_id=p_user for key share;
  delete from public.classic_sessions where id in (
    select id from public.classic_sessions where expires_at<=clock_timestamp()
    order by expires_at limit 100 for update skip locked
  );
  t:=date_trunc('milliseconds',clock_timestamp());
  ms:=floor(extract(epoch from t)*1000);
  initial_game:=jsonb_build_object('id',p_id,'index',0,'deadline',ms+25000,
    'phase','question','attempts',0,'rounds','[]'::jsonb,'revision',0);
  insert into public.classic_sessions(id,browser_hash,user_id,started_at,expires_at,questions,game)
    values(p_id,p_browser_hash,owner_id,t,t+interval '30 minutes',p_questions,initial_game);
  return jsonb_build_object('game',initial_game,'serverNow',ms);
end;
$$;

create function public.classic_session_load(p_id uuid,p_browser_hash text) returns jsonb
language sql set search_path='' as $$
  select jsonb_build_object('game',s.game,'questions',s.questions,'userId',s.user_id,
    'serverNow',floor(extract(epoch from clock_timestamp())*1000)::bigint)
  from public.classic_sessions s
  where s.id=p_id and s.browser_hash=p_browser_hash and s.expires_at>clock_timestamp();
$$;

create function public.classic_session_apply(
  p_id uuid,p_browser_hash text,p_revision integer,p_game jsonb,p_completed_at timestamptz
) returns jsonb
language plpgsql set search_path='' as $$
declare
  s public.classic_sessions;
  t timestamptz;
begin
  select * into s from public.classic_sessions where id=p_id and browser_hash=p_browser_hash for update;
  t:=clock_timestamp();
  if s.id is null or s.expires_at<=t then return null; end if;
  if p_game is not null and s.game->>'phase'<>'results' and (s.game->>'revision')::integer=p_revision then
    if coalesce(p_game->>'phase','') not in ('question','reveal','results')
      or p_game->>'id' is distinct from p_id::text
      or (p_game->>'revision')::integer is distinct from p_revision+1
      or (p_game->>'phase'='results') is distinct from (p_completed_at is not null)
      or (p_completed_at is not null and (p_completed_at<s.started_at or p_completed_at>t)) then
      raise exception 'Invalid Classic session transition' using errcode='22023';
    end if;
    s.game:=p_game;
    s.completed_at:=p_completed_at;
  end if;
  update public.classic_sessions set game=s.game,completed_at=s.completed_at,
    expires_at=least(s.started_at+interval '24 hours',t+interval '30 minutes') where id=s.id;
  return jsonb_build_object('game',s.game,
    'serverNow',floor(extract(epoch from t)*1000)::bigint);
end;
$$;

create function public.classic_session_save(
  p_id uuid,p_browser_hash text,p_user uuid,p_summary jsonb
) returns text[]
language plpgsql set search_path='' as $$
declare
  s public.classic_sessions;
begin
  -- Match the deletion cascade's profile → session lock order.
  perform 1 from public.profiles where user_id=p_user for key share;
  if not found then return null; end if;
  select * into s from public.classic_sessions
    where id=p_id and browser_hash=p_browser_hash and user_id=p_user for update;
  if s.id is null or s.expires_at<=clock_timestamp() or s.completed_at is null then return null; end if;
  if s.awards is not null then return s.awards; end if;
  s.awards:=public.p7_record_classic(p_user,s.id,
    (p_summary->>'score')::integer,(p_summary->>'correct')::integer,(p_summary->>'incorrect')::integer,
    p_summary->>'difficulty',p_summary->'category',s.completed_at,
    greatest(0,floor(extract(epoch from s.completed_at-s.started_at)*1000))::integer,
    (p_summary->>'xp')::integer,(p_summary->>'rare')::integer,(p_summary->>'bestStreak')::integer);
  update public.classic_sessions set awards=s.awards where id=s.id;
  return s.awards;
end;
$$;

revoke all on function public.classic_session_start(uuid,text,uuid,jsonb),public.classic_session_load(uuid,text),
  public.classic_session_apply(uuid,text,integer,jsonb,timestamptz),public.classic_session_save(uuid,text,uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.classic_session_start(uuid,text,uuid,jsonb),public.classic_session_load(uuid,text),
  public.classic_session_apply(uuid,text,integer,jsonb,timestamptz),public.classic_session_save(uuid,text,uuid,jsonb)
  to service_role;

commit;
