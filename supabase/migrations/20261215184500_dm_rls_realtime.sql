-- Phase 2: remove the self-referencing DM policy and match the actual
-- Postgres Changes subscriptions. Keep writes in the trusted service API.
begin;

alter table public.dm_participants enable row level security;
alter table public.dm_channels enable row level security;
alter table public.dm_messages enable row level security;

drop policy if exists members_read_dm_participants on public.dm_participants;
create policy members_read_dm_participants on public.dm_participants
  for select to authenticated using (user_id = (select auth.uid()::text));
drop policy if exists social_club_dm_participants_guard on public.dm_participants;
create policy social_club_dm_participants_guard on public.dm_participants
  as restrictive for select to authenticated using (user_id = (select auth.uid()::text));

drop policy if exists members_read_dm on public.dm_channels;
create policy members_read_dm on public.dm_channels
  for select to authenticated using (exists (
    select 1 from public.dm_participants dp
    where dp.dm_channel_id = public.dm_channels.id and dp.user_id = (select auth.uid()::text)
  ));

drop policy if exists members_read_dm_messages on public.dm_messages;
create policy members_read_dm_messages on public.dm_messages
  for select to authenticated using (exists (
    select 1 from public.dm_participants dp
    where dp.dm_channel_id = public.dm_messages.dm_channel_id and dp.user_id = (select auth.uid()::text)
  ));
drop policy if exists social_club_dm_messages_guard on public.dm_messages;
create policy social_club_dm_messages_guard on public.dm_messages
  as restrictive for select to authenticated using (exists (
    select 1 from public.dm_participants dp
    where dp.dm_channel_id = public.dm_messages.dm_channel_id and dp.user_id = (select auth.uid()::text)
  ));

do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise exception 'Missing Supabase publication supabase_realtime';
  end if;
  foreach t in array array['servers','channels','messages','server_members',
                           'profiles','dm_messages','friendships','message_reactions']
  loop
    if not exists (
      select 1 from pg_publication_tables p
      where p.pubname = 'supabase_realtime' and p.schemaname = 'public' and p.tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end
$$;

commit;
