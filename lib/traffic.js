import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import net from 'net';

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'geee-55292';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@captaingee.app').trim().toLowerCase();
const TIMEZONE = 'Asia/Jakarta';
const DATA_DIR = path.join(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'traffic.json');

const TZ_COUNTRY_HINT = {
  'Asia/Jakarta': 'ID',
  'Asia/Pontianak': 'ID',
  'Asia/Makassar': 'ID',
  'Asia/Jayapura': 'ID',
  'Asia/Kuala_Lumpur': 'MY',
  'Asia/Kuching': 'MY',
  'Asia/Singapore': 'SG',
  'Asia/Bangkok': 'TH',
  'Asia/Manila': 'PH',
  'Asia/Ho_Chi_Minh': 'VN',
  'Asia/Tokyo': 'JP',
  'Asia/Seoul': 'KR',
  'Asia/Taipei': 'TW',
  'Asia/Hong_Kong': 'HK',
  'Asia/Shanghai': 'CN',
  'Asia/Kolkata': 'IN',
  'Australia/Sydney': 'AU',
  'Australia/Melbourne': 'AU',
  'Europe/London': 'GB',
  'Europe/Berlin': 'DE',
  'Europe/Paris': 'FR',
  'Europe/Amsterdam': 'NL',
  'America/New_York': 'US',
  'America/Los_Angeles': 'US',
  'America/Chicago': 'US'
};

let regionNames = null;
try {
  regionNames = new Intl.DisplayNames(['id'], { type: 'region' });
} catch (_) {
  regionNames = null;
}

export function countryFlag(code) {
  if (!code || !/^[A-Z]{2}$/.test(code)) return '🌐';
  return String.fromCodePoint(
    127397 + code.charCodeAt(0),
    127397 + code.charCodeAt(1)
  );
}

export function countryNameId(code) {
  if (!code || code === 'UNK') return 'Tidak Diketahui';
  if (code === 'LOCAL') return 'Lokal / Dev';
  if (regionNames) {
    try {
      const name = regionNames.of(code);
      if (name && name !== code) return name;
    } catch (_) {}
  }
  return code;
}

export function jakartaDateStr(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function jakartaTimeStr(date = new Date()) {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(date);
}

export function shiftDateStr(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function formatFullDateId(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return String(dateStr || '');
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(dt);
}

function defaultState() {
  return {
    version: 1,
    totalVisits: 0,
    totalUnique: 0,
    knownVisitors: [],
    days: {},
    countries: {},
    recent: []
  };
}

let state = null;
let saveTimer = null;
let writeQueue = Promise.resolve();

function loadState() {
  if (state) return state;
  try {
    if (fs.existsSync(DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        state = {
          version: 1,
          totalVisits: Number(parsed.totalVisits) || 0,
          totalUnique: Number(parsed.totalUnique) || 0,
          knownVisitors: Array.isArray(parsed.knownVisitors) ? parsed.knownVisitors : [],
          days: parsed.days && typeof parsed.days === 'object' ? parsed.days : {},
          countries: parsed.countries && typeof parsed.countries === 'object' ? parsed.countries : {},
          recent: Array.isArray(parsed.recent) ? parsed.recent : []
        };
        return state;
      }
    }
  } catch (_) {}
  state = defaultState();
  return state;
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushSave();
  }, 350);
}

function flushSave() {
  const snapshot = JSON.stringify(loadState());
  writeQueue = writeQueue.then(async () => {
    await fs.promises.mkdir(DATA_DIR, { recursive: true });
    const tmpFile = `${DATA_FILE}.tmp`;
    await fs.promises.writeFile(tmpFile, snapshot, 'utf8');
    await fs.promises.rename(tmpFile, DATA_FILE);
  }).catch(() => {});
  return writeQueue;
}

function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (!ip) return '';
  if (ip.includes(',')) ip = ip.split(',')[0].trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip.startsWith('[') && ip.includes(']')) ip = ip.slice(1, ip.indexOf(']'));
  const colonIdx = ip.indexOf(':');
  if (colonIdx > 0 && ip.includes('.') && ip.indexOf(':', colonIdx + 1) === -1) {
    ip = ip.slice(0, colonIdx);
  }
  return ip;
}

