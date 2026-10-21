
// Shared helpers for the Vercel functions.
// Uses the same env vars your project already has on Vercel
// (FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY / FIREBASE_DATABASE_URL).
const admin = require('firebase-admin');

function getAdmin() {
  if (!admin.apps.length) {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        // Vercel stores the key with literal "\n" sequences; turn them back into newlines.
        privateKey: (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
      }),
      databaseURL: process.env.FIREBASE_DATABASE_URL,
    });
  }
  return admin;
}

// Returns the decoded Firebase ID token, or null after sending 401.
async function requireUser(req, res) {
  const m = (req.headers.authorization || '').match(/^Bearer (.+)$/);
  if (!m) {
    res.status(401).json({ error: 'unauthorized' });
    return null;
  }
  try {
    return await getAdmin().auth().verifyIdToken(m[1]);
  } catch (e) {
    res.status(401).json({ error: 'unauthorized' });
    return null;
  }
}

// Best-effort per-instance limiter (serverless instances don't share memory).
// Good enough to stop a casual loop; use Upstash/Vercel KV for a hard limit.
const hits = new Map();
function rateLimited(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) {
    hits.set(key, arr);
    return true;
  }
  arr.push(now);
  hits.set(key, arr);
  return false;
}

// SSRF guard: only fetch media from hosts we control (Cloudinary by default).
function isAllowedMediaUrl(u) {
  try {
    const url = new URL(u);
    const hosts = (process.env.MEDIA_HOSTS || 'res.cloudinary.com').split(',').map((s) => s.trim());
    return url.protocol === 'https:' && hosts.includes(url.hostname);
  } catch (e) {
    return false;
  }
}

async function downloadBuffer(u, maxBytes) {
  if (!isAllowedMediaUrl(u)) return null;
  const r = await fetch(u, { redirect: 'error' });
  if (!r.ok) return null;
  const len = Number(r.headers.get('content-length') || 0);
  if (len && len > maxBytes) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  return buf.length <= maxBytes ? buf : null;
}

module.exports = { getAdmin, requireUser, rateLimited, isAllowedMediaUrl, downloadBuffer };
