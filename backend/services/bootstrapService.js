const { getSupabaseAdmin } = require('./supabaseAdmin');
const { listDmChannelSummaries } = require('../lib/apiHelpers');

async function ensureProfile({ userId, username, touchLastLogin = false }) {
  const sb = getSupabaseAdmin();
  const now = new Date().toISOString();
  const findProfile = () => sb.from('profiles').select('*').eq('user_id', userId).maybeSingle();
  const refreshLastLogin = () => sb.from('profiles').update({ last_login: now })
    .eq('user_id', userId).select('*').maybeSingle();
  const readExisting = touchLastLogin ? refreshLastLogin : findProfile;

  const existing = await readExisting();
  if (existing.error) throw existing.error;
  if (existing.data) return existing.data;

  const { data, error } = await sb
    .from('profiles')
    .upsert({
      user_id: userId,
      username: username.toLowerCase(),
      display_name: username,
      status: 'online',
      updated_at: now,
      last_login: now,
    }, { onConflict: 'user_id', ignoreDuplicates: true })
    .select('*')
    .maybeSingle();

  if (error) {
    const code = error.code;
    const msg = String(error.message || '');
    if (code === '23505' || /profiles_username|duplicate key.*username/i.test(msg)) {
      // If another request has just provisioned this same account, keep its
      // profile; otherwise the requested username is genuinely occupied.
      const concurrent = await readExisting();
      if (concurrent.error) throw concurrent.error;
      if (concurrent.data) return concurrent.data;
      throw new Error('El nombre está escogido, elige otro.');
    }
    throw error;
  }
  if (data) return data;

  const concurrent = await readExisting();
  if (concurrent.error) throw concurrent.error;
  if (!concurrent.data) throw new Error('No se pudo cargar el perfil.');
  return concurrent.data;
}


async function listMemberServers(sb, userId) {
  const { data: memberships, error } = await sb.from('server_members')
    .select('server_id')
    .eq('user_id', userId)
    .order('joined_at', { ascending: true })
    .order('server_id', { ascending: true });
  if (error) throw error;
  const ids = [...new Set((memberships || []).map((row) => row.server_id).filter(Boolean))];
  if (!ids.length) return [];
  const { data: rows, error: serverError } = await sb.from('servers').select('*').in('id', ids);
  if (serverError) throw serverError;
  const byId = new Map((rows || []).map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

async function getBootstrapPayload({ userId, username, requestedServerId, preferredServerId }) {
  const sb = getSupabaseAdmin();
  const profile = await ensureProfile({ userId, username, touchLastLogin: true });
  const servers = await listMemberServers(sb, userId);
  const serverId = requestedServerId
    ? servers.find((item) => item.id === requestedServerId)?.id
    : (servers.find((item) => item.id === preferredServerId) ?? servers[0])?.id;
  if (!serverId) {
    const dmChannels = await listDmChannelSummaries(sb, userId);
    return { profile, servers, server: null, channels: [], membership: null, members: [], dmChannels };
  }

  const [{ data: server, error: serverError }, { data: channels, error: channelsError }, { data: membership, error: memberError }, { data: members, error: membersError }] = await Promise.all([
    sb.from('servers').select('*').eq('id', serverId).single(),
    sb.from('channels').select('*').eq('server_id', serverId).eq('is_archived', false).order('position', { ascending: true }),
    sb.from('server_members').select('role').eq('server_id', serverId).eq('user_id', userId).single(),
    sb.from('server_members').select('user_id, role, joined_at').eq('server_id', serverId).order('joined_at', { ascending: true }),
  ]);

  if (serverError) throw serverError;
  if (channelsError) throw channelsError;
  if (memberError) throw memberError;
  if (membersError) throw membersError;
  if (!server || !server.id) throw new Error('Servidor no encontrado.');

  const memberIds = (members || []).filter(m => m && m.user_id).map(m => m.user_id);
  let profileMap = {};
  if (memberIds.length) {
    const { data: memberProfiles, error: profilesErr } = await sb
      .from('profiles')
      .select('user_id, username, display_name, avatar_url, status, bio, updated_at, last_login')
      .in('user_id', memberIds);
    if (profilesErr) throw profilesErr;
    profileMap = Object.fromEntries((memberProfiles || []).filter(p => p && p.user_id).map(p => [p.user_id, p]));
  }

  const enrichedMembers = (members || []).filter(m => m && m.user_id).map(m => ({
    ...m,
    profile: profileMap[m.user_id] || null,
  }));

  const safeChannels = (channels || []).filter(c => c && c.id);
  const dmChannels = await listDmChannelSummaries(sb, userId);
  return { profile, servers, server, channels: safeChannels, membership, members: enrichedMembers, dmChannels };
}

module.exports = { ensureProfile, getBootstrapPayload };
