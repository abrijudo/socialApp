-- Create a workspace, its first owner and both default channels together.
create or replace function public.create_friend_server(p_owner_id text, p_name text)
returns table (outcome text, new_server_id uuid)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  created_server_id uuid;
  clean_name text := btrim(p_name);
begin
  if clean_name is null or char_length(clean_name) not between 2 and 40 then
    return query select 'invalid_name'::text, null::uuid;
    return;
  end if;

  -- Serialize creations per owner so concurrent requests can't bypass the cap.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('create_friend_server:' || p_owner_id, 0));
  if not exists (select 1 from public.profiles as p where p.user_id = p_owner_id) then
    return query select 'profile_required'::text, null::uuid;
    return;
  end if;

  if (select count(*) from public.servers as s where s.created_by = p_owner_id) >= 5 then
    return query select 'server_limit'::text, null::uuid;
    return;
  end if;

  insert into public.servers (name, created_by)
    values (clean_name, p_owner_id)
    returning id into created_server_id;

  insert into public.server_members (server_id, user_id, role)
    values (created_server_id, p_owner_id, 'owner');

  insert into public.channels (server_id, type, name, position, created_by)
    values (created_server_id, 'text', 'general', 1, p_owner_id),
           (created_server_id, 'voice', 'voz-general', 2, p_owner_id);

  return query select 'ok'::text, created_server_id;
end;
$$;

revoke all on function public.create_friend_server(text, text) from public, anon, authenticated;
grant execute on function public.create_friend_server(text, text) to service_role;
