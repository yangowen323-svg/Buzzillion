begin;

alter table public.mp_rooms add column mode text not null default 'private'
  check (mode in ('private','casual','ranked'));
alter table public.mp_members add column abandoned boolean not null default false;

create table public.queue_rules (
  mode text primary key check (mode in ('casual','ranked')),
  min_players int not null,
  target_players int not null default 6,
  max_players int not null default 6,
  guests boolean not null default false,
  check (2 <= min_players and min_players <= target_players and
         target_players <= max_players and max_players <= 12),
  check (mode <> 'ranked' or not guests)
);
insert into public.queue_rules values ('casual',2,6,6,true),('ranked',4,6,6,false);

create table public.rank_rules (
  singleton boolean primary key default true check (singleton),
  placement_matches int not null default 5 check (placement_matches between 1 and 20),
  provisional_k int not null default 48,
  mixed_k int not null default 32,
  established_k int not null default 24,
  pair_limit int not null default 2 check (pair_limit between 1 and 10),
  check (8 <= established_k and established_k <= mixed_k and mixed_k <= provisional_k and provisional_k <= 80)
);
insert into public.rank_rules default values;

create table public.queue_offers (
  id uuid primary key default gen_random_uuid(),
  mode text not null references public.queue_rules(mode),
  expires_at timestamptz not null,
  size int not null check (size between 2 and 12),
  room_id uuid references public.mp_rooms(id) on delete cascade
);
create index queue_pending_offers on public.queue_offers(expires_at) where room_id is null;
create table public.queue_entries (
  actor uuid primary key references auth.users(id) on delete cascade,
  ticket uuid not null default gen_random_uuid(),
  mode text not null references public.queue_rules(mode),
  name text not null check (name ~ '^[A-Za-z0-9_ -]{2,20}$'),
  guest boolean not null,
  joined_at timestamptz not null,
  seen_at timestamptz not null,
  offer uuid references public.queue_offers(id) on delete cascade,
  accepted boolean not null default false
);
create index queue_search_order on public.queue_entries(mode,joined_at,actor) where offer is null;
create index queue_search_expiry on public.queue_entries(seen_at) where offer is null;
create index queue_by_offer on public.queue_entries(offer) where offer is not null;
create table public.queue_cooldowns (
  actor uuid primary key references auth.users(id) on delete cascade,
  until_at timestamptz not null
);
create index queue_cooldowns_expiry on public.queue_cooldowns(until_at);

create table public.rank_players (
  user_id uuid primary key references public.profiles(user_id) on delete cascade,
  rating int not null default 1000 check (rating >= 0),
  peak int not null default 1000 check (peak >= rating),
  rated_matches int not null default 0,
  matches int not null default 0,
  wins int not null default 0,
  total_place bigint not null default 0
);
create index rank_player_rating on public.rank_players(rating desc,user_id) where rated_matches > 0;
create index rank_player_wins on public.rank_players(wins desc,user_id) where rated_matches > 0;
create table public.rank_matches (
  room_id uuid primary key,
  completed_at timestamptz not null,
  reason text not null check (reason in ('rated','low_participation','repeat_opponents')),
  repeat_pairs int not null check (repeat_pairs >= 0),
  flags text[] not null default '{}'
);
create index rank_flagged_recent on public.rank_matches(completed_at desc) where cardinality(flags)>0;
create table public.rank_results (
  room_id uuid not null references public.rank_matches(room_id) on delete cascade,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  completed_at timestamptz not null,
  place int not null,
  score int not null,
  correct int not null,
  abandoned boolean not null,
  rated boolean not null,
  before int not null,
  after int not null,
  primary key(room_id,user_id)
);
create index rank_result_recent on public.rank_results(user_id,completed_at desc,room_id desc);
create table public.rank_pairs (
  room_id uuid not null references public.rank_matches(room_id) on delete cascade,
  first_user uuid not null references public.profiles(user_id) on delete cascade,
  second_user uuid not null references public.profiles(user_id) on delete cascade,
  completed_at timestamptz not null,
  transfer int not null,
  eligible boolean not null,
  primary key(room_id,first_user,second_user),
  check (first_user < second_user)
);
create index rank_pair_frequency on public.rank_pairs(first_user,second_user,completed_at desc) where eligible;

