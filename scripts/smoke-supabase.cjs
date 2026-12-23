const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const dep = process.env.PGLITE_PACKAGE || '@electric-sql/pglite';
process.chdir(path.join(__dirname, '..'));
const { PGlite } = require(dep);
(async()=>{
const db = new PGlite(); // in-memory database; this script never connects to Supabase
await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create function auth.uid() returns uuid language sql as $$ select null::uuid $$; create publication supabase_realtime;');
const migrations=fs.readdirSync('supabase/migrations').filter(x=>x.endsWith('.sql')).sort().map(x=>'supabase/migrations/'+x);
for (const f of ['supabase/schema.sql',...migrations]){
// PGlite ships gen_random_uuid in core, without needing the pgcrypto extension.
let sql=fs.readFileSync(f,'utf8').replace('create extension if not exists pgcrypto;','');
try{await db.exec(sql);console.log('PASS',f)}catch(e){console.error('FAIL',f,e.message);throw e;}
}
await db.exec("insert into public.profiles(user_id, username, display_name) values ('owner-test','owner-test','Owner'),('friend-test','friend-test','Friend'); grant usage on schema public to service_role; alter role service_role bypassrls; grant select,insert,update on all tables in schema public to service_role; set role service_role;");
const [{outcome,new_server_id:id}]=(await db.query("select * from public.create_friend_server('owner-test','Prueba local')")).rows;assert.equal(outcome,'ok');
assert.deepEqual((await db.query("select type,name from public.channels where server_id=$1 order by position",[id])).rows,[{type:'text',name:'general'},{type:'voice',name:'voz-general'}]);
assert.equal((await db.query("select role from public.server_members where server_id=$1 and user_id='owner-test'",[id])).rows[0].role,'owner');
await db.query("insert into public.invitations (server_id,code,created_by,expires_at,max_uses) values ($1,'MOCK','owner-test',now()+ interval '1 day',1)",[id]);
for(const idArg of ['owner-test','friend-test','friend-test']){
 const [joined]=(await db.query("select * from public.redeem_invitation('MOCK',$1)",[idArg])).rows;
 assert.deepEqual(joined,{outcome:'ok',joined_server_id:id});}
assert.deepEqual((await db.query("select role from public.server_members where server_id=$1 order by user_id",[id])).rows,[{role:'member'},{role:'owner'}]);
assert.equal((await db.query("select uses_count from public.invitations where code='MOCK'")).rows[0].uses_count,1);
console.log('PASS flujos sintéticos de creación + canje + reintento + conservación de rol');
await db.exec('reset role;');
const {social_club_readiness: inventory} = (await db.query(fs.readFileSync('supabase/audit-readonly.sql', 'utf8'))).rows[0];
assert.equal(inventory.tables.length, 13);
assert(inventory.tables.every(t => t.exists && t.rls_enabled));
assert(inventory.required_columns.every(c => c.exists));
assert(inventory.functions.every(f => f.exists && !f.anon_can_execute && !f.authenticated_can_execute && f.service_role_can_execute));
assert(inventory.lookup_indexes.every(index => index.valid));
console.log('PASS inventario de solo lectura, permisos de las funciones e índices');
await db.exec(`
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to authenticated;
grant select on public.dm_participants,public.dm_channels,public.dm_messages to authenticated;
insert into public.profiles(user_id, username, display_name) values ('b3683399-3a8b-43f9-8066-47713e215c00','rls-member','RLS Member');
insert into public.server_members(server_id,user_id,role)
 values ('${id}','b3683399-3a8b-43f9-8066-47713e215c00','member');
insert into public.messages(channel_id,author_id,body)
 select c.id,'owner-test','Texto sintético' from public.channels c where c.server_id = '${id}' and c.type='text';
insert into public.dm_channels(id) values ('29a18f9d-8596-47a6-a2fc-fa97d50c5d98');
insert into public.dm_participants(dm_channel_id,user_id) values ('29a18f9d-8596-47a6-a2fc-fa97d50c5d98','b3683399-3a8b-43f9-8066-47713e215c00'),('29a18f9d-8596-47a6-a2fc-fa97d50c5d98','owner-test');
insert into public.dm_messages(dm_channel_id,author_id,body) values ('29a18f9d-8596-47a6-a2fc-fa97d50c5d98','owner-test','DM sintético');
set role authenticated;
set request.jwt.claim.sub = 'b3683399-3a8b-43f9-8066-47713e215c00';
`);
assert.equal((await db.query('select count(*)::int as n from public.channels where server_id=$1',[id])).rows[0].n,2);
assert.equal((await db.query("select count(*)::int as n from public.messages where author_id='owner-test'")).rows[0].n,1);
assert.equal((await db.query('select count(*)::int as n from public.server_members where server_id=$1',[id])).rows[0].n,3);
assert.equal((await db.query("select user_id from public.profiles where username='rls-member'")).rows[0].user_id,'b3683399-3a8b-43f9-8066-47713e215c00');
assert.equal((await db.query('select count(*)::int as n from public.dm_channels')).rows[0].n,1);
assert.equal((await db.query("select count(*)::int as n from public.dm_messages where author_id='owner-test'")).rows[0].n,1);
assert.equal((await db.query('select count(*)::int as n from public.dm_participants')).rows[0].n,1);
await db.exec('reset role;');
for(const t of ['channels','messages','profiles','server_members']){
 assert.deepEqual((await db.query("select has_table_privilege('authenticated',$1,'SELECT') as auth_select,has_table_privilege('anon',$1,'SELECT') as anon_select,has_table_privilege('authenticated',$1,'UPDATE') as auth_update",['public.'+t])).rows[0],{auth_select:true,anon_select:false,auth_update:false});
}
console.log('PASS usos autorizados sin recursion y metadatos de privilegios SQL');

await db.close();
})().catch(err=>{console.error(err.message); process.exitCode=1;});