function isPrivateIp(ip) {
  if (!ip) return true;
  if (ip === '::1' || ip === 'localhost') return true;
  if (ip.startsWith('fe80:') || ip.startsWith('fc00:') || ip.startsWith('fd00:')) return true;
  if (/^127\./.test(ip) || /^10\./.test(ip) || /^192\.168\./.test(ip) || /^0\./.test(ip)) return true;
  const m172 = ip.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

const ipGeoCache = new Map();
const IP_CACHE_TTL = 24 * 60 * 60 * 1000;

async function lookupCountryByIp(ip) {
  if (!ip || net.isIP(ip) === 0 || isPrivateIp(ip)) return '';
  const cached = ipGeoCache.get(ip);
  if (cached && Date.now() - cached.at < IP_CACHE_TTL) return cached.code;

  const tryFetch = async (url, parseFn) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      if (!r.ok) return '';
      return await parseFn(r);
    } catch (_) {
      return '';
    } finally {
      clearTimeout(timer);
    }
  };

  let code = await tryFetch(`https://ipwho.is/${encodeURIComponent(ip)}`, async (r) => {
    const j = await r.json();
    const c = j && j.success !== false && typeof j.country_code === 'string' ? j.country_code.trim().toUpperCase() : '';
    return /^[A-Z]{2}$/.test(c) ? c : '';
  });

  if (!code) {
    code = await tryFetch(`https://ipapi.co/${encodeURIComponent(ip)}/country/`, async (r) => {
      const txt = (await r.text()).trim().toUpperCase();
      return /^[A-Z]{2}$/.test(txt) ? txt : '';
    });
  }

  if (ipGeoCache.size > 2000) {
    const firstKey = ipGeoCache.keys().next().value;
    if (firstKey) ipGeoCache.delete(firstKey);
  }
  ipGeoCache.set(ip, { code: code || '', at: Date.now() });
  return code;
}

function parseAcceptLangCountry(header) {
  const raw = String(header || '');
  const m = raw.match(/\b[a-z]{2,3}-([A-Z]{2})\b/);
  return m ? m[1] : '';
}

export async function detectCountry(req, timezoneHint = '') {
  const hdrs = req.headers || {};
  const headerKeys = [
    'cf-ipcountry',
    'x-vercel-ip-country',
    'x-appengine-country',
    'x-country-code',
    'x-geo-country',
    'fly-client-country'
  ];
  for (const k of headerKeys) {
    const val = String(hdrs[k] || '').trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(val) && !['XX', 'ZZ', 'T1'].includes(val)) {
      return { code: val, name: countryNameId(val), flag: countryFlag(val) };
    }
  }

  const rawIp = hdrs['x-forwarded-for'] || hdrs['x-real-ip'] || req.socket?.remoteAddress || '';
  const ip = normalizeIp(rawIp);
  if (ip && !isPrivateIp(ip)) {
    const lookedUp = await lookupCountryByIp(ip);
    if (lookedUp) {
      return { code: lookedUp, name: countryNameId(lookedUp), flag: countryFlag(lookedUp) };
    }
  }

  const tzCode = TZ_COUNTRY_HINT[String(timezoneHint || '').trim()] || '';
  if (tzCode) {
    return { code: tzCode, name: countryNameId(tzCode), flag: countryFlag(tzCode) };
  }

  const langCode = parseAcceptLangCountry(hdrs['accept-language']);
  if (langCode) {
    return { code: langCode, name: countryNameId(langCode), flag: countryFlag(langCode) };
  }

  const fallback = isPrivateIp(ip) ? 'LOCAL' : 'UNK';
  return { code: fallback, name: countryNameId(fallback), flag: countryFlag(fallback) };
}

function hashVisitor(rawId, ip, ua) {
  const seed = String(rawId || '').trim() || `${ip}|${ua}`;
  return crypto.createHash('sha256').update(seed).digest('hex').slice(0, 12);
}

function detectDevice(ua) {
  const s = String(ua || '');
  if (/bot|crawl|spider|slurp|headless/i.test(s)) return 'Bot';
  if (/tablet|ipad/i.test(s)) return 'Tablet';
  if (/mobile|android|iphone|ipod/i.test(s)) return 'HP';
  return 'Desktop';
}

