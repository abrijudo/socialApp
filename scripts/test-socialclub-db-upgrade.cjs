const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { PGlite } = require(process.env.PGLITE_PACKAGE || '@electric-sql/pglite');

const repo = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(repo, 'supabase', file), 'utf8');

async function main() {
  const db = new PGlite(); // in-memory only
  try {
    await db.exec(`create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
      create publication supabase_realtime;`);
    await db.exec(read('schema.sql').replace('create extension if not exists pgcrypto;', ''));
    const legacy = fs.readdirSync(path.join(repo, 'supabase', 'migrations'))
      .filter((name) => name.endsWith('.sql') && name <= '20260422120000_add_friendships.sql').sort();
    for (const name of legacy) await db.exec(read('migrations/' + name));
    await db.exec(`alter table public.channels disable row level security;
      alter table public.messages disable row level security;
      alter table public.profiles disable row level security;
      alter table public.server_members disable row level security;
      insert into public.profiles(user_id, username, display_name) values ('fixture', 'fixture', 'Fixture');
      insert into public.servers(id, name, created_by) values ('41c00000-0000-4000-8000-000000000001', 'Original', 'fixture');
      insert into public.server_members(server_id,user_id,role) values ('41c00000-0000-4000-8000-000000000001', 'fixture','owner');
      insert into public.channels(id,server_id,type,name,created_by) values ('41c00000-0000-4000-8000-000000000002', '41c00000-0000-4000-8000-000000000001', 'text', 'general','fixture');
      insert into public.messages(id,channel_id,author_id,body) values ('41c00000-0000-4000-8000-000000000003','41c00000-0000-4000-8000-000000000002','fixture','texto previo');
      insert into public.dm_channels(id) values ('41c00000-0000-4000-8000-000000000004');
      insert into public.dm_participants(dm_channel_id,user_id) values ('41c00000-0000-4000-8000-000000000004','fixture');
      insert into public.dm_messages(dm_channel_id,author_id,body) values ('41c00000-0000-4000-8000-000000000004','fixture','directo previo');
      create table public."Product"(id int primary key, label text);
      insert into public."Product" values (1,'tienda de prueba');`);

    const query = execFileSync(process.execPath, [path.join(__dirname, 'build-socialclub-db-upgrade.cjs')], { cwd: repo, encoding: 'utf8' });
    const dataFingerprint = `select
      (select jsonb_agg(to_jsonb(p)) from public.profiles p) as profiles,
      (select jsonb_agg(to_jsonb(s)) from public.server_members s) as members,
      (select jsonb_agg(to_jsonb(m) - 'parent_message_id') from public.messages m) as messages,
      (select jsonb_agg(to_jsonb(d) - 'parent_message_id') from public.dm_messages d) as dm,
      (select jsonb_agg(to_jsonb(s)) from public."Product" s) as shop`;
    const before = (await db.query(dataFingerprint)).rows;
    await db.exec(query);
    await db.exec(query); // Independently verify repeatability.
    assert.deepEqual((await db.query(dataFingerprint)).rows, before);
    const { social_club_readiness: inventory } = (await db.query(read('audit-readonly.sql'))).rows[0];
    assert(inventory.tables.every(t => t.exists && t.rls_enabled));
    assert(inventory.required_columns.every(c => c.exists));
    assert(inventory.functions.every(f => f.exists && !f.anon_can_execute && f.service_role_can_execute));
    assert(inventory.lookup_indexes.every(x => x.valid));
    console.log('PASS actualización repetida: datos previos, roles, mensajes directos y tienda de prueba intactos.');
  } finally { await db.close(); }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
