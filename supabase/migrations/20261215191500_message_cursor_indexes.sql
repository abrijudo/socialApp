-- Same order as the message history cursor; does not alter existing rows.
create index if not exists idx_messages_channel_time_id
  on public.messages (channel_id, created_at desc, id desc);
create index if not exists idx_dm_messages_channel_time_id
  on public.dm_messages (dm_channel_id, created_at desc, id desc);
