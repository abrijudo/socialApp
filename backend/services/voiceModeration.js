const { RoomServiceClient, TrackSource } = require('livekit-server-sdk');

const roleRank = new Map([['member', 0], ['mod', 1], ['admin', 2], ['owner', 3]]);

function canModerateTarget(actorRole, targetRole) {
  const actor = roleRank.get(actorRole);
  const target = roleRank.get(targetRole);
  return actor !== undefined && target !== undefined && actor >= 1 && actor > target;
}

function createVoiceModerationClient(env = process.env) {
  const url = env.LIVEKIT_URL?.trim().replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
  if (!url || !env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET) return null;
  return new RoomServiceClient(url, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, { requestTimeout: 4 });
}

async function applyVoiceModeration(client, { room, userId, action }) {
  const participant = await client.getParticipant(room, userId);
  if (!participant || participant.identity !== userId) return false;
  if (action === 'remove') {
    await client.removeParticipant(room, userId);
    return true;
  }
  if (action !== 'mute') return false;
  const microphones = (participant.tracks ?? []).filter((track) =>
    track.sid && track.source === TrackSource.MICROPHONE && !track.muted,
  );
  for (const track of microphones) await client.mutePublishedTrack(room, userId, track.sid, true);
  return true;
}

module.exports = { applyVoiceModeration, canModerateTarget, createVoiceModerationClient };
