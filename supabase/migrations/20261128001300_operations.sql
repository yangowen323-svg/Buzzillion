begin;

-- Public profile pages query only published fields on the server. Authenticated
-- clients retain their existing row policy for their own profile.
revoke select on public.profiles from anon;
revoke select (username,avatar,visibility,created_at) on public.profiles from anon;
drop policy profile_public on public.profiles;

create index mp_rates_expiry on public.mp_rates(ends_at);

create function public.ops_gate(p_keys text[],p_limits integer[],p_seconds integer[]) returns boolean
language plpgsql set search_path = ''
as $$
declare
  bucket record;
  allowed boolean := true;
begin
  if cardinality(p_keys) is null or cardinality(p_keys) not between 1 and 8
    or cardinality(p_keys) is distinct from cardinality(p_limits)
    or cardinality(p_keys) is distinct from cardinality(p_seconds)
    or (select count(distinct k) from unnest(p_keys) k) <> cardinality(p_keys)
    or exists (
      select 1 from unnest(p_keys,p_limits,p_seconds) as b(key,max_hits,seconds)
      where b.key is null or b.key !~ '^[01][a-f0-9]{64}$'
        or b.max_hits is null or b.max_hits not between 1 and 10000
        or b.seconds is null or b.seconds not between 1 and 3600
    ) then
    raise exception 'Invalid operation rate buckets' using errcode = '22023';
  end if;

  for bucket in
    select * from unnest(p_keys,p_limits,p_seconds) as b(key,max_hits,seconds)
    order by b.key collate "C"
  loop
    -- Shared ceilings sort first. Rejected traffic does not allocate new
    -- identity buckets. Sorting also keeps concurrent row locking stable.
    if not public.mp_gate(bucket.key,bucket.max_hits,bucket.seconds) then
      allowed := false;
      exit;
    end if;
  end loop;

  -- Keep expired buckets bounded even when no multiplayer rooms are used.
  if random() < 0.02 then
    delete from public.mp_rates where key in (
      select r.key from public.mp_rates r where r.ends_at <= clock_timestamp()
      order by r.ends_at limit 200 for update skip locked
    );
  end if;
  return allowed;
end;
$$;

create function public.ops_health() returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.season_periods)
$$;

revoke all on function public.ops_gate(text[],integer[],integer[]),public.ops_health() from public,anon,authenticated;
grant execute on function public.ops_gate(text[],integer[],integer[]),public.ops_health() to service_role;

commit;
