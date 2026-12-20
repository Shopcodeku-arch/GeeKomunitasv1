const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'geee-55292';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/(default)/documents`;

export const DEFAULT_SITE_META = {
  title: 'CAPTAIN - GEE | ARMY-GEE',
  desc: 'Halaman link-in-bio komunitas CAPTAIN - GEE dengan pemutar musik, galeri kolase foto, dan mode Kenangan.',
  favicon: '',
  siteTheme: 'default',
  version: '0'
};

const SLUG_CODE_RE = /^[a-z0-9]{2,36}-[a-z0-9]{4,10}$/;
const DATA_IMG_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/;
const HOST_RE = /^[a-z0-9.:-]{1,120}$/i;

let siteMetaCache = { data: null, expiresAt: 0 };
const linkCache = new Map();

export function escHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeHttpUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s || s.length > 1024 || /[\u0000-\u001f\u007f\s]/.test(s)) return '';
  const candidate = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (!u.hostname || u.hostname.length > 253) return '';
    return u.toString();
  } catch (_) {
    return '';
  }
}

export function isValidSlugCode(slugCode) {
  return SLUG_CODE_RE.test(String(slugCode ?? ''));
}

export function decodeDataImage(dataUrl, maxBytes = 320 * 1024) {
  const s = String(dataUrl ?? '').trim();
  const m = s.match(DATA_IMG_RE);
  if (!m) return null;
  const sub = m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase();
  const buffer = Buffer.from(m[2], 'base64');
  if (!buffer.length || buffer.length > maxBytes) return null;
  return { mime: `image/${sub}`, buffer };
}

export function safeOrigin(req) {
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim().toLowerCase();
  const proto = rawProto === 'https' ? 'https' : 'http';
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  const host = HOST_RE.test(rawHost) ? rawHost : 'localhost:3000';
  return `${proto}://${host}`;
}

function getStr(fields, key, maxLen = 240) {
  const v = fields && fields[key] && fields[key].stringValue;
  return typeof v === 'string' ? v.trim().slice(0, maxLen) : '';
}

async function fetchFirestoreDoc(docPath) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const resp = await fetch(`${FIRESTORE_BASE}/${docPath}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: ctrl.signal
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    return json && typeof json === 'object' ? json : null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function clearSiteMetaCache(slugCode = '') {
  siteMetaCache = { data: null, expiresAt: 0 };
  if (slugCode && isValidSlugCode(slugCode)) {
    linkCache.delete(slugCode);
  } else {
    linkCache.clear();
  }
}

export async function getSiteMeta() {
  const now = Date.now();
  if (siteMetaCache.data && now < siteMetaCache.expiresAt) {
    return siteMetaCache.data;
  }
  const doc = await fetchFirestoreDoc('galeri/site_cfg');
  const fields = doc && doc.fields;
  const rawFav = fields && fields.seoFavicon && typeof fields.seoFavicon.stringValue === 'string'
    ? fields.seoFavicon.stringValue.trim()
    : '';
  const validFav = decodeDataImage(rawFav, 220 * 1024) ? rawFav : '';
  const rawTheme = getStr(fields, 'siteTheme', 24).toLowerCase();
  const meta = {
    title: getStr(fields, 'seoTitle', 80) || DEFAULT_SITE_META.title,
    desc: getStr(fields, 'seoDesc', 200) || DEFAULT_SITE_META.desc,
    favicon: validFav,
    siteTheme: rawTheme === 'halloween' ? 'halloween' : 'default',
    version: getStr(fields, 'seoVer', 32) || String(doc && doc.updateTime ? Date.parse(doc.updateTime) || 0 : 0)
  };
  siteMetaCache = { data: meta, expiresAt: now + 20 * 1000 };
  return meta;
}

export async function getCustomLink(slugCode) {
  const key = String(slugCode ?? '').trim().toLowerCase();
  if (!isValidSlugCode(key)) return null;
  const now = Date.now();
  const cached = linkCache.get(key);
  if (cached && now < cached.expiresAt) return cached.data;

  const doc = await fetchFirestoreDoc(`galeri/link_${encodeURIComponent(key)}`);
  const fields = doc && doc.fields;
  if (!fields || getStr(fields, 'kind', 32) !== 'custom_link') {
    if (linkCache.size > 500) linkCache.clear();
    linkCache.set(key, { data: null, expiresAt: now + 8 * 1000 });
    return null;
  }
  const targetUrl = safeHttpUrl(getStr(fields, 'url', 1024));
  if (!targetUrl) {
    linkCache.set(key, { data: null, expiresAt: now + 8 * 1000 });
    return null;
  }
  const rawLogo = fields.logo && typeof fields.logo.stringValue === 'string' ? fields.logo.stringValue.trim() : '';
  const validLogo = decodeDataImage(rawLogo, 320 * 1024) ? rawLogo : '';
  const item = {
    slugCode: key,
    name: getStr(fields, 'name', 80) || key,
    url: targetUrl,
    desc: getStr(fields, 'desc', 200),
    logo: validLogo,
    version: getStr(fields, 'ver', 32) || String(doc && doc.updateTime ? Date.parse(doc.updateTime) || 0 : 0)
  };
  if (linkCache.size > 500) linkCache.clear();
  linkCache.set(key, { data: item, expiresAt: now + 20 * 1000 });
  return item;
}

export function injectSiteMetaHtml(rawHtml, meta, origin) {
  const title = escHtml(meta?.title || DEFAULT_SITE_META.title);
  const desc = escHtml(meta?.desc || DEFAULT_SITE_META.desc);
  const ver = encodeURIComponent(String(meta?.version || '0'));
  const hasFav = !!(meta && meta.favicon);
  const favHref = hasFav ? `/api/favicon?v=${ver}` : '';
  const ogImg = hasFav ? `${origin}/api/favicon?v=${ver}` : '';

  let out = rawHtml;
  out = out.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${title}</title>`);
  out = out.replace(/<meta\s+name="description"\s+content="[^"]*">/i, () => `<meta name="description" content="${desc}">`);
  out = out.replace(/<meta\s+property="og:title"\s+content="[^"]*">/i, () => `<meta property="og:title" content="${title}">`);
  out = out.replace(/<meta\s+property="og:description"\s+content="[^"]*">/i, () => `<meta property="og:description" content="${desc}">`);

  const initTheme = meta?.siteTheme === 'halloween' ? 'halloween' : 'default';
  const extras = [`<script>window.__GEE_INIT_THEME__=${JSON.stringify(initTheme)};</script>`];
  if (favHref) {
    extras.push(`<link rel="icon" href="${escHtml(favHref)}">`);
    extras.push(`<link rel="apple-touch-icon" href="${escHtml(favHref)}">`);
  }
  if (ogImg) {
    extras.push(`<meta property="og:image" content="${escHtml(ogImg)}">`);
    extras.push(`<meta name="twitter:card" content="summary">`);
    extras.push(`<meta name="twitter:title" content="${title}">`);
    extras.push(`<meta name="twitter:description" content="${desc}">`);
    extras.push(`<meta name="twitter:image" content="${escHtml(ogImg)}">`);
  }
  out = out.replace(/<\/head>/i, () => extras.join('') + '</head>');
  return out;
}

