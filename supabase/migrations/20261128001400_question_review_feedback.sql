begin;

create table public.question_revisions (
  question_id text not null check (question_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(question_id)<=120),
  version integer not null check (version between 1 and 1000000),
  checksum text not null check (checksum ~ '^[0-9a-f]{64}$'),
  state text not null check (state in ('draft','under_review','verified','published','deprecated')),
  ranked_eligible boolean not null default false,
  daily_eligible boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  verified_by uuid references auth.users(id) on delete set null,
  primary key (question_id,version)
);
create unique index question_one_published_revision on public.question_revisions(question_id) where state='published';

-- A new draft never supersedes the current published revision. An explicit
-- deprecation remains effective even when a future replacement is being reviewed.
create function public.question_play_policy() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(question_id,jsonb_build_object(
    'checksum',checksum,'version',version,'state',state,
    'rankedEligible',ranked_eligible,'dailyEligible',daily_eligible
  )),'{}'::jsonb)
  from (
    select distinct on (question_id) * from public.question_revisions
    order by question_id,case state when 'published' then 0 when 'deprecated' then 1 else 2 end,version desc
  ) as effective;
$$;

create function public.question_review_admin(p_actor uuid,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  target_id text := p_data->>'id';
  target_version integer;
  superseded_version integer;
  prior public.question_revisions;
  current_state text;
  next_state text := p_data->>'state';
  audit_note text := btrim(coalesce(p_data->>'note',''));
  is_ranked boolean := coalesce((p_data->>'rankedEligible')::boolean,false);
  is_daily boolean := coalesce((p_data->>'dailyEligible')::boolean,false);
begin
  perform 1 from public.season_admins where user_id=p_actor for share;
  if not found then raise exception 'Administrator required' using errcode='42501'; end if;
  if p_action='list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',question_id,'version',version,'checksum',checksum,
      'state',state,'rankedEligible',ranked_eligible,'dailyEligible',daily_eligible,'updatedAt',updated_at)
      order by question_id,version desc) from public.question_revisions),'[]'::jsonb);
  end if;
  if p_action='history' then
    if target_id is null or target_id !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(target_id)>120 then
      raise exception 'Invalid question identifier' using errcode='22023';
    end if;
    return coalesce((select jsonb_agg(jsonb_build_object('action',action,'createdAt',created_at,'details',details)
      order by id desc) from (select * from public.season_audit where action like 'question.%'
        and details->>'questionId'=target_id order by id desc limit 50) history),'[]'::jsonb);
  end if;
  if p_action is null or p_action not in ('track','transition') or target_id is null or target_id !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or char_length(target_id)>120 or coalesce(p_data->>'version','') !~ '^[1-9][0-9]{0,6}$' then
    raise exception 'Invalid question review' using errcode='22023';
  end if;
  target_version := (p_data->>'version')::integer;
  if target_version>1000000 then raise exception 'Invalid question version' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('question-review:'||target_id,0));
  select * into prior from public.question_revisions where question_id=target_id and version=target_version;

  if p_action='track' then
    if coalesce(p_data->>'checksum','') !~ '^[0-9a-f]{64}$' then
      raise exception 'Invalid question checksum' using errcode='22023';
    end if;
    if prior.question_id is not null then
      if prior.checksum<>p_data->>'checksum' then return jsonb_build_object('error','conflict'); end if;
      return jsonb_build_object('state',prior.state);
    end if;
    if exists(select 1 from public.question_revisions where question_id=target_id and version>=target_version)
      then return jsonb_build_object('error','conflict'); end if;
    -- Only the release manifest can authorize baseline tracking as published.
    -- Additional revisions always begin as drafts.
    next_state := case when p_data->'approvedBaseline'='true'::jsonb and not exists(
      select 1 from public.question_revisions where question_id=target_id
    ) then 'published' else 'draft' end;
    insert into public.question_revisions(question_id,version,checksum,state,ranked_eligible,daily_eligible)
    values(target_id,target_version,p_data->>'checksum',next_state,
      next_state='published' and is_ranked,next_state='published' and is_daily);
    perform public.season_audit_write(p_actor,'question.track',jsonb_build_object(
      'questionId',target_id,'version',target_version,'state',next_state,'checksum',p_data->>'checksum'));
  else
    current_state := prior.state;
    if current_state is null or current_state is distinct from p_data->>'expected'
      or prior.checksum is distinct from p_data->>'checksum' then return jsonb_build_object('error','conflict'); end if;
    if not coalesce((current_state,next_state) in (('draft','under_review'),('under_review','draft'),
      ('under_review','verified'),('verified','under_review'),('verified','published'),('published','deprecated')),false)
      or char_length(audit_note) not between 3 and 1200 then
      raise exception 'Invalid question state transition' using errcode='22023';
    end if;
    if next_state='verified' and p_data->'qualityConfirmed' is distinct from 'true'::jsonb then
      raise exception 'Quality review is required' using errcode='22023';
    end if;
    if next_state='published' then
      if p_data->'releaseApproved' is distinct from 'true'::jsonb then
        raise exception 'The approved release is required' using errcode='22023';
      end if;
      if prior.verified_by is null or (p_data->'requiresSecondReviewer'='true'::jsonb and prior.verified_by=p_actor)
        or exists(select 1 from public.question_revisions where question_id=target_id and version>target_version
          and state in ('published','deprecated')) then return jsonb_build_object('error','conflict'); end if;
      update public.question_revisions set state='deprecated',updated_at=clock_timestamp()
      where question_id=target_id and version<target_version and state='published' returning version into superseded_version;
      if found then
        perform public.season_audit_write(p_actor,'question.superseded',jsonb_build_object(
          'questionId',target_id,'version',superseded_version,'previousState','published','state','deprecated','replacementVersion',target_version));
      end if;
    end if;
    update public.question_revisions set state=next_state,updated_at=clock_timestamp(),
      verified_by=case when next_state='verified' then p_actor when next_state in ('draft','under_review') then null else verified_by end,
      ranked_eligible=case when next_state='published' then is_ranked else ranked_eligible end,
      daily_eligible=case when next_state='published' then is_daily else daily_eligible end
    where question_id=target_id and version=target_version;
    perform public.season_audit_write(p_actor,'question.'||next_state,jsonb_build_object(
      'questionId',target_id,'version',target_version,'previousState',current_state,'state',next_state,
      'note',audit_note,'rankedEligible',is_ranked,'dailyEligible',is_daily));
  end if;
  return jsonb_build_object('state',next_state);
