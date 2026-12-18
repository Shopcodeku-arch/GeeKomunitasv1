import { getTrafficSummary, resetTrafficStats, verifyFirebaseAdmin } from '../lib/traffic.js';

export default async function handler(req, res) {
  const auth = await verifyFirebaseAdmin(req.headers && req.headers.authorization);
  if (!auth.ok) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(auth.status || 401).json({ success: false, error: auth.error || 'Unauthorized' });
  }
  if (req.method === 'POST') {
    const result = await resetTrafficStats();
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(result);
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false });
  }
  const q = req.query || {};
  const summary = getTrafficSummary({ date: q.date, days: q.days });
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(summary);
}
