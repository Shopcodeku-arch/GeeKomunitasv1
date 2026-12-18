import { recordVisit } from '../lib/traffic.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false });
  }
  try {
    let body = req.body;
    if (Buffer.isBuffer(body)) body = body.toString('utf8');
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (_) { body = {}; }
    }
    const result = await recordVisit(req, {
      visitorId: body && body.visitorId,
      timezone: body && body.timezone,
      path: body && body.path
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(result);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ok: false });
  }
}