end;
$$;

alter table public.beta_feedback drop constraint beta_feedback_kind_check;
alter table public.beta_feedback
  add check (kind in ('bug','feedback','incorrect_question','missing_answer','difficulty','ability_balance','synchronization')),
  add column context jsonb not null default '{}' check (jsonb_typeof(context)='object'),
  add column status text not null default 'new' check (status in ('new','in_review','resolved','dismissed')),
  add column reviewed_at timestamptz,
  add column review_note text check (char_length(review_note)<=1200);
create index beta_feedback_review_queue on public.beta_feedback(status,created_at desc,id);

create function public.beta_file_feedback_v2(p_session text,p_origin text,p_request uuid,p_kind text,p_area text,
  p_message text,p_context jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  session uuid;
  match_id uuid;
  round_number integer;
  card jsonb;
  details jsonb := '{}'::jsonb;
begin
  select s.id into session from public.beta_sessions s join public.beta_invites i on i.id=s.invite_id
    where s.digest=p_session and i.origin=p_origin and s.replaced_at is null and i.revoked_at is null
      and s.expires_at>clock_timestamp() and i.access_until>clock_timestamp() for share of i,s;
  if not found then return false; end if;
  -- Context arrived through a server-authenticated, session-bound envelope.
  -- For Daily, enrich it from the frozen attempt without returning a card to the browser.
  if p_context is not null and p_context->>'area'=p_area then
    match_id := (p_context->>'matchId')::uuid;
    round_number := (p_context->>'round')::integer;
    details := jsonb_strip_nulls(jsonb_build_object('matchId',match_id,'round',round_number,
      'questionId',p_context->>'questionId','questionVersion',(p_context->>'questionVersion')::integer));
    if p_area='daily' and match_id is not null and round_number between 1 and 7 then
      select (case when a.kind='official' then d.deck else a.practice_deck end)->(round_number-1)
      into card from public.daily_challenge_attempts a join public.daily_challenge_decks d on d.day=a.day
      where a.id=match_id and a.round>=round_number;
      if card is not null then
        details := details||jsonb_strip_nulls(jsonb_build_object('questionId',card->'prompt'->>'id',
          'questionVersion',coalesce(card->>'questionVersion',card->'prompt'->>'_questionVersion','1')::integer));
      end if;
    elsif p_area='classic' and match_id is not null and round_number between 1 and 7 then
      select questions->(round_number-1) into card from public.classic_sessions where id=match_id;
      if card->>'id'=p_context->>'questionId' then
        details := details||jsonb_build_object('questionVersion',coalesce(card->>'version','1')::integer);
      end if;
    elsif p_area in ('multiplayer','ranked','enhanced') and match_id is not null and round_number between 1 and 15
      and p_context->>'questionId' is not null then
      select q.prompt||jsonb_build_object('questionVersion',coalesce(to_jsonb(q)->>'question_version',q.lookup->>'_questionVersion')) into card
      from public.mp_rounds q where q.room_id=match_id and q.number=round_number;
      if card->>'id'=p_context->>'questionId' then
        details := details||jsonb_build_object('questionVersion',coalesce(card->>'questionVersion','1')::integer);
      end if;
    end if;
  end if;
  insert into public.beta_feedback(session_id,request_id,kind,area,message,context)
    values(session,p_request,p_kind,p_area,p_message,details) on conflict(session_id,request_id) do nothing;
  return true;
end;
$$;

create function public.beta_review_feedback(p_actor uuid,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  filtered text := p_data->>'filter';
  requested integer := greatest(1,least(200,coalesce((p_data->>'page')::integer,1)));
  target uuid;
  new_status text := p_data->>'status';
  note text := nullif(btrim(p_data->>'note'),'');
begin
  perform 1 from public.season_admins where user_id=p_actor for share;
  if not found then raise exception 'Administrator required' using errcode='42501'; end if;
  if p_action='list' then
    return (with entries as materialized (
      select id,kind,area,message,context,status,created_at,reviewed_at,review_note
      from public.beta_feedback where filtered is null or status=filtered
      order by created_at desc,id offset (requested-1)*20 limit 21
    ), visible as (select * from entries order by created_at desc,id limit 20)
    select jsonb_build_object('page',requested,'hasMore',(select count(*)>20 from entries),
      'rows',coalesce((select jsonb_agg(to_jsonb(v) order by created_at desc,id) from visible v),'[]'::jsonb)));
  end if;
  if p_action is distinct from 'update' or not coalesce(new_status in ('new','in_review','resolved','dismissed'),false)
    or char_length(note)>1200 then raise exception 'Invalid feedback review' using errcode='22023'; end if;
  target := (p_data->>'id')::uuid;
  update public.beta_feedback set status=new_status,reviewed_at=clock_timestamp(),review_note=note
  where id=target and status=p_data->>'expected';
  if not found then return jsonb_build_object('error','conflict'); end if;
  perform public.season_audit_write(p_actor,'beta.feedback.review',jsonb_build_object('feedbackId',target,
    'previousStatus',p_data->>'expected','status',new_status));
  return jsonb_build_object('status',new_status);
end;
$$;

alter table public.question_revisions enable row level security;
revoke all on public.question_revisions from public,anon,authenticated,service_role;
revoke all on function public.question_play_policy(),public.question_review_admin(uuid,text,jsonb),
  public.beta_file_feedback_v2(text,text,uuid,text,text,text,jsonb),public.beta_review_feedback(uuid,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.question_play_policy(),public.question_review_admin(uuid,text,jsonb),
  public.beta_file_feedback_v2(text,text,uuid,text,text,text,jsonb),public.beta_review_feedback(uuid,text,jsonb)
  to service_role;

commit;
