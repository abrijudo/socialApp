-- Phase 1: retain the existing service API and application reads, while
-- restricting direct authenticated reads and removing client write privileges.
begin;

create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;
grant usage on schema app_private to authenticated;

-- Security boundary: execute as the trusted migration owner to look up
-- membership without invoking the membership table's own policy recursively.
-- row_security=off raises rather than silently filtering if ownership/BYPASSRLS
-- is misconfigured. No user id or role is accepted from callers.
create or replace function app_private.is_current_user_server_member(p_server_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
set row_security = off
as $$
  select exists (
    select 1 from public.server_members sm
    where sm.server_id = p_server_id
      and sm.user_id = (select auth.uid()::text)
  )
$$;
revoke all on function app_private.is_current_user_server_member(uuid) from public, anon, authenticated;
grant execute on function app_private.is_current_user_server_member(uuid) to authenticated;

alter table public.channels enable row level security;
alter table public.messages enable row level security;
alter table public.profiles enable row level security;
alter table public.server_members enable row level security;

revoke insert, update, delete, truncate on
  public.channels, public.messages, public.profiles, public.server_members
  from public, anon, authenticated;
revoke select on public.channels, public.messages, public.profiles, public.server_members from public, anon;
grant select on public.channels, public.messages, public.profiles, public.server_members to authenticated;

drop policy if exists social_club_membership_select on public.server_members;
create policy social_club_membership_select on public.server_members
  for select to authenticated
  using (app_private.is_current_user_server_member(server_id));
drop policy if exists social_club_membership_guard on public.server_members;
create policy social_club_membership_guard on public.server_members
  as restrictive for select to authenticated
  using (app_private.is_current_user_server_member(server_id));

drop policy if exists members_can_read_channels on public.channels;
create policy members_can_read_channels on public.channels
  for select to authenticated
  using (app_private.is_current_user_server_member(server_id));
drop policy if exists social_club_channels_guard on public.channels;
create policy social_club_channels_guard on public.channels
  as restrictive for select to authenticated
  using (app_private.is_current_user_server_member(server_id));

drop policy if exists members_can_read_messages on public.messages;
create policy members_can_read_messages on public.messages
  for select to authenticated
  using (exists (select 1 from public.channels c where c.id = channel_id));
drop policy if exists social_club_messages_guard on public.messages;
create policy social_club_messages_guard on public.messages
  as restrictive for select to authenticated
  using (exists (select 1 from public.channels c where c.id = channel_id));

-- Compatibility: authenticated clients search usernames and consume profile
-- updates. Anonymous clients must not receive the profile catalogue.
drop policy if exists read_profiles on public.profiles;
create policy read_profiles on public.profiles
  for select to authenticated using ((select auth.uid()) is not null);
drop policy if exists social_club_profiles_guard on public.profiles;
create policy social_club_profiles_guard on public.profiles
  as restrictive for select to authenticated using ((select auth.uid()) is not null);

commit;
