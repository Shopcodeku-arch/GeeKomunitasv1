const safeRbxUrl = (u) =>
  typeof u === 'string' && /^https:\/\/([a-z0-9-]+\.)?rbxcdn\.com\//i.test(u) ? u : '';

const toValidUserId = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

async function fetchJson(url, opts = {}) {
  const { timeoutMs = 4500, ...fetchOpts } = opts;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...fetchOpts, signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

async function fetchThumbMap(endpoint, ids, size) {
  const map = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    if (!chunk.length) continue;
    try {
      const url = `https://thumbnails.roblox.com/v1/users/${endpoint}?userIds=${chunk.join(',')}&size=${size}&format=Png&isCircular=false`;
      const j = await fetchJson(url);
      if (j && Array.isArray(j.data)) {
        for (const row of j.data) {
          if (row && row.targetId && row.state === 'Completed') {
            const img = safeRbxUrl(row.imageUrl);
            if (img) map.set(Number(row.targetId), img);
          }
        }
      }
    } catch (_) {}
  }
  return map;
}

export async function resolveUsersByNames(names) {
  const clean = [...new Set(names.map(s => String(s || '').trim().replace(/^@+/, '')).filter(Boolean))];
  const out = new Map();
  for (let i = 0; i < clean.length; i += 100) {
    const chunk = clean.slice(i, i + 100);
    try {
      const j = await fetchJson('https://users.roblox.com/v1/usernames/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usernames: chunk, excludeBannedUsers: false })
      });
      if (j && Array.isArray(j.data)) {
        for (const u of j.data) {
          if (u && u.id) {
            const entry = {
              id: Number(u.id),
              name: String(u.name || '').trim(),
              displayName: String(u.displayName || u.name || '').trim(),
              hasVerifiedBadge: !!u.hasVerifiedBadge
            };
            if (u.requestedUsername) out.set(String(u.requestedUsername).toLowerCase(), entry);
            if (entry.name) out.set(entry.name.toLowerCase(), entry);
          }
        }
      }
    } catch (_) {}
  }
  return out;
}

async function fetchProfilesByIds(ids) {
  const map = new Map();
  const unique = [...new Set(ids.map(toValidUserId).filter(n => n > 0))];
  for (let i = 0; i < unique.length; i += 12) {
    const batch = unique.slice(i, i + 12);
    await Promise.all(batch.map(async (id) => {
      try {
        const u = await fetchJson(`https://users.roblox.com/v1/users/${id}`, { timeoutMs: 3500 });
        if (u && u.id) {
          map.set(Number(u.id), {
            id: Number(u.id),
            name: String(u.name || '').trim(),
            displayName: String(u.displayName || u.name || '').trim(),
            hasVerifiedBadge: !!u.hasVerifiedBadge
          });
        }
      } catch (_) {}
    }));
  }
  return map;
}

export async function searchRobloxUsers(username) {
  const q = String(username || '').trim().replace(/^@+/, '').slice(0, 60);
  if (!q) return { status: 400, body: { success: false, data: [] } };
  try {
    const [exactMap, searchRes] = await Promise.all([
      resolveUsersByNames([q]),
      fetchJson(`https://users.roblox.com/v1/users/search?keyword=${encodeURIComponent(q)}&limit=10`).catch(() => null)
    ]);
    const list = [];
    const seen = new Set();
    const pushUser = (u) => {
      if (!u || !u.id || seen.has(Number(u.id))) return;
      seen.add(Number(u.id));
      list.push({
        id: Number(u.id),
        name: String(u.name || '').trim(),
        displayName: String(u.displayName || u.name || '').trim(),
        hasVerifiedBadge: !!u.hasVerifiedBadge
      });
    };
    pushUser(exactMap.get(q.toLowerCase()));
    if (searchRes && Array.isArray(searchRes.data)) searchRes.data.forEach(pushUser);
    const ids = list.map(u => u.id);
    const [heads, fulls] = await Promise.all([
      fetchThumbMap('avatar-headshot', ids, '150x150'),
      fetchThumbMap('avatar', ids, '420x420')
    ]);
    const data = list.map(u => ({
      id: u.id,
      name: u.name,
      displayName: u.displayName,
      hasVerifiedBadge: u.hasVerifiedBadge,
      avatarHeadshotUrl: heads.get(u.id) || '',
      avatarFullUrl: fulls.get(u.id) || ''
    }));
    return { status: 200, body: { success: true, data } };
  } catch (_) {
    return { status: 502, body: { success: false, data: [] } };
  }
}

export async function syncRobloxUsers(rawItems) {
  const raw = Array.isArray(rawItems) ? rawItems.slice(0, 120) : [];
  if (!raw.length) return { status: 200, body: { success: true, items: [] } };
  try {
    const needNameLookup = raw
      .filter(it => !(Number(it && it.robloxId) > 0) && it && it.username)
      .map(it => String(it.username).trim());
    const hasIds = raw.map(it => toValidUserId(it && it.robloxId)).filter(n => n > 0);
    const [nameMap, idProfileMap] = await Promise.all([
      needNameLookup.length ? resolveUsersByNames(needNameLookup) : Promise.resolve(new Map()),
      hasIds.length ? fetchProfilesByIds(hasIds) : Promise.resolve(new Map())
    ]);
    const resolved = raw.map(it => {
      const rid = toValidUserId(it && it.robloxId);
      const uname = String((it && it.username) || '').trim().replace(/^@+/, '');
      const prof = (rid && idProfileMap.get(rid)) || (uname && nameMap.get(uname.toLowerCase())) || null;
      const finalId = (prof && prof.id) || rid;
      return {
        id: String((it && it.id) || ''),
        robloxId: finalId,
        username: (prof && prof.name) || uname,
        displayName: (prof && prof.displayName) || '',
        verified: prof ? !!prof.hasVerifiedBadge : undefined
      };
    }).filter(x => x.id && x.robloxId > 0);
    const allIds = [...new Set(resolved.map(x => x.robloxId))];
    const [heads, fulls] = await Promise.all([
      fetchThumbMap('avatar-headshot', allIds, '150x150'),
      fetchThumbMap('avatar', allIds, '420x420')
    ]);
    const items = resolved.map(x => ({
      id: x.id,
      robloxId: x.robloxId,
      username: x.username,
      displayName: x.displayName,
      verified: x.verified,
      avatarUrl: heads.get(x.robloxId) || '',
      avatarFullUrl: fulls.get(x.robloxId) || ''
    }));
    return { status: 200, body: { success: true, items } };
  } catch (_) {
    return { status: 502, body: { success: false, items: [] } };
  }
}

