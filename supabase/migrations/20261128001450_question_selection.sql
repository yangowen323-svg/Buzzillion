begin;

alter table public.mp_rounds add column question_version integer not null default 1 check (question_version > 0);

-- Existing match-start routines copy the private lookup when freezing a card.
-- This reserved key cannot be produced by normalized player input.
create function public.mp_set_question_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.lookup ? '_questionVersion' then
    new.question_version := (new.lookup->>'_questionVersion')::integer;
    new.lookup := new.lookup - '_questionVersion';
  end if;
  return new;
end;
$$;
create trigger a_mp_question_version before insert on public.mp_rounds
  for each row execute function public.mp_set_question_version();

create function public.question_selection_context(p_actor uuid, p_offer uuid, p_room uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  selection_mode text;
  roster uuid[];
  recent text[];
begin
  if p_offer is not null then
    select o.mode into selection_mode
    from public.queue_offers o join public.queue_entries e on e.offer=o.id
    where o.id=p_offer and e.actor=p_actor and o.room_id is null and o.expires_at>statement_timestamp();
    if selection_mode is null then return null; end if;
    select array_agg(e.actor) into roster from public.queue_entries e where e.offer=p_offer;
  elsif p_room is not null then
    select mode into selection_mode from public.mp_rooms
    where id=p_room and host=p_actor and phase='lobby' and mode='private' and expires_at>statement_timestamp();
    if selection_mode is null then return null; end if;
    select array_agg(m.actor) into roster from public.mp_members m
    where m.room_id=p_room and not m.removed and not m.departed;
  else
    selection_mode := 'solo-enhanced';
    roster := array[p_actor];
  end if;

  -- Use only cards already reachable in play. Count distinct exposures per
  -- participant and room so a shared previous match matters to the full roster.
  select array_agg(q.prompt->>'id') into recent
  from unnest(roster) as participant(actor)
  cross join lateral (
    select r.id,r.phase,r.round
    from public.mp_members m join public.mp_rooms r on r.id=m.room_id
    cross join lateral (select max(q.closed_at) as last_closed from public.mp_rounds q where q.room_id=r.id) timing
    where m.actor=participant.actor and m.playing and r.expires_at>statement_timestamp()
      and (r.phase in ('question','reveal') or (r.phase='results' and timing.last_closed is not null))
    order by coalesce(r.deadline,timing.last_closed,m.joined_at) desc,r.id
    limit 3
  ) prior
  join public.mp_rounds q on q.room_id=prior.id
  where q.prompt->>'id' is not null and (q.closed_at is not null
    or (prior.phase in ('question','reveal') and q.number=prior.round));
  return jsonb_build_object('mode',selection_mode,'recent',coalesce(recent,'{}'::text[]));
end;
$$;

create index classic_sessions_recent_browser on public.classic_sessions(browser_hash, started_at desc);

create function public.classic_recent_question_ids(p_browser_hash text, p_user uuid) returns text[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(card.item->>'id'), '{}'::text[])
  from (
    select s.questions, s.game from public.classic_sessions s
    where (s.browser_hash=p_browser_hash or s.user_id=p_user) and s.expires_at>statement_timestamp()
    order by s.started_at desc,s.id limit 3
  ) recent
  cross join lateral jsonb_array_elements(recent.questions) with ordinality as card(item,number)
  where card.item->>'id' is not null and card.number<=(recent.game->>'index')::integer+1;
$$;

create function public.daily_recent_question_ids(p_day date) returns text[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(card->'prompt'->>'id'), '{}'::text[])
  from public.daily_challenge_decks d cross join lateral jsonb_array_elements(d.deck) card
  where d.day>=p_day-3 and d.day<p_day and card->'prompt'->>'id' is not null;
$$;

revoke all on function public.mp_set_question_version(), public.question_selection_context(uuid,uuid,uuid),
  public.classic_recent_question_ids(text,uuid), public.daily_recent_question_ids(date) from public,anon,authenticated;
grant execute on function public.question_selection_context(uuid,uuid,uuid),
  public.classic_recent_question_ids(text,uuid), public.daily_recent_question_ids(date) to service_role;

commit;
