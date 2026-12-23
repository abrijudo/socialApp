const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', 'supabase', 'migrations');

// Reviewed target: existing Social Club schema. This emits SQL only and
// never opens a database connection. Do not use on an empty workspace.
const history = [
  '20260423120000_rls_scoped_read_policies.sql',
  '20260424120000_link_metadata_cache.sql',
  '20260425120000_dm_messages_parent_message_id.sql',
  '20260905120000_realtime_message_reactions.sql',
  '20261215180500_redeem_invitation.sql',
  '20261215181500_create_friend_server.sql',
  '20261215182500_membership_lookup_indexes.sql',
  '20261215183500_private_workspace_rls.sql',
  '20261215184500_dm_rls_realtime.sql',
  '20261215191500_message_cursor_indexes.sql',
];

function sqlFor(filename) {
  // Two migrations provide their own outer transactions. Internal procedural
  // BEGIN/END blocks are not touched. Bundle into one transaction so there is
  // no gap between historic DM policy and the corrected policy.
  const source = fs.readFileSync(path.join(root, filename), 'utf8');
  const stripped = source.replace(/^((?:--[^\r\n]*\r?\n|\r?\n)*)begin;\r?\n/i, '$1')
    .replace(/\r?\ncommit;\s*$/i, '').trimEnd();
  // Historically this file only dropped the older policy name. Include the
  // current name too so applying to a partially migrated project is safe.
  const legacyRls = filename === '20260423120000_rls_scoped_read_policies.sql';
  return legacyRls ? stripped.replace(
    'create policy "invitations_select_creator_or_server_admin" on public.invitations',
    'drop policy if exists "invitations_select_creator_or_server_admin" on public.invitations;\ncreate policy "invitations_select_creator_or_server_admin" on public.invitations',
  ) : stripped;
}

const preflight = `begin;
set local lock_timeout = '4s';
set local statement_timeout = '120s';
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('social-club-incremental-release', 0));

do $guard$
declare
  relation_name text;
begin
  foreach relation_name in array array['profiles','servers','server_members',
      'channels','channel_permissions','messages','dm_channels','dm_participants',
      'dm_messages','friendships']
  loop
    if pg_catalog.to_regclass('public.' || relation_name) is null then
      raise exception 'Unexpected schema: missing Social Club table %', relation_name;
    end if;
  end loop;
  if not exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    raise exception 'Unexpected schema: Supabase realtime publication unavailable';
  end if;
end
$guard$;`;

process.stdout.write([
  '-- Reviewed local bundle; verify project, backup and staging before use.',
  '-- Reported history may use different IDs. This script does not reset or edit migration history.',
  preflight,
  ...history.map((name) => `\n-- ${name}\n${sqlFor(name)}`),
  '\ncommit;\n',
].join('\n'));
