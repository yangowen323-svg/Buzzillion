begin;

create table public.cos_catalog (
  id text primary key check (id ~ '^[a-z]+(-[a-z]+)+$'),
  collection text not null check (collection in ('first-bloom','golden-hive','crimson-swarm',
    'diamond-hive','gummy-glow','neon-pollen','royal-keeper')),
  slot text not null check (slot in ('avatar','frame','banner','title','theme','reveal','rank')),
  enabled boolean not null default true,
  unique (id,slot)
);

insert into public.cos_catalog(id,collection,slot)
select collection||'-'||slot,collection,slot
from unnest(array['first-bloom','golden-hive','crimson-swarm','diamond-hive','gummy-glow','neon-pollen',
  'royal-keeper']) as collections(collection)
cross join unnest(array['avatar','frame','banner','title','theme','reveal','rank']) as slots(slot);
insert into public.cos_catalog(id,collection,slot) values ('first-bloom-crown','first-bloom','title');

-- Lifetime ownership is independent of season records. The first grant keeps its original source.
create table public.cos_ownership (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  cosmetic_id text not null references public.cos_catalog(id),
  source text not null check (char_length(source) between 1 and 160 and btrim(source) = source),
  acquired_at timestamptz not null default now(),
  primary key (user_id,cosmetic_id)
);

create index cos_ownership_recent on public.cos_ownership(acquired_at desc,user_id,cosmetic_id);

create table public.cos_equipped (
  user_id uuid not null,
  slot text not null,
  cosmetic_id text not null,
  equipped_at timestamptz not null default now(),
  primary key (user_id,slot),
  foreign key (user_id,cosmetic_id) references public.cos_ownership(user_id,cosmetic_id) on delete cascade,
  foreign key (cosmetic_id,slot) references public.cos_catalog(id,slot)
);

create function public.cos_grant(p_user uuid,p_cosmetic text,p_source text) returns boolean
language plpgsql set search_path='' as $$
begin
  -- An enabled flag only controls rendering and equipment. Players keep earned awards.
  insert into public.cos_ownership(user_id,cosmetic_id,source)
  select p_user,id,p_source from public.cos_catalog where id=p_cosmetic
  on conflict(user_id,cosmetic_id) do nothing;
  return found;
end;
$$;

-- Free profile and verified Classic achievement awards. Guest imports do not produce these rows.
create function public.cos_award_profile() returns trigger
language plpgsql set search_path='' as $$
begin
  perform public.cos_grant(new.user_id,'first-bloom-avatar','profile');
  return new;
end;
$$;
create trigger cos_profile_award after insert on public.profiles
for each row execute function public.cos_award_profile();

create function public.cos_award_achievement() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.key='first-flight' then
    perform public.cos_grant(new.user_id,'first-bloom-frame','achievement:first-flight');
  elsif new.key='perfect-hive' then
    perform public.cos_grant(new.user_id,'golden-hive-banner','achievement:perfect-hive');
  end if;
  return new;
end;
$$;
create trigger cos_achievement_award after insert on public.player_achievements
for each row when (new.key in ('first-flight','perfect-hive'))
execute function public.cos_award_achievement();

insert into public.cos_ownership(user_id,cosmetic_id,source,acquired_at)
select user_id,'first-bloom-avatar','profile',now() from public.profiles
union all
select user_id,case key when 'first-flight' then 'first-bloom-frame' else 'golden-hive-banner' end,
  'achievement:'||key,now()
from public.player_achievements where key in ('first-flight','perfect-hive')
on conflict(user_id,cosmetic_id) do nothing;

create function public.cos_enabled_state() returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(id,enabled),'{}'::jsonb) from public.cos_catalog;
$$;

create function public.cos_equipped_state(p_user uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(e.slot,e.cosmetic_id),'{}'::jsonb)
  from public.cos_equipped e join public.cos_catalog c on c.id=e.cosmetic_id
  where e.user_id=p_user and c.enabled;
$$;

create function public.cos_player_presentation(p_user uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'equipped',public.cos_equipped_state(p_user),
    'reducedMotion',coalesce((select reduced_motion from public.player_preferences where user_id=p_user),false)
  );
$$;

