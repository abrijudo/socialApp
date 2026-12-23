-- These are additive: no rewrite, data migration, uniqueness or RLS change.
-- The PK begins with server_id, whereas bootstrap lists memberships by user.
create index if not exists idx_server_members_user_joined_server
  on public.server_members (user_id, joined_at, server_id);

-- The DM PK begins with dm_channel_id; the inbox starts from the user.
create index if not exists idx_dm_participants_user_channel
  on public.dm_participants (user_id, dm_channel_id);

-- create_friend_server enforces its per-account cap by created_by.
create index if not exists idx_servers_created_by
  on public.servers (created_by);
