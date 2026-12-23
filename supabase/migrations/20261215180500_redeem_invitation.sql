-- Redeem an invitation atomically. Only the authenticated API's service role
-- can supply a user id; direct client roles have no EXECUTE privilege.
create or replace function public.redeem_invitation(p_code text, p_user_id text)
returns table (outcome text, joined_server_id uuid)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  invite public.invitations%rowtype;
  inserted_rows integer;
begin
  select i.* into invite
    from public.invitations as i
    where i.code = p_code
    for update;
  if not found then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;

  if exists (
    select 1 from public.server_members as sm
    where sm.server_id = invite.server_id and sm.user_id = p_user_id
  ) then
    return query select 'ok'::text, invite.server_id;
    return;
  end if;

  if invite.expires_at <= now() then
    return query select 'expired'::text, null::uuid;
    return;
  end if;

  if invite.max_uses is not null and invite.uses_count >= invite.max_uses then
    return query select 'exhausted'::text, null::uuid;
    return;
  end if;

  insert into public.server_members (server_id, user_id, role)
    values (invite.server_id, p_user_id, 'member')
    on conflict (server_id, user_id) do nothing;
  get diagnostics inserted_rows = row_count;

  if inserted_rows = 1 then
    update public.invitations as i set uses_count = i.uses_count + 1
      where i.id = invite.id;
  end if;

  return query select 'ok'::text, invite.server_id;
end;
$$;

revoke all on function public.redeem_invitation(text, text) from public, anon, authenticated;
grant execute on function public.redeem_invitation(text, text) to service_role;