export async function recordVisit(req, payload = {}) {
  const st = loadState();
  const now = new Date();
  const dateStr = jakartaDateStr(now);
  const timeStr = jakartaTimeStr(now);
  const ua = String((req.headers && req.headers['user-agent']) || '');
  const device = detectDevice(ua);
  const ip = normalizeIp((req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip'])) || req.socket?.remoteAddress || '');
  const visitorId = typeof payload.visitorId === 'string' ? payload.visitorId.slice(0, 128) : '';
  const tzHint = typeof payload.timezone === 'string' ? payload.timezone.slice(0, 64) : '';
  const visitorHash = hashVisitor(visitorId, ip, ua);
  const country = await detectCountry(req, tzHint);
  const rawPath = typeof payload.path === 'string' ? payload.path.replace(/[\u0000-\u001F\u007F]/g, '').trim() : '/';
  const visitPath = (rawPath.startsWith('/') ? rawPath : '/' + rawPath).slice(0, 80) || '/';

  st.totalVisits += 1;

  if (!st.knownVisitors.includes(visitorHash)) {
    st.totalUnique += 1;
    st.knownVisitors.push(visitorHash);
    if (st.knownVisitors.length > 20000) {
      st.knownVisitors.splice(0, st.knownVisitors.length - 20000);
    }
  }

  if (!st.days[dateStr]) {
    st.days[dateStr] = { visits: 0, uniques: [], uniqueCount: 0, countries: {} };
  }
  const day = st.days[dateStr];
  day.visits += 1;
  if (!Array.isArray(day.uniques)) day.uniques = [];
  if (!day.uniques.includes(visitorHash)) {
    day.uniqueCount = (Number(day.uniqueCount) || day.uniques.length) + 1;
    if (day.uniques.length < 5000) day.uniques.push(visitorHash);
  }
  if (!day.countries || typeof day.countries !== 'object') day.countries = {};
  day.countries[country.code] = (Number(day.countries[country.code]) || 0) + 1;

  if (!st.countries[country.code]) {
    st.countries[country.code] = { code: country.code, name: country.name, flag: country.flag, visits: 0, lastSeen: now.toISOString() };
  }
  st.countries[country.code].visits += 1;
  st.countries[country.code].name = country.name;
  st.countries[country.code].flag = country.flag;
  st.countries[country.code].lastSeen = now.toISOString();

  st.recent.unshift({
    at: now.toISOString(),
    date: dateStr,
    time: timeStr,
    countryCode: country.code,
    countryName: country.name,
    flag: country.flag,
    device,
    path: visitPath
  });
  if (st.recent.length > 30) st.recent.length = 30;

  scheduleSave();

  return {
    ok: true,
    date: dateStr,
    country
  };
}

export function getTrafficSummary({ date = '', days = 30 } = {}) {
  const st = loadState();
  const todayStr = jakartaDateStr(new Date());
  const yesterdayStr = shiftDateStr(todayStr, -1);

  const getDayStats = (ds) => {
    const d = st.days[ds];
    const visits = d ? Number(d.visits) || 0 : 0;
    const unique = d ? Number(d.uniqueCount ?? (Array.isArray(d.uniques) ? d.uniques.length : 0)) : 0;
    const cMap = (d && d.countries) || {};
    const countries = Object.entries(cMap)
      .map(([code, cnt]) => ({
        code,
        name: countryNameId(code),
        flag: countryFlag(code),
        visits: Number(cnt) || 0
      }))
      .sort((a, b) => b.visits - a.visits);
    return {
      date: ds,
      fullDate: formatFullDateId(ds),
      visits,
      unique,
      countries,
      topCountry: countries[0] || null
    };
  };

  const today = getDayStats(todayStr);
  const yesterday = getDayStats(yesterdayStr);

  const rangeDays = Math.min(Math.max(Number(days) || 30, 7), 90);
  const chart = [];
  let last7Visits = 0;
  let last30Visits = 0;

  for (let i = rangeDays - 1; i >= 0; i--) {
    const ds = shiftDateStr(todayStr, -i);
    const info = getDayStats(ds);
    chart.push({
      date: ds,
      fullDate: info.fullDate,
      shortDate: ds.slice(5).split('-').reverse().join('/'),
      visits: info.visits,
      unique: info.unique
    });
  }

  for (let i = 0; i < 7; i++) last7Visits += getDayStats(shiftDateStr(todayStr, -i)).visits;
  for (let i = 0; i < 30; i++) last30Visits += getDayStats(shiftDateStr(todayStr, -i)).visits;

  const allDates = Object.keys(st.days)
    .filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .sort((a, b) => b.localeCompare(a))
    .map(getDayStats);

  const selectedDateStr = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? String(date) : '';
  const selectedDay = selectedDateStr ? getDayStats(selectedDateStr) : null;

  const countries = Object.values(st.countries)
    .map(c => ({
      code: c.code,
      name: countryNameId(c.code),
      flag: countryFlag(c.code),
      visits: Number(c.visits) || 0,
      lastSeen: c.lastSeen || ''
    }))
    .sort((a, b) => b.visits - a.visits);

  return {
    success: true,
    timezone: TIMEZONE,
    today,
    yesterday,
    last7Visits,
    last30Visits,
    totalVisits: st.totalVisits,
    totalUnique: st.totalUnique,
    selectedDay,
    chart,
    days: allDates,
    countries,
    recent: st.recent
  };
}

export async function resetTrafficStats() {
  state = defaultState();
  await flushSave();
  return { success: true };
}

let certCache = { certs: null, expiresAt: 0 };

async function getFirebaseCerts() {
  if (certCache.certs && Date.now() < certCache.expiresAt) return certCache.certs;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try {
    const r = await fetch(
      'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
      { signal: ctrl.signal }
    );
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const cc = r.headers.get('cache-control') || '';
    const maxAgeMatch = cc.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
    const certs = await r.json();
    certCache = { certs, expiresAt: Date.now() + maxAgeSec * 1000 };
    return certs;
  } finally {
    clearTimeout(t);
  }
}

function decodeBase64Url(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

export async function verifyFirebaseAdmin(authHeader) {
  const m = String(authHeader || '').match(/^Bearer\s+(.+)$/i);
  if (!m) return { ok: false, status: 401, error: 'Missing bearer token' };
  const token = m[1].trim();
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, status: 401, error: 'Invalid token format' };

  try {
    const header = JSON.parse(decodeBase64Url(parts[0]).toString('utf8'));
    const payload = JSON.parse(decodeBase64Url(parts[1]).toString('utf8'));
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
      return { ok: false, status: 401, error: 'Invalid token header' };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== PROJECT_ID) return { ok: false, status: 401, error: 'Invalid project audience' };
    if (payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) return { ok: false, status: 401, error: 'Invalid issuer' };
    if (!payload.exp || Number(payload.exp) <= nowSec) return { ok: false, status: 401, error: 'Token expired' };
    if (payload.iat && Number(payload.iat) > nowSec + 300) return { ok: false, status: 401, error: 'Token not yet valid' };
    if (typeof payload.sub !== 'string' || !payload.sub.trim() || typeof payload.email !== 'string' || !payload.email.trim()) {
      return { ok: false, status: 401, error: 'Missing user identity' };
    }
    if (payload.firebase && payload.firebase.sign_in_provider === 'anonymous') {
      return { ok: false, status: 401, error: 'Anonymous not allowed' };
    }

    const certs = await getFirebaseCerts();
    const cert = certs && Object.prototype.hasOwnProperty.call(certs, header.kid) ? certs[header.kid] : null;
    if (!cert) return { ok: false, status: 401, error: 'Unknown signing key' };

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    const sig = decodeBase64Url(parts[2]);
    if (!verifier.verify(cert, sig)) return { ok: false, status: 401, error: 'Invalid signature' };

    const email = payload.email.trim().toLowerCase();
    if (email !== ADMIN_EMAIL) {
      return { ok: false, status: 403, error: 'Forbidden' };
    }

    return { ok: true, uid: payload.sub, email: payload.email };
  } catch (_) {
    return { ok: false, status: 401, error: 'Verification failed' };
  }
}
