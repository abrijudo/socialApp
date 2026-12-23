-- Social Club: inventario de solo lectura. No devuelve datos de personas,
-- mensajes, códigos, claves, URLs privadas ni el cuerpo de las funciones.
-- Ejecutar solo en el proyecto elegido. No cambia tablas ni permisos.
with expected_tables(name) as (
  values ('profiles'), ('servers'), ('server_members'), ('channels'),
         ('channel_permissions'), ('messages'), ('invitations'), ('dm_channels'),
         ('dm_participants'), ('dm_messages'), ('friendships'),
         ('message_reactions'), ('link_metadata_cache')
), existing_tables as (
  select c.oid, c.relname, c.relrowsecurity, c.relforcerowsecurity, c.reltuples
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p')
), expected_functions(name) as (
  values ('redeem_invitation'), ('create_friend_server')
)
select jsonb_build_object(
  'tables', (
    select jsonb_agg(jsonb_build_object(
      'name', t.name,
      'exists', e.oid is not null,
      'estimated_rows_after_analyze', case when e.reltuples >= 0 then round(e.reltuples)::bigint end,
      'rls_enabled', e.relrowsecurity,
      'rls_forced', e.relforcerowsecurity,
      'policy_count', case when e.oid is not null then (select count(*) from pg_catalog.pg_policy p where p.polrelid = e.oid) end
    ) order by t.name)
    from expected_tables t left join existing_tables e on t.name = e.relname
  ),
  'required_columns', (
    select jsonb_agg(jsonb_build_object('table', v.tab, 'column', v.col, 'exists', a.attnum is not null))
    from (values ('profiles','last_login'), ('dm_messages','parent_message_id'),
      ('invitations','uses_count'), ('channel_permissions','can_join_voice'),
      ('channel_permissions','can_share_screen')) as v(tab,col)
    left join existing_tables e on e.relname = v.tab
    left join pg_catalog.pg_attribute a on a.attrelid=e.oid and a.attname=v.col
      and a.attnum > 0 and not a.attisdropped
  ),
  'functions', (
    select jsonb_agg(jsonb_build_object(
      'name', f.name, 'exists', p.oid is not null,
      'anon_can_execute', case when p.oid is not null then pg_catalog.has_function_privilege('anon', p.oid, 'execute') end,
      'authenticated_can_execute', case when p.oid is not null then pg_catalog.has_function_privilege('authenticated', p.oid, 'execute') end,
      'service_role_can_execute', case when p.oid is not null then pg_catalog.has_function_privilege('service_role', p.oid, 'execute') end
    ) order by f.name)
    from expected_functions f
    left join pg_catalog.pg_proc p on p.oid=to_regprocedure('public.' || f.name || '(text,text)')
  ),
  'realtime_tables', (select coalesce(jsonb_agg(t.tablename order by t.tablename), '[]'::jsonb)
    from pg_catalog.pg_publication_tables t where t.pubname='supabase_realtime' and t.schemaname='public'),
  'lookup_indexes', (
    select jsonb_agg(jsonb_build_object('name', i.name, 'valid', coalesce(x.indisvalid, false)) order by i.name)
    from (values ('idx_server_members_user_joined_server'), ('idx_dm_participants_user_channel'),
      ('idx_servers_created_by')) as i(name)
    left join pg_catalog.pg_index x on x.indexrelid = to_regclass('public.' || i.name)
  ),
  'migration_history_table_exists', to_regclass('supabase_migrations.schema_migrations') is not null
) as social_club_readiness;
