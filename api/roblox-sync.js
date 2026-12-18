import { syncRobloxUsers } from '../lib/roblox.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, items: [] });
  }
  try {
    let body = req.body;
    if (Buffer.isBuffer(body)) body = body.toString('utf8');
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (_) { body = {}; }
    }
    const result = await syncRobloxUsers(body && body.items);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(result.status).json(result.body);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, items: [] });
  }
}
