const { RoomServiceClient } = require('livekit-server-sdk');

const CAMERA_SOURCE = 1; // livekit.TrackSource.CAMERA
const MIC_SOURCE = 2; // livekit.TrackSource.MICROPHONE
const SCREEN_SOURCE = 3; // livekit.TrackSource.SCREEN_SHARE

function wsUrlToHttpHost(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  if (/^wss:\/\//i.test(s)) return `https://${s.slice(6)}`;
  if (/^ws:\/\//i.test(s)) return `http://${s.slice(5)}`;
  return s;
}

function isMicrophoneTrackSource(src) {
  if (src === MIC_SOURCE) return true;
  if (typeof src === 'string' && src.toUpperCase() === 'MICROPHONE') return true;
  return false;
}

function isCameraTrackSource(src) {
  if (src === CAMERA_SOURCE) return true;
  if (typeof src === 'string' && src.toUpperCase() === 'CAMERA') return true;
  return false;
}

function isScreenTrackSource(src) {
  if (src === SCREEN_SOURCE) return true;
  if (typeof src === 'string' && src.toUpperCase() === 'SCREEN_SHARE') return true;
  return false;
}

function mapParticipant(p) {
  const tracks = p.tracks || [];
  let micMuted = true;
  let hasCamera = false;
  let hasScreenShare = false;
  for (let i = 0; i < tracks.length; i += 1) {
    const t = tracks[i];
    let src = t.source;
    if (src != null && typeof src === 'object' && 'valueOf' in src) src = Number(src);
    if (isMicrophoneTrackSource(src)) {
      micMuted = micMuted && Boolean(t.muted);
      continue;
    }
    if (isCameraTrackSource(src) && !t.muted) {
      hasCamera = true;
      continue;
    }
    if (isScreenTrackSource(src) && !t.muted) {
      hasScreenShare = true;
    }
  }
  return {
    identity: String(p.identity || ''),
    name: String(p.name || p.identity || 'Usuario').slice(0, 80),
    micMuted,
    hasCamera,
    hasScreenShare,
    isSpeaking: Boolean(p.isSpeaking),
  };
}

const CACHE_TTL_MS = 4_000;
const CACHE_LIMIT = 128;
const MAX_CONCURRENCY = 6;
const USER_ID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function createVoicePresenceService({
  now = Date.now,
  createClient = () => {
    const { LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_URL } = process.env;
    const host = wsUrlToHttpHost(LIVEKIT_URL);
    if (!host || !LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) return null;
    return new RoomServiceClient(host, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, { requestTimeout: 3 });
  },
} = {}) {
  const cache = new Map();
  const inflight = new Map();

  async function load(serverId, ids) {
    const byChannel = {};
    const unavailableChannelIds = [];
    let client;
    try {
      client = createClient();
    } catch { /* Treat configuration/provider failure as unavailable. */ }
    if (!client) return { byChannel, unavailableChannelIds: ids };

    let index = 0;
    async function worker() {
      while (index < ids.length) {
        const channelId = ids[index++];
        try {
          const participants = await client.listParticipants(`${serverId}:${channelId}`);
          if (!Array.isArray(participants)) throw new Error('Invalid LiveKit response');
          byChannel[channelId] = participants
            .filter((p) => p && USER_ID_PATTERN.test(p.identity) && p.state !== 3 && p.state !== 'DISCONNECTED')
            .map(mapParticipant);
        } catch (error) {
          // A protocol-level "room not found" means no active room. Other errors
          // (including generic proxy 404s) do not tell us who is in the room.
          if (error?.status === 404 && error?.code === 'not_found') byChannel[channelId] = [];
          else unavailableChannelIds.push(channelId);
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENCY, ids.length) }, worker));
    return { byChannel, unavailableChannelIds };
  }

  return async function listParticipantsByVoiceChannels(serverId, voiceChannelIds) {
    const ids = [...new Set(voiceChannelIds || [])].sort();
    if (!serverId || ids.length === 0) return { byChannel: {}, unavailableChannelIds: [] };

    const key = JSON.stringify([serverId, ids]);
    const entry = cache.get(key);
    if (entry && entry.expiresAt > now()) return entry.value;
    cache.delete(key);
    if (inflight.has(key)) return inflight.get(key);

    const job = load(serverId, ids).then((value) => {
      if (value.unavailableChannelIds.length === 0) {
        cache.set(key, { value, expiresAt: now() + CACHE_TTL_MS });
        if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
      }
      return value;
    }).finally(() => inflight.delete(key));
    inflight.set(key, job);
    return job;
  };
}

const listParticipantsByVoiceChannels = createVoicePresenceService();
module.exports = { createVoicePresenceService, listParticipantsByVoiceChannels, wsUrlToHttpHost };
