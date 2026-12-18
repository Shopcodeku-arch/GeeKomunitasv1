import { getRobloxProfile } from '../lib/roblox.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, games: [], favoriteGames: [] });
  }
  try {
    const q = req.query || {};
    const result = await getRobloxProfile({ userId: q.userId, username: q.username });
    res.setHeader('Cache-Control', result.cacheControl || 'no-store');
    return res.status(result.status).json(result.body);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, userId: 0, description: '', created: '', games: [], favoriteGames: [], presence: null });
  }
}
