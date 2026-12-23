const assert = require('node:assert/strict');
const { test } = require('node:test');
const { TrackSource } = require('livekit-server-sdk');
const { applyVoiceModeration, canModerateTarget } = require('./voiceModeration');

test('moderation follows the hierarchy of roles', () => {
  assert.equal(canModerateTarget('owner', 'admin'), true);
  assert.equal(canModerateTarget('mod', 'member'), true);
  assert.equal(canModerateTarget('admin', 'admin'), false);
  assert.equal(canModerateTarget('member', 'member'), false);
});

test('mute affects active microphones, not the sound being shared', async () => {
  const calls = [];
  const client = {
    getParticipant: async () => ({ identity: 'participant', tracks: [
      { sid: 'mic', source: TrackSource.MICROPHONE, muted: false },
      { sid: 'screen-audio', source: TrackSource.SCREEN_SHARE_AUDIO, muted: false },
      { sid: 'muted-mic', source: TrackSource.MICROPHONE, muted: true },
    ] }),
    mutePublishedTrack: async (...args) => calls.push(args),
  };
  assert(await applyVoiceModeration(client, { room: 'voice', userId: 'participant', action: 'mute' }));
  assert.deepEqual(calls, [['voice', 'participant', 'mic', true]]);
});

test('remove only disconnects the current participant from the selected room', async () => {
  const calls = [];
  const client = {
    getParticipant: async () => ({ identity: 'participant' }),
    removeParticipant: async (...args) => calls.push(args),
  };
  assert(await applyVoiceModeration(client, { room: 'voice', userId: 'participant', action: 'remove' }));
  assert.deepEqual(calls, [['voice', 'participant']]);
});
