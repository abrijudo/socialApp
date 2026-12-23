const { AccessToken, TrackSource } = require('livekit-server-sdk');
const { getSupabaseAdmin } = require('../services/supabaseAdmin');

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const roomPattern = new RegExp(`^(${uuid}):(${uuid})$`, 'i');

// Keep the defaults in sync with canPerform in routes/api.js: unless
// explicitly overridden for the member's role, a channel permits these actions.
function voicePublishSources(permissions) {
  const sources = [TrackSource.MICROPHONE];
  if (permissions?.can_use_webcam !== false) sources.push(TrackSource.CAMERA);
  if (permissions?.can_share_screen !== false) {
    sources.push(TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
  }
  return sources;
}

async function getLiveKitToken(req, res) {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const wsUrl = process.env.LIVEKIT_URL;

  if (!apiKey || !apiSecret || !wsUrl) {
    return res.status(500).json({ error: 'LiveKit no configurado.' });
  }

  const roomMatch = typeof req.query.room === 'string' && roomPattern.exec(req.query.room);
  if (!roomMatch) return res.status(400).json({ error: 'Sala de voz no válida.' });

  const [, serverId, channelId] = roomMatch;
  const sb = getSupabaseAdmin();
  const { data: membership, error: memberError } = await sb
    .from('server_members')
    .select('role')
    .eq('server_id', serverId)
    .eq('user_id', req.userId)
    .maybeSingle();
  if (memberError) throw memberError;
  if (!membership?.role) {
    return res.status(403).json({ error: 'No eres miembro de este servidor.' });
  }

  const { data: channel, error: channelError } = await sb
    .from('channels')
    .select('id, server_id')
    .eq('id', channelId)
    .eq('server_id', serverId)
    .eq('type', 'voice')
    .eq('is_archived', false)
    .maybeSingle();
  if (channelError) throw channelError;
  if (!channel) return res.status(404).json({ error: 'Canal de voz no encontrado.' });

  const { data: permissions, error: permissionError } = await sb
    .from('channel_permissions')
    .select('can_join_voice, can_use_webcam, can_share_screen')
    .eq('channel_id', channel.id)
    .eq('role', membership.role)
    .maybeSingle();
  if (permissionError) throw permissionError;
  if (permissions?.can_join_voice === false) {
    return res.status(403).json({ error: 'No tienes permiso para unirte a este canal de voz.' });
  }

  const { data: profile, error: profileError } = await sb
    .from('profiles')
    .select('display_name, username')
    .eq('user_id', req.userId)
    .maybeSingle();
  if (profileError) throw profileError;

  const at = new AccessToken(apiKey, apiSecret, {
    identity: req.userId,
    name: (profile?.display_name || profile?.username || 'Usuario').slice(0, 20),
    ttl: 3600,
  });

  at.addGrant({
    room: `${channel.server_id}:${channel.id}`,
    roomJoin: true,
    canPublish: true,
    canPublishSources: voicePublishSources(permissions),
    canSubscribe: true,
    canPublishData: false,
  });

  const token = await at.toJwt();
  return res.json({ token, url: wsUrl });
}

module.exports = { getLiveKitToken };
