// POST /api/agora-token        Auth: Bearer <Firebase ID token>
// body: { "roomId": "<LiveRooms key>" }
// Response: { "token": "...", "publisher": true|false }
const { RtcTokenBuilder, RtcRole } = require('agora-token');
const { getAdmin, requireUser, rateLimited } = require('./_lib/common');

// نفس حساب LiveLimits.agoraUid في الأندرويد (Java String.hashCode)
function agoraUid(firebaseUid) {
  let h = 0;
  for (let i = 0; i < firebaseUid.length; i++) {
    h = (Math.imul(31, h) + firebaseUid.charCodeAt(i)) | 0;
  }
  h = h & 0x7fffffff;
  return h === 0 ? 1 : h;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

  const user = await requireUser(req, res);
  if (!user) return;
  if (rateLimited('agora:' + user.uid, 30, 60 * 1000)) {
    return res.status(429).json({ error: 'rate_limited' });
  }

  const roomId = req.body && req.body.roomId;
  if (typeof roomId !== 'string' || !/^[-\w]{1,64}$/.test(roomId)) {
    return res.status(400).json({ error: 'bad_request' });
  }

  const { AGORA_APP_ID, AGORA_APP_CERT } = process.env;
  if (!AGORA_APP_ID || !AGORA_APP_CERT) {
    console.error('agora env vars missing');
    return res.status(500).json({ error: 'server_config' });
  }

  try {
    const snap = await getAdmin().database().ref('LiveRooms/' + roomId).once('value');
    const room = snap.val();
    const now = Date.now();
    if (!room || room.active !== true || !(room.endsAt > now)) {
      return res.status(404).json({ error: 'room_ended' });
    }

    // الدور بيتحدد من بيانات الغرفة، مش من العميل
    const isHost = room.hostUid === user.uid;
    const isSpeaker = room.type === 'voice' && !!room.speakers && room.speakers[user.uid] === true;
    const publisher = isHost || isSpeaker;

    // الـ token بينتهي مع انتهاء الغرفة (+ دقيقة)
    const ttl = Math.max(60, Math.floor((room.endsAt - now) / 1000) + 60);
    const token = RtcTokenBuilder.buildTokenWithUid(
      AGORA_APP_ID,
      AGORA_APP_CERT,
      roomId,
      agoraUid(user.uid),
      publisher ? RtcRole.PUBLISHER : RtcRole.SUBSCRIBER,
      ttl,
      ttl
    );
    return res.json({ token, publisher });
  } catch (e) {
    console.error('agora-token failed', e && e.message);
    return res.status(500).json({ error: 'server' });
  }
};
