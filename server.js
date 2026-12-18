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

app.set('trust proxy', true);
app.use(express.json({ limit: '128kb' }));

app.post('/api/visit', async (req, res) => {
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
  const auth = await verifyFirebaseAdmin(req.headers.authorization);
  if (!auth.ok) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(401).json({ success: false, error: auth.error || 'Unauthorized' });
  }
  const summary = getTrafficSummary({
    date: req.query.date,
    days: req.query.days
  });
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(summary);
});

app.post('/api/traffic/reset', async (req, res) => {
  const auth = await verifyFirebaseAdmin(req.headers.authorization);
  if (!auth.ok) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(401).json({ success: false, error: auth.error || 'Unauthorized' });
  }
  const result = await resetTrafficStats();
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(result);
});

app.get('/api/roblox-search', async (req, res) => {
  const result = await searchRobloxUsers(req.query.username);
  res.setHeader('Cache-Control', 'no-store');
  return res.status(result.status).json(result.body);
});

app.post('/api/roblox-sync', async (req, res) => {
  const result = await syncRobloxUsers(req.body && req.body.items);
  res.setHeader('Cache-Control', 'no-store');
  return res.status(result.status).json(result.body);
});

app.get('/api/roblox-profile', async (req, res) => {
  const result = await getRobloxProfile({
    userId: req.query.userId,
    username: req.query.username
  });
  res.setHeader('Cache-Control', result.cacheControl || 'no-store');
  return res.status(result.status).json(result.body);
});

app.get('/api/roblox-presence', async (req, res) => {
  const ids = String(req.query.userIds || '').split(',').map(Number).filter(n => n > 0);
  const result = await getRobloxPresence(ids);
  res.setHeader('Cache-Control', 'no-store');
  return res.status(result.status).json(result.body);
});

app.post('/api/roblox-presence', async (req, res) => {
  const ids = Array.isArray(req.body && req.body.userIds) ? req.body.userIds : [];
  const result = await getRobloxPresence(ids);
  res.setHeader('Cache-Control', 'no-store');
  return res.status(result.status).json(result.body);
});

app.get(['/', '/index.html'], (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get(['/panel/admin', '/panel/admin/', '/panel/admin/index.html'], (_req, res) => {
  res.sendFile(path.join(__dirname, 'panel', 'admin', 'index.html'));
});

app.use('/assets', express.static(path.join(__dirname, 'public', 'assets')));
app.use(express.static(__dirname, { dotfiles: 'ignore', index: false }));

app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
});
