import { getRobloxPresence } from '../lib/roblox.js';

export default async function handler(req, res) {
  try {
    let userIds = [];
    if (req.method === 'GET') {
      const raw = String((req.query && req.query.userIds) || '');
      userIds = raw.split(',').map(Number).filter(n => n > 0);
    } else if (req.method === 'POST') {
      let body = req.body;
      if (Buffer.isBuffer(body)) body = body.toString('utf8');
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (_) { body = {}; }
      }
      userIds = Array.isArray(body && body.userIds) ? body.userIds : [];
    } else {
      return res.status(405).json({ success: false, items: [] });
    }
    const result = await getRobloxPresence(userIds);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(result.status).json(result.body);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, items: [] });
  }
}