export function renderLinkRedirectHtml(link, origin, siteMeta) {
  const title = escHtml(link.name);
  const desc = escHtml(link.desc || `Mengalihkan ke ${link.name}…`);
  const safeUrlAttr = escHtml(link.url);
  const safeUrlJs = JSON.stringify(link.url).replace(/</g, '\\u003c');
  const pageUrl = `${origin}/${link.slugCode}`;
  const ver = encodeURIComponent(String(link.version || '0'));
  const imgUrl = link.logo
    ? `${origin}/api/link-img/${encodeURIComponent(link.slugCode)}?v=${ver}`
    : (siteMeta && siteMeta.favicon ? `${origin}/api/favicon?v=${encodeURIComponent(String(siteMeta.version || '0'))}` : '');
  const favTag = imgUrl ? `<link rel="icon" href="${escHtml(imgUrl)}">` : '';
  const ogImgTags = imgUrl
    ? `<meta property="og:image" content="${escHtml(imgUrl)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${escHtml(imgUrl)}">`
    : `<meta name="twitter:card" content="summary">`;
  const siteName = escHtml(siteMeta?.title || DEFAULT_SITE_META.title);

  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><meta name="description" content="${desc}"><meta property="og:type" content="website"><meta property="og:site_name" content="${siteName}"><meta property="og:url" content="${escHtml(pageUrl)}"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">${ogImgTags}${favTag}<meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${desc}"><meta http-equiv="refresh" content="0;url=${safeUrlAttr}"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#1024b8;color:#fff;font-family:system-ui,-apple-system,sans-serif;text-align:center}.c{max-width:360px;background:#fff;color:#0b0b0f;border:3px solid #0b0b0f;border-radius:18px;padding:22px 20px;box-shadow:6px 6px 0 #0b0b0f}img{width:64px;height:64px;object-fit:cover;border-radius:14px;border:2.5px solid #0b0b0f;margin-bottom:10px}h1{margin:0 0 6px;font-size:20px}p{margin:0 0 16px;font-size:14px;color:#334155}a{display:inline-flex;align-items:center;justify-content:center;min-height:42px;padding:0 18px;background:#ffe14d;color:#0b0b0f;text-decoration:none;font-weight:800;border:2.5px solid #0b0b0f;border-radius:999px;box-shadow:3px 3px 0 #0b0b0f}</style></head><body><div class="c">${imgUrl ? `<img src="${escHtml(imgUrl)}" alt="">` : ''}<h1>${title}</h1><p>${desc}</p><a href="${safeUrlAttr}" rel="noopener noreferrer">Buka Link ↗</a></div><script>try{location.replace(${safeUrlJs});}catch(_){}</script></body></html>`;
}
