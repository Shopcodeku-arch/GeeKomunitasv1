import { searchRobloxUsers } from '../lib/roblox.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, data: [] });
  }
  try {
    const q = req.query || {};
    const result = await searchRobloxUsers(q.username);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(result.status).json(result.body);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, data: [] });
  }
}
