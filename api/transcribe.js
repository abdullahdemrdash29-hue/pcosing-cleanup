// POST /api/transcribe        Auth: Bearer <Firebase ID token>
//  A) Content-Type: application/json            body: {"voiceUrl": "https://res.cloudinary.com/..."}
//  B) Content-Type: application/octet-stream    body: raw audio bytes (Vercel caps request bodies at ~4.5 MB)
// Response: { "text": "..." }
const { requireUser, rateLimited, downloadBuffer } = require('./_lib/common');

const MODEL = process.env.GROQ_WHISPER_MODEL || 'whisper-large-v3-turbo';
const MAX_URL_AUDIO = 25 * 1024 * 1024;

async function readRaw(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  const user = await requireUser(req, res);
  if (!user) return;
  if (rateLimited('stt:' + user.uid, 30, 60 * 60 * 1000)) {
    return res.status(429).json({ error: 'rate_limited' });
  }

  try {
    let audio;
    const type = String(req.headers['content-type'] || '');
    if (type.includes('application/json')) {
      const url = req.body && req.body.voiceUrl;
      if (typeof url !== 'string') return res.status(400).json({ error: 'bad_request' });
      audio = await downloadBuffer(url, MAX_URL_AUDIO);
      if (!audio) return res.status(400).json({ error: 'bad_media' });
    } else {
      audio = await readRaw(req);
    }
    if (!audio || audio.length === 0) return res.status(400).json({ error: 'empty' });

    const form = new FormData();
    form.append('file', new Blob([audio], { type: 'audio/m4a' }), 'voice.m4a');
    form.append('model', MODEL);
    form.append('response_format', 'json');

    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.GROQ_API_KEY },
      body: form,
    });
    if (!r.ok) {
      console.error('groq transcription status', r.status);
      return res.status(502).json({ error: 'upstream' });
    }
    const j = await r.json();
    return res.json({ text: String(j.text || '').trim() });
  } catch (e) {
    console.error('transcribe failed', e && e.message);
    return res.status(502).json({ error: 'upstream' });
  }
};