create function public.cos_public_equipped(p_username text) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(e.slot,e.cosmetic_id),'{}'::jsonb)
  from public.profiles p
  join public.cos_equipped e on e.user_id=p.user_id
  join public.cos_catalog c on c.id=e.cosmetic_id
  where p.username=p_username and p.visibility='public' and c.enabled
    and e.slot in ('avatar','frame','banner','title','rank');
$$;

create function public.cos_player_state(p_user uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'enabled',public.cos_enabled_state(),
    'equipped',public.cos_equipped_state(p_user),
    'savedEquipment',coalesce((select jsonb_object_agg(slot,cosmetic_id)
      from public.cos_equipped where user_id=p_user),'{}'::jsonb),
    'ownership',coalesce((select jsonb_agg(jsonb_build_object('cosmeticId',cosmetic_id,'source',source,
      'acquiredAt',acquired_at) order by acquired_at,cosmetic_id)
      from public.cos_ownership where user_id=p_user),'[]'::jsonb),
    'reducedMotion',coalesce(prefs.reduced_motion,false))
  from public.profiles p left join public.player_preferences prefs on prefs.user_id=p.user_id
  where p.user_id=p_user;
$$;

create function public.cos_equip(p_user uuid,p_slot text,p_cosmetic text) returns text
language plpgsql set search_path='' as $$
begin
  if p_slot is null or p_slot not in ('avatar','frame','banner','title','theme','reveal','rank') then
    return 'invalid_slot';
  end if;
  -- One equipment change at a time per profile, including an equip racing a clear.
  perform 1 from public.profiles where user_id=p_user for no key update;
  if not found then return 'no_profile'; end if;
  if p_cosmetic is null then
    delete from public.cos_equipped where user_id=p_user and slot=p_slot;
    return 'ok';
  end if;
  perform 1 from public.cos_catalog where id=p_cosmetic and slot=p_slot and enabled for share;
  if not found then return 'unavailable'; end if;
  perform 1 from public.cos_ownership where user_id=p_user and cosmetic_id=p_cosmetic;
  if not found then return 'not_owned'; end if;
  insert into public.cos_equipped(user_id,slot,cosmetic_id) values(p_user,p_slot,p_cosmetic)
  on conflict(user_id,slot) do update set cosmetic_id=excluded.cosmetic_id,equipped_at=now()
    where cos_equipped.cosmetic_id is distinct from excluded.cosmetic_id;
  return 'ok';
end;
$$;

create function public.cos_set_enabled(p_user uuid,p_cosmetic text,p_enabled boolean) returns text
language plpgsql set search_path='' as $$
declare previous boolean;
begin
  perform 1 from public.season_admins where user_id=p_user for share;
  if not found then return 'forbidden'; end if;
  if p_enabled is null then return 'invalid'; end if;
  select enabled into previous from public.cos_catalog where id=p_cosmetic for no key update;
  if not found then return 'missing'; end if;
  if previous is distinct from p_enabled then
    update public.cos_catalog set enabled=p_enabled where id=p_cosmetic;
    perform public.season_audit_write(p_user,'cosmetics.set_enabled',jsonb_build_object(
      'cosmeticId',p_cosmetic,'previousEnabled',previous,'enabled',p_enabled));
  end if;
  return 'ok';
end;
$$;

alter table public.cos_catalog enable row level security;
alter table public.cos_ownership enable row level security;
alter table public.cos_equipped enable row level security;
revoke all on public.cos_catalog,public.cos_ownership,public.cos_equipped from public,anon,authenticated;
grant all on public.cos_catalog,public.cos_ownership,public.cos_equipped to service_role;

revoke all on function public.cos_grant(uuid,text,text),public.cos_award_profile(),public.cos_award_achievement(),
  public.cos_enabled_state(),public.cos_equipped_state(uuid),public.cos_player_presentation(uuid),public.cos_public_equipped(text),
  public.cos_player_state(uuid),public.cos_equip(uuid,text,text),public.cos_set_enabled(uuid,text,boolean)
from public,anon,authenticated;
grant execute on function public.cos_grant(uuid,text,text),public.cos_award_profile(),public.cos_award_achievement(),
  public.cos_enabled_state(),public.cos_equipped_state(uuid),public.cos_player_presentation(uuid),public.cos_public_equipped(text),
  public.cos_player_state(uuid),public.cos_equip(uuid,text,text),public.cos_set_enabled(uuid,text,boolean)
to service_role;

commit;
