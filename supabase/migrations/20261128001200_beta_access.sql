begin;

-- Beta entitlement is separate from player authentication and tied to one app origin.
create table public.beta_invites (
  id uuid primary key default gen_random_uuid(),
  digest text unique not null check (digest ~ '^[0-9a-f]{64}$'),
  origin text not null check (origin ~ '^(https://[a-z0-9.-]+|http://(localhost|127[.]0[.]0[.]1|\[::1\]))(:[0-9]{1,5})?$'
    and char_length(origin) <= 255),
  redeem_before timestamptz not null,
  access_until timestamptz not null,
  max_uses int not null check (max_uses between 1 and 25),
  uses int not null default 0 check (uses >= 0 and uses <= max_uses),
  issued_by uuid references auth.users(id) on delete set null,
  issued_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  check (isfinite(redeem_before) and isfinite(access_until) and redeem_before > issued_at and access_until >= redeem_before)
);
create index beta_invite_expiry on public.beta_invites(access_until);

create table public.beta_sessions (
  id uuid primary key default gen_random_uuid(),
  invite_id uuid not null references public.beta_invites(id) on delete cascade,
  digest text unique not null check (digest ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  replaced_at timestamptz,
  check (isfinite(expires_at) and expires_at > created_at)
);
create index beta_session_invite on public.beta_sessions(invite_id);
create index beta_session_expiry on public.beta_sessions(expires_at);

create table public.beta_feedback (
  id uuid primary key default gen_random_uuid(),
  session_id uuid references public.beta_sessions(id) on delete set null,
  request_id uuid not null,
  kind text not null check (kind in ('bug','feedback')),
  area text not null check (area in ('classic','multiplayer','ranked','enhanced','daily','seasons','cosmetics','account','other')),
  message text not null check (char_length(message) between 10 and 1500 and btrim(message)=message),
  created_at timestamptz not null default clock_timestamp(),
  unique(session_id,request_id)
);
create index beta_feedback_recent on public.beta_feedback(created_at);

create function public.beta_issue_invite(p_actor uuid,p_digest text,p_origin text,p_redeem_before timestamptz,
  p_access_until timestamptz,p_max_uses int) returns uuid
language plpgsql set search_path='' as $$
declare
  invite uuid;
  issued timestamptz := clock_timestamp();
begin
  perform 1 from public.season_admins where user_id=p_actor for share;
  if not found then raise exception 'Administrator required' using errcode='42501'; end if;
  if p_redeem_before <= issued or p_redeem_before > issued + interval '90 days'
      or p_access_until > issued + interval '180 days' then
    raise exception 'Invalid invitation window' using errcode='22023';
  end if;
  insert into public.beta_invites(digest,origin,redeem_before,access_until,max_uses,issued_by,issued_at)
  values(p_digest,p_origin,p_redeem_before,p_access_until,p_max_uses,p_actor,issued) returning id into invite;
  perform public.season_audit_write(p_actor,'beta.invite.issue',jsonb_build_object('inviteId',invite,
    'origin',p_origin,'redeemBefore',p_redeem_before,'accessUntil',p_access_until,'maxUses',p_max_uses));
  return invite;
end;
$$;

create function public.beta_revoke_invite(p_actor uuid,p_invite uuid) returns boolean
language plpgsql set search_path='' as $$
begin
  perform 1 from public.season_admins where user_id=p_actor for share;
  if not found then raise exception 'Administrator required' using errcode='42501'; end if;
  update public.beta_invites set revoked_at=clock_timestamp() where id=p_invite and revoked_at is null;
  if not found then return false; end if;
  perform public.season_audit_write(p_actor,'beta.invite.revoke',jsonb_build_object('inviteId',p_invite));
  return true;
end;
$$;

create function public.beta_redeem(p_code text,p_session text,p_origin text,p_previous text default null)
returns timestamptz language plpgsql set search_path='' as $$
declare
  invitation public.beta_invites%rowtype;
  redeemed_at timestamptz;
  session_expires timestamptz;
begin
  select * into invitation from public.beta_invites where digest=p_code and origin=p_origin for update;
  if not found then return null; end if;
  redeemed_at:=clock_timestamp();
  if invitation.revoked_at is not null or invitation.access_until<=redeemed_at then return null; end if;

  select expires_at into session_expires from public.beta_sessions where invite_id=invitation.id
    and digest=p_session and replaced_at is null and expires_at>redeemed_at
    and created_at>redeemed_at-interval '10 minutes';
  if found then return session_expires; end if;
  if invitation.redeem_before<=redeemed_at or invitation.uses>=invitation.max_uses then return null; end if;

  session_expires:=least(invitation.access_until,redeemed_at + interval '720 hours');
  insert into public.beta_sessions(invite_id,digest,expires_at,created_at)
  values(invitation.id,p_session,session_expires,redeemed_at);
  update public.beta_invites set uses=uses+1 where id=invitation.id;
  update public.beta_sessions as old set replaced_at=redeemed_at
    from public.beta_invites prior where old.invite_id=prior.id and prior.origin=p_origin
      and old.digest=p_previous and old.replaced_at is null;
  return session_expires;
end;
$$;

create function public.beta_session_valid(p_session text,p_origin text) returns boolean
language sql stable set search_path='' as $$
  select exists(
    select 1 from public.beta_sessions s join public.beta_invites i on s.invite_id=i.id
    where s.digest=p_session and i.origin=p_origin and s.replaced_at is null and i.revoked_at is null
      and s.expires_at>statement_timestamp() and i.access_until>statement_timestamp()
  );
$$;

create function public.beta_file_feedback(p_session text,p_origin text,p_request uuid,p_kind text,p_area text,p_message text)
returns boolean language plpgsql set search_path='' as $$
declare
  session uuid;
begin
  select s.id into session from public.beta_sessions s join public.beta_invites i on s.invite_id=i.id
    where s.digest=p_session and i.origin=p_origin and s.replaced_at is null and i.revoked_at is null
      and s.expires_at>clock_timestamp() and i.access_until>clock_timestamp()
    for share of i,s;
  if not found then return false; end if;
  insert into public.beta_feedback(session_id,request_id,kind,area,message)
  values(session,p_request,p_kind,p_area,p_message)
  on conflict(session_id,request_id) do nothing;
  return true;
end;
$$;

alter table public.beta_invites enable row level security;
alter table public.beta_sessions enable row level security;
alter table public.beta_feedback enable row level security;
revoke all on public.beta_invites,public.beta_sessions,public.beta_feedback from public,anon,authenticated;
grant select,insert,update on public.beta_invites,public.beta_sessions to service_role;
grant select,insert on public.beta_feedback to service_role;

revoke all on function public.beta_issue_invite(uuid,text,text,timestamptz,timestamptz,int),
  public.beta_revoke_invite(uuid,uuid),public.beta_redeem(text,text,text,text),public.beta_session_valid(text,text),
  public.beta_file_feedback(text,text,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.beta_issue_invite(uuid,text,text,timestamptz,timestamptz,int),
  public.beta_revoke_invite(uuid,uuid),public.beta_redeem(text,text,text,text),public.beta_session_valid(text,text),
  public.beta_file_feedback(text,text,uuid,text,text,text) to service_role;

commit;