export async function getRobloxPresence(userIds) {
  const clean = [...new Set((Array.isArray(userIds) ? userIds : []).map(toValidUserId).filter(n => n > 0))].slice(0, 100);
  if (!clean.length) return { status: 200, body: { success: true, items: [] } };
  try {
    const j = await fetchJson('https://presence.roblox.com/v1/presence/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userIds: clean })
    });
    const rows = Array.isArray(j && j.userPresences) ? j.userPresences : [];
    const items = rows.map(p => ({
      userId: Number(p.userId) || 0,
      type: Number(p.userPresenceType) || 0,
      placeId: Number(p.placeId || p.rootPlaceId) || 0,
      universeId: Number(p.universeId) || 0,
      location: typeof p.lastLocation === 'string' ? p.lastLocation.trim().slice(0, 80) : ''
    })).filter(p => p.userId > 0);
    return { status: 200, body: { success: true, items } };
  } catch (_) {
    return { status: 200, body: { success: false, items: [] } };
  }
}

export async function getRobloxProfile({ userId, username }) {
  let uid = toValidUserId(userId);
  const cleanName = String(username || '').trim().replace(/^@+/, '').slice(0, 60);
  if (uid <= 0 && cleanName) {
    const resolved = await resolveUsersByNames([cleanName]).catch(() => new Map());
    const hit = resolved.get(cleanName.toLowerCase());
    if (hit && hit.id > 0) uid = toValidUserId(hit.id);
  }
  if (uid <= 0) {
    return { status: 400, body: { success: false, userId: 0, games: [], favoriteGames: [], presence: null } };
  }
  try {
    const cloudKey = process.env.ROBLOX_CLOUD_KEY || '';
    const [uRes, gRes, favRes, presRes, ocRes] = await Promise.all([
      fetchJson(`https://users.roblox.com/v1/users/${uid}`).catch(() => null),
      fetchJson(`https://games.roblox.com/v2/users/${uid}/games?accessFilter=2&limit=10&sortOrder=Desc`).catch(() => null),
      fetchJson(`https://games.roblox.com/v2/users/${uid}/favorite/games?accessFilter=2&limit=10&sortOrder=Desc`).catch(() => null),
      getRobloxPresence([uid]).catch(() => null),
      cloudKey
        ? fetchJson(`https://apis.roblox.com/cloud/v2/users/${uid}`, { headers: { 'x-api-key': cloudKey } }).catch(() => null)
        : Promise.resolve(null)
    ]);
    const rawGames = Array.isArray(gRes && gRes.data) ? gRes.data.slice(0, 10) : [];
    const rawFavs = Array.isArray(favRes && favRes.data) ? favRes.data.slice(0, 10) : [];
    const univIds = [...new Set([...rawGames, ...rawFavs].map(g => Number(g.id)).filter(n => n > 0))];
    const iconMap = new Map();
    if (univIds.length) {
      try {
        const ic = await fetchJson(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${univIds.join(',')}&size=256x256&format=Png&isCircular=false`);
        if (ic && Array.isArray(ic.data)) {
          for (const row of ic.data) {
            const img = safeRbxUrl(row && row.imageUrl);
            if (row && row.targetId && row.state === 'Completed' && img) {
              iconMap.set(Number(row.targetId), img);
            }
          }
        }
      } catch (_) {}
    }
    const mapGame = g => ({
      id: Number(g.id),
      name: String(g.name || '').trim(),
      placeId: Number((g.rootPlace && g.rootPlace.id) || g.rootPlaceId) || 0,
      visits: Number(g.placeVisits) || 0,
      iconUrl: iconMap.get(Number(g.id)) || ''
    });
    const games = rawGames.map(mapGame).filter(g => g.name);
    const favoriteGames = rawFavs.map(mapGame).filter(g => g.name);
    const presence = presRes && presRes.body && Array.isArray(presRes.body.items) ? (presRes.body.items[0] || null) : null;
    const rawBio = (uRes && typeof uRes.description === 'string' && uRes.description.trim())
      || (ocRes && typeof ocRes.about === 'string' && ocRes.about.trim())
      || '';
    return {
      status: 200,
      cacheControl: 'no-store',
      body: {
        success: true,
        userId: uid,
        description: rawBio.slice(0, 220),
        created: uRes && uRes.created ? String(uRes.created) : '',
        games,
        favoriteGames,
        presence
      }
    };
  } catch (_) {
    return {
      status: 200,
      body: { success: true, userId: uid, description: '', created: '', games: [], favoriteGames: [], presence: null }
    };
  }
}
