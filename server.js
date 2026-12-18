import fs from 'fs';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { getRobloxPresence, getRobloxProfile, searchRobloxUsers, syncRobloxUsers } from './lib/roblox.js';
import { getTrafficSummary, recordVisit, resetTrafficStats, verifyFirebaseAdmin } from './lib/traffic.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

try {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
      }
    }
  }
} catch (_) {}

const app = express();
const PORT = 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '128kb' }));

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

const rateBuckets = new Map();
function createRateLimiter({ windowMs, max }) {
  return (req, res, next) => {
    const rawIp = String(req.headers['x-forwarded-for'] || req.ip || req.socket?.remoteAddress || 'unknown');
    const key = rawIp.split(',')[0].trim().slice(0, 64) + '|' + req.path;
    const now = Date.now();
    let entry = rateBuckets.get(key);
    if (!entry || now >= entry.resetAt) {
      if (rateBuckets.size > 5000) {
        for (const [k, v] of rateBuckets) {
          if (now >= v.resetAt) rateBuckets.delete(k);
        }
        if (rateBuckets.size > 5000) rateBuckets.clear();
      }
      entry = { count: 0, resetAt: now + windowMs };
      rateBuckets.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(429).json({ success: false, error: 'Too many requests' });
    }
    next();
  };
}

const visitLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 30 });
const robloxLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 60 });

app.post('/api/visit', visitLimiter, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await recordVisit(req, {
      visitorId: body.visitorId,
      timezone: body.timezone,
      path: body.path
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(result);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ok: false });
  }
});

app.get('/api/traffic', async (req, res) => {
  try {
    const auth = await verifyFirebaseAdmin(req.headers.authorization);
    if (!auth.ok) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(auth.status || 401).json({ success: false, error: auth.error || 'Unauthorized' });
    }
    const summary = getTrafficSummary({
      date: req.query.date,
      days: req.query.days
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(summary);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

app.post('/api/traffic/reset', async (req, res) => {
  try {
    const auth = await verifyFirebaseAdmin(req.headers.authorization);
    if (!auth.ok) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(auth.status || 401).json({ success: false, error: auth.error || 'Unauthorized' });
    }
    const result = await resetTrafficStats();
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(result);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

app.get('/api/roblox-search', robloxLimiter, async (req, res) => {
  try {
    const result = await searchRobloxUsers(req.query.username);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(result.status).json(result.body);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, data: [] });
  }
});

app.post('/api/roblox-sync', robloxLimiter, async (req, res) => {
  try {
    const result = await syncRobloxUsers(req.body && req.body.items);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(result.status).json(result.body);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, items: [] });
  }
});

app.get('/api/roblox-profile', robloxLimiter, async (req, res) => {
  try {
    const result = await getRobloxProfile({
      userId: req.query.userId,
      username: req.query.username
    });
    res.setHeader('Cache-Control', result.cacheControl || 'no-store');
    return res.status(result.status).json(result.body);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, userId: 0, description: '', created: '', games: [], favoriteGames: [], presence: null });
  }
});

app.get('/api/roblox-presence', robloxLimiter, async (req, res) => {
  try {
    const ids = String(req.query.userIds || '').split(',').map(Number).filter(n => Number.isSafeInteger(n) && n > 0);
    const result = await getRobloxPresence(ids);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(result.status).json(result.body);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, items: [] });
  }
});

app.post('/api/roblox-presence', robloxLimiter, async (req, res) => {
  try {
    const ids = Array.isArray(req.body && req.body.userIds) ? req.body.userIds : [];
    const result = await getRobloxPresence(ids);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(result.status).json(result.body);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, items: [] });
  }
});

app.get(['/', '/index.html'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get(['/panel/admin', '/panel/admin/', '/panel/admin/index.html'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'panel', 'admin', 'index.html'));
});

app.use('/assets', express.static(path.join(__dirname, 'public', 'assets'), { dotfiles: 'ignore', index: false }));

app.use('/music', (req, res, next) => {
  if (!/\.(mp3|m4a|ogg|wav|json)$/i.test(req.path)) {
    return res.status(404).end();
  }
  if (/\.json$/i.test(req.path)) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
}, express.static(path.join(__dirname, 'music'), { dotfiles: 'ignore', index: false }));

app.use((_req, res) => {
  res.status(404).end();
});

app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
});