create index leaderboard_classic_best on public.player_totals(best desc,user_id) where matches > 0;
create index leaderboard_classic_lifetime on public.player_totals(lifetime_score desc,user_id) where matches > 0;
create index leaderboard_category on public.player_categories(category, (round(correct::numeric*10000/nullif(total,0),0)) desc,user_id) where total >= 14;
create index leaderboard_public_names on public.profiles(username text_pattern_ops) where visibility='public';

do $$
declare t text;
begin
  foreach t in array array['queue_rules','rank_rules','queue_offers','queue_entries','queue_cooldowns',
    'rank_players','rank_matches','rank_results','rank_pairs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end;
$$;
create policy rank_player_owner on public.rank_players for select to authenticated using ((select auth.uid())=user_id);
create policy rank_result_owner on public.rank_results for select to authenticated using ((select auth.uid())=user_id);
grant select on public.rank_players, public.rank_results to authenticated;

create function public.rank_transfer(a int,b int,outcome numeric,k int,n int) returns int
language sql immutable strict set search_path='' as $$
  select round(k::numeric/(n-1)*(outcome - 1/(1+power(10::numeric,greatest(-2400,least(2400,b-a))/400.0))))::int;
$$;

create function public.rank_finish(r public.mp_rooms,t timestamptz,p_void boolean default false) returns void
language plpgsql set search_path='' as $$
<<review_flags>>
declare identities uuid[]; places int[]; points int[]; correct int[]; quit boolean[];
  current_rating int[]; deltas int[]; placement int[]; has_pair boolean[];
  rules public.rank_rules%rowtype; n int; i int; j int; live int; repeated int:=0;
  transfer int; allowed boolean; settlement_reason text; flags text[]:='{}'; participation boolean; last_chance timestamptz;
begin
  -- The shared engine holds the room row lock. The ledger is a second idempotency boundary.
  insert into public.rank_matches(room_id,completed_at,reason,repeat_pairs) values(r.id,t,'low_participation',0) on conflict do nothing;
  if not found then return; end if;
  select * into rules from public.rank_rules where singleton;
  select closed_at into last_chance from public.mp_rounds where room_id=r.id and number=r.round-1;

  with players as (
    select m.actor,s.score,s.correct,m.abandoned or
      (m.seen_at<=t-interval '30 seconds' and coalesce(m.seen_at<last_chance,false) and not exists(select 1 from public.mp_answers a
        where a.room_id=r.id and a.player=m.id and a.round>=r.round-1)) as did_quit
    from public.mp_standings(r.id) s join public.mp_members m on m.room_id=r.id and m.id=s.player
    join public.profiles p on p.user_id=m.actor
    where not m.guest
  ), ordered as (
    select *,case when did_quit and count(*) filter(where not did_quit) over()=0 then r.roster_size
      else rank() over(order by did_quit,case when did_quit then 0 else score end desc)::int end as place from players
  )
  select array_agg(actor order by actor),array_agg(place order by actor),array_agg(score order by actor),
    array_agg(o.correct order by actor),array_agg(did_quit order by actor),
    (count(*) filter(where not did_quit and o.correct>0))::int
  into identities,places,points,correct,quit,live from ordered o;
  n:=coalesce(cardinality(identities),0);
  if n=0 then return; end if;
  -- Use a consistent lock order even across different rooms and app instances.
  insert into public.rank_players(user_id) select unnest(identities) on conflict do nothing;
  perform 1 from public.rank_players where user_id=any(identities) order by user_id for update;
  select array_agg(rating order by user_id),array_agg(rated_matches order by user_id)
    into current_rating,placement from public.rank_players where user_id=any(identities);
  deltas:=array_fill(0,array[n]);
  has_pair:=array_fill(false,array[n]);
  participation:=not p_void and live>=greatest(2,(r.roster_size+1)/2);
  if participation then
    for i in 1..n-1 loop
      for j in i+1..n loop
        allowed:=(select count(*)<rules.pair_limit from public.rank_pairs
          where first_user=identities[i] and second_user=identities[j]
            and eligible and completed_at>t-interval '24 hours');
        transfer:=0;
        if allowed then
          transfer:=public.rank_transfer(current_rating[i],current_rating[j],
            case when places[i]<places[j] then 1 when places[i]=places[j] then 0.5 else 0 end,
            case when placement[i]<rules.placement_matches and placement[j]<rules.placement_matches then rules.provisional_k
              when placement[i]<rules.placement_matches or placement[j]<rules.placement_matches then rules.mixed_k else rules.established_k end,
            r.roster_size);
          -- Cap the payer, so the 0 floor never creates rating.
          transfer:=least(current_rating[j]+deltas[j],greatest(-current_rating[i]-deltas[i],transfer));
          deltas[i]:=deltas[i]+transfer;
          deltas[j]:=deltas[j]-transfer;
          has_pair[i]:=true;
          has_pair[j]:=true;
        else
          repeated:=repeated+1;
        end if;
        insert into public.rank_pairs values(r.id,identities[i],identities[j],t,transfer,allowed);
      end loop;
    end loop;
  end if;
  if repeated>0 then
    flags:=array_append(flags,'recent_opponents');
    if (select max(d) from unnest(deltas) d)>=12
      and (select max(d)*2>sum(greatest(0,d)) from unnest(deltas) d) then
      flags:=array_append(flags,'concentrated_gains');
    end if;
  end if;
  if (select count(*) from unnest(quit) q where q)>=2 then
    flags:=array_append(flags,'abandonment_cluster');
  end if;
  settlement_reason:=case when not participation then 'low_participation'
    when not(true=any(has_pair)) then 'repeat_opponents' else 'rated' end;
  update public.rank_matches set reason=settlement_reason,repeat_pairs=repeated,flags=review_flags.flags where room_id=r.id;
  for i in 1..n loop
    insert into public.rank_results values(r.id,identities[i],t,places[i],points[i],correct[i],quit[i],has_pair[i],
      current_rating[i],current_rating[i]+deltas[i]);
    update public.rank_players set rating=current_rating[i]+deltas[i],peak=greatest(peak,current_rating[i]+deltas[i]),
      matches=matches+1,rated_matches=rated_matches+case when has_pair[i] and not quit[i] then 1 else 0 end,
      wins=wins+case when has_pair[i] and not quit[i] and places[i]=1 then 1 else 0 end,
      total_place=total_place+places[i] where user_id=identities[i];
    if quit[i] then
      insert into public.queue_cooldowns as old values(identities[i],t+interval '10 minutes')
        on conflict(actor) do update set until_at=greatest(old.until_at,excluded.until_at);
    end if;
  end loop;
end;
$$;

create function public.queue_maintain(t timestamptz) returns void language plpgsql set search_path='' as $$
declare expired uuid[]; stale_room public.mp_rooms%rowtype;
begin
  -- A room abandoned by the full roster should not block everyone's next queue.
  for stale_room in select r.* from public.queue_offers o join public.mp_rooms r on r.id=o.room_id
    where r.phase not in ('lobby','results') and not exists (select 1 from public.mp_members m
      where m.room_id=r.id and m.playing and not m.departed and m.seen_at>t-interval '45 seconds')
    order by r.id limit 16 for update of r skip locked
  loop
    if stale_room.mode='ranked' then
      update public.mp_members set abandoned=true where room_id=stale_room.id and playing;
      perform public.rank_finish(stale_room,t,true);
    end if;
    update public.mp_rooms set phase='results',deadline=null,expires_at=least(expires_at,t+interval '30 minutes'),
      version=version+1 where id=stale_room.id;
  end loop;
  select array_agg(id) into expired from public.queue_offers
    where room_id is null and expires_at<=t;
  if expired is not null then
    update public.queue_entries set offer=null,accepted=false,seen_at=t
      where offer=any(expired) and accepted and joined_at>t-interval '5 minutes';
    delete from public.queue_offers where id=any(expired);
  end if;
  delete from public.queue_entries where offer is null
    and (joined_at<=t-interval '5 minutes' or seen_at<=t-interval '35 seconds');
  delete from public.queue_offers o using public.mp_rooms r where r.id=o.room_id
    and (r.phase='results' or r.expires_at<=t);
  delete from public.queue_cooldowns where until_at<=t;
end;
$$;

create function public.queue_form(p_mode text,t timestamptz) returns void
language plpgsql set search_path='' as $$
declare rules public.queue_rules%rowtype; anchor record; selected uuid[]; effective int; wanted int; offer_id uuid;
begin
  select * into rules from public.queue_rules where mode=p_mode;
  -- Examine up to 24 anchors so one isolated skill band does not block the queue.
  for anchor in select e.actor,e.joined_at,coalesce(p.rating,1000) as rating
    from public.queue_entries e left join public.rank_players p on p.user_id=e.actor
    where e.mode=p_mode and e.offer is null order by e.joined_at,e.actor limit 24 loop
    effective:=case when anchor.joined_at<=t-interval '60 seconds' then rules.min_players else rules.target_players end;
    wanted:=case when effective=rules.min_players and anchor.joined_at<=t-interval '60 seconds'
      then rules.max_players else rules.target_players end;
    select array_agg(pick.actor) into selected from (
      select e.actor from public.queue_entries e left join public.rank_players p on p.user_id=e.actor
      where e.mode=p_mode and e.offer is null and (p_mode='casual' or
        abs(coalesce(p.rating,1000)-anchor.rating)<=least(500,100+50*floor(extract(epoch from t-anchor.joined_at)/15)))
      order by (e.actor=anchor.actor) desc,e.joined_at,e.actor limit wanted
    ) pick;
    if coalesce(cardinality(selected),0)>=effective then
      insert into public.queue_offers(mode,expires_at,size)
        values(p_mode,t+interval '20 seconds',cardinality(selected)) returning id into offer_id;
      update public.queue_entries set offer=offer_id,accepted=false where actor=any(selected);
      return;
    end if;
  end loop;
end;
$$;

create function public.queue_launch(p_offer public.queue_offers,p_deck jsonb,t timestamptz) returns uuid
language plpgsql set search_path='' as $$
declare r uuid; first_user uuid; invite text; configured_guests boolean; attempt int;
begin
  if jsonb_typeof(p_deck) is distinct from 'array' or jsonb_array_length(p_deck)<>7 then return null; end if;
  select actor into first_user from public.queue_entries where offer=p_offer.id order by joined_at,actor limit 1;
  select guests into configured_guests from public.queue_rules where mode=p_offer.mode;
  -- Public room codes are internal, never accepted by the private join endpoint.
  for attempt in 1..10 loop
    select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789',1+floor(random()*32)::int,1),'')
      into invite from generate_series(1,6);
    insert into public.mp_rooms(code,created_by,create_request,host,settings,phase,round,roster_size,deadline,mode)
      values(invite,first_user,p_offer.id,first_user,
        jsonb_build_object('rounds',7,'seconds',25,'maxPlayers',p_offer.size,'guests',configured_guests,'filters','{}'::jsonb),
        'countdown',1,p_offer.size,t+interval '5 seconds',p_offer.mode)
      on conflict(code) do nothing returning id into r;
    exit when r is not null;
  end loop;
  if r is null then return null; end if;
  insert into public.mp_members(room_id,actor,name,guest,ready,playing,seen_at)
    select r,actor,name,guest,true,true,t from public.queue_entries where offer=p_offer.id;
  insert into public.mp_rounds(room_id,number,prompt,lookup,answers)
    select r,ord::int,item->'prompt',item->'lookup',item->'answers'
    from jsonb_array_elements(p_deck) with ordinality as deck(item,ord);
  update public.queue_offers set room_id=r where id=p_offer.id;
  return r;
end;
$$;

create function public.queue_action(p_actor uuid,p_guest boolean,p_action text,p_data jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare t timestamptz; e public.queue_entries%rowtype; o public.queue_offers%rowtype;
  rules public.queue_rules%rowtype; cooldown timestamptz; player_name text; result_room uuid; notice text;
begin
  -- The advisory lock spans assignment, acceptance, expiry and membership creation.
  perform pg_advisory_xact_lock(560930081);
  t:=clock_timestamp();
  perform public.queue_maintain(t);
  select * into e from public.queue_entries where actor=p_actor;
  if e.offer is not null then select * into o from public.queue_offers where id=e.offer; end if;
  if o.room_id is not null then
    if exists(select 1 from public.mp_members where room_id=o.room_id and actor=p_actor and departed) then
      return jsonb_build_object('state','idle','notice','active_abandoned','serverTime',t);
    end if;
    return jsonb_build_object('state','active','mode',o.mode,'roomId',o.room_id,'serverTime',t);
  end if;

  if p_action='join' and e.actor is null then
    select * into rules from public.queue_rules where mode=p_data->>'mode';
    if rules.mode is null then return jsonb_build_object('state','idle','notice','unavailable'); end if;
    if p_guest then
      if not rules.guests then return jsonb_build_object('state','idle','notice','verified_required'); end if;
      player_name:=p_data->>'name';
    else
      select username into player_name from public.profiles where user_id=p_actor;
      if player_name is null then return jsonb_build_object('state','idle','notice','profile_required'); end if;
    end if;
    if rules.mode='ranked' then
      select until_at into cooldown from public.queue_cooldowns where actor=p_actor and until_at>t;
      if cooldown is not null then return jsonb_build_object('state','idle','notice','cooldown','deadline',cooldown,'serverTime',t); end if;
    end if;
    insert into public.queue_entries(actor,mode,name,guest,joined_at,seen_at)
      values(p_actor,rules.mode,player_name,p_guest,t,t) returning * into e;
  elsif p_action='cancel' and e.actor is not null then
    if e.ticket::text is distinct from p_data->>'ticket' then
      notice:='search_changed';
    elsif e.offer is not null and e.offer::text is distinct from p_data->>'offer' then
      notice:='offer_changed';
    else
      delete from public.queue_entries where actor=p_actor;
      if o.id is not null then
        update public.queue_entries set offer=null,accepted=false,seen_at=t where offer=o.id;
        delete from public.queue_offers where id=o.id;
      end if;
      return jsonb_build_object('state','idle','serverTime',t);
    end if;
  elsif p_action='accept' then
    if o.id is null or o.id::text is distinct from p_data->>'offer' then
      notice:='offer_expired';
    else
      update public.queue_entries set accepted=true,seen_at=t where actor=p_actor;
      if (select count(*) from public.queue_entries where offer=o.id and accepted)=o.size then
        if o.mode<>'ranked' or p_data->>'bank'='wiki' then
          result_room:=public.queue_launch(o,p_data->'deck',t);
        end if;
        if result_room is not null then
          return jsonb_build_object('state','active','mode',o.mode,'roomId',result_room,'serverTime',t);
        end if;
        notice:='question_bank';
      end if;
    end if;
  end if;

  if e.actor is null then return jsonb_build_object('state','idle','notice',notice,'serverTime',t); end if;
  if e.offer is null then
    if e.seen_at<t-interval '4 seconds' then update public.queue_entries set seen_at=t where actor=p_actor; end if;
    perform public.queue_form(e.mode,t);
  end if;
  select * into e from public.queue_entries where actor=p_actor;
  if e.offer is not null then
    select * into o from public.queue_offers where id=e.offer;
    return jsonb_build_object('state','offered','mode',e.mode,'ticket',e.ticket,'offer',o.id,'ready',e.accepted,
      'deadline',o.expires_at,'serverTime',t,'joinedAt',e.joined_at,'notice',notice);
  end if;
  return jsonb_build_object('state','searching','mode',e.mode,'ticket',e.ticket,'serverTime',t,'joinedAt',e.joined_at,'notice',notice);
end;
$$;

-- Dispatch settlement from the existing timed lifecycle without changing private XP.
create or replace function public.mp_finish(r public.mp_rooms,t timestamptz) returns void language plpgsql set search_path = '' as $$
declare item record; reward integer; qualified integer;
begin
  if r.mode='ranked' then
    perform public.rank_finish(r,t);
    return;
  elsif r.mode='casual' then
    return;
  end if;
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

alter function public.mp_action(uuid,boolean,text,uuid,jsonb) rename to mp_action_private;
create function public.mp_action(p_actor uuid,p_guest boolean,p_action text,p_room uuid,p_data jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare r public.mp_rooms%rowtype; packet jsonb; result jsonb; placement_map jsonb; r_status public.rank_matches%rowtype;
begin
  if p_action='join' then
    select * into r from public.mp_rooms where code=p_data->>'code' for update;
    if r.id is null or r.mode<>'private' then
      return jsonb_build_object('error','room_unavailable');
    end if;
    return public.mp_action_private(p_actor,p_guest,p_action,p_room,p_data);
  end if;
  select * into r from public.mp_rooms where id=p_room for update;
  if r.id is null or r.mode='private' then
    return public.mp_action_private(p_actor,p_guest,p_action,p_room,p_data);
  end if;
  if r.expires_at<=clock_timestamp() or not exists(select 1 from public.mp_members
    where room_id=r.id and actor=p_actor and not removed and not departed) then
    return jsonb_build_object('error','room_unavailable');
  end if;
  if p_action not in ('sync','submit','leave') then
    packet:=public.mp_action_private(p_actor,p_guest,'sync',p_room,'{}');
    packet:=packet||jsonb_build_object('notice','public_locked');
  else
    if p_action='leave' and r.mode='ranked' then
      r:=public.mp_advance(r,clock_timestamp());
      if r.phase<>'results' then
        update public.mp_members set abandoned=true where room_id=r.id and actor=p_actor;
      end if;
    end if;
    packet:=public.mp_action_private(p_actor,p_guest,p_action,p_room,p_data);
  end if;
  if packet->'view' is null then return packet; end if;
  result:=((packet->'view')-'host'-'code')||jsonb_build_object('mode',r.mode);
  if r.mode='ranked' and result->>'phase'='results' then
    select * into r_status from public.rank_matches where room_id=r.id;
    select jsonb_object_agg(m.id,rr.place) into placement_map
      from public.rank_results rr join public.mp_members m on m.room_id=rr.room_id and m.actor=rr.user_id where rr.room_id=r.id;
    result:=jsonb_set(result,'{members}',coalesce((
      select jsonb_agg(member||jsonb_build_object('place',coalesce((placement_map->>(member->>'id'))::int,0))
        order by coalesce((placement_map->>(member->>'id'))::int,0),member->>'id')
      from jsonb_array_elements(result->'members') member
    ),'[]'::jsonb));
    result:=result||jsonb_build_object('rating',(
      select jsonb_build_object('before',rr.before,'after',rr.after,'rated',rr.rated,'abandoned',rr.abandoned,
        'reason',r_status.reason,'repeatPairs',r_status.repeat_pairs,'placements',p.rated_matches,
        'placementTarget',(select placement_matches from public.rank_rules where singleton))
      from public.rank_results rr join public.rank_players p on p.user_id=rr.user_id where rr.room_id=r.id and rr.user_id=p_actor));
  end if;
  return jsonb_set(packet,'{view}',result);
end;
$$;

create function public.leaderboard_read(p_metric text,p_category text,p_prefix text,p_username text,p_page int)
returns jsonb language plpgsql stable set search_path='' as $$
declare source text; result jsonb;
begin
  source:=case p_metric
    when 'rating' then 'select user_id, rating::bigint val from public.rank_players where rated_matches>0'
    when 'wins' then 'select user_id, wins::bigint val from public.rank_players where rated_matches>0 and wins>0'
    when 'classic' then 'select user_id, best::bigint val from public.player_totals where matches>0'
    when 'lifetime' then 'select user_id, lifetime_score val from public.player_totals where matches>0'
    when 'mastery' then 'select user_id, round(correct::numeric*10000/nullif(total,0),0)::bigint val from public.player_categories where category=$1 and total>=14'
  end;
  if source is null or p_page<1 or p_page>500 then return null; end if;
  execute format($query$
    with ranked as (
      select rank() over(order by v.val desc) as rank,p.username,p.avatar,v.val as value
      from (%s) v join public.profiles p on p.user_id=v.user_id where p.visibility='public'
    ), matches as (
      select * from ranked where starts_with(username,$2)
      order by rank,username offset ($4-1)*20 limit 21
    ), first_page as (
      select * from matches order by rank,username limit 20
    )
    select jsonb_build_object('rows',coalesce((select jsonb_agg(row_to_json(first_page) order by rank,username) from first_page),'[]'::jsonb),
      'more',(select count(*)>20 from matches),'player',(select row_to_json(ranked) from ranked where username=$3))
  $query$,source) into result using p_category,coalesce(p_prefix,''),p_username,p_page;
  return result;
end;
$$;

create function public.rank_overview(p_user uuid,p_page int) returns jsonb
language sql stable set search_path='' as $$
  with recent as (
    select room_id,completed_at,place,score,correct,abandoned,rated,before,after
    from public.rank_results where user_id=p_user and p_page between 1 and 500
    order by completed_at desc,room_id desc offset greatest(0,p_page-1)*12 limit 13
  ), matches as (select * from recent order by completed_at desc,room_id desc limit 12)
  select jsonb_build_object(
    'player',(select to_jsonb(p)-'user_id' from public.rank_players p where user_id=p_user),
    'placements',(select placement_matches from public.rank_rules where singleton),
    'matches',coalesce((select jsonb_agg(m order by completed_at desc,room_id desc) from matches m),'[]'::jsonb),
    'more',(select count(*)>12 from recent));
$$;

create function public.queue_cleanup() returns integer language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock(560930081);
  perform public.queue_maintain(clock_timestamp());
  return public.mp_cleanup();
end;
$$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and (left(p.proname,6)='queue_' or left(p.proname,5)='rank_'
      or p.proname in ('mp_action','mp_action_private','leaderboard_read'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end;
$$;
commit;
