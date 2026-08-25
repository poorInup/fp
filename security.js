/**
 * Central access control and HTTP hardening helpers.
 * Owner - Telegram IDs from OWNER_IDS in .env.
 * Admin - owners, ADMIN_IDS in .env, or fp_panel_admin from bot command.
 */

function parseIdList(raw) {
  return String(raw || '')
    .split(/[,\s;]+/)
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s))
    .map(Number);
}

const SENSITIVE_PATH_RE =
  /^\/(?:database\.json|\.env(?:\..*)?|server\.js|package(?:-lock)?\.json|bot\.js)(?:\/|$)/i;

const SENSITIVE_DIR_RE = /^\/(?:lib|scripts|node_modules|deploy|dist|logs)(?:\/|$)/i;

function uniqueIdSet(ids) {
  return new Set(ids.filter((id) => Number.isFinite(id) && id > 0));
}

function getOwnerIds() {
  return uniqueIdSet(parseIdList(process.env.OWNER_IDS));
}

function getAdminIds() {
  return uniqueIdSet(parseIdList(process.env.ADMIN_IDS));
}

function isOwnerId(userId) {
  return getOwnerIds().has(Number(userId));
}

/** Admin: owner, ADMIN_IDS env, or fp_panel_admin from bot command. */
function isAdminUser(user) {
  if (!user) return false;
  return isOwnerId(user.id) || getAdminIds().has(Number(user.id)) || !!user.fp_panel_admin;
}

/** Sync UI flags; owner/admin from env lists or DB flag. */
function syncAccessFlags(user) {
  if (!user) return user;
  if (user.is_admin) user.fp_panel_admin = true;
  delete user.is_owner;
  delete user.is_admin;
  user.fp_panel_owner = isOwnerId(user.id);
  if (isOwnerId(user.id) || getAdminIds().has(Number(user.id))) {
    user.fp_panel_admin = true;
  } else if (user.fp_panel_admin == null) {
    user.fp_panel_admin = false;
  }
  return user;
}

function stripLegacyAccessFlags(db) {
  let changed = false;
  for (const u of Object.values(db?.users || {})) {
    if ('is_owner' in u || 'is_admin' in u) changed = true;
    const before = `${!!u.fp_panel_owner}:${!!u.fp_panel_admin}`;
    syncAccessFlags(u);
    if (before !== `${!!u.fp_panel_owner}:${!!u.fp_panel_admin}`) changed = true;
  }
  return changed;
}

function blockSensitivePaths(req, res, next) {
  const p = req.path || '';
  if (SENSITIVE_PATH_RE.test(p) || SENSITIVE_DIR_RE.test(p)) {
    return res.status(404).json({ detail: 'Not found' });
  }
  next();
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.removeHeader('X-Powered-By');
  next();
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  if (Array.isArray(fwd) && fwd[0]) {
    return String(fwd[0]).trim().slice(0, 64);
  }
  const raw = req.ip || req.socket?.remoteAddress || 'unknown';
  return String(raw).replace(/^::ffff:/, '').slice(0, 64);
}

function createRateLimiter({
  windowMs = 60_000,
  max = 120,
  name = 'default',
  keyFn,
  skip,
  message = 'Too many requests',
} = {}) {
  const hits = new Map();
  const cleanupMs = Math.max(windowMs * 2, 120_000);
  let lastCleanup = Date.now();

  function cleanup(now) {
    if (now - lastCleanup < cleanupMs) return;
    lastCleanup = now;
    for (const [key, bucket] of hits) {
      if (now - bucket.start > windowMs) hits.delete(key);
    }
  }

  return function rateLimit(req, res, next) {
    if (typeof skip === 'function' && skip(req)) return next();

    const now = Date.now();
    cleanup(now);
    const clientKey = keyFn ? keyFn(req) : getClientIp(req);
    const storeKey = `${name}:${clientKey}`;
    let bucket = hits.get(storeKey);
    if (!bucket || now - bucket.start > windowMs) {
      bucket = { start: now, count: 0 };
      hits.set(storeKey, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.start + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ detail: message });
    }
    next();
  };
}

/** Temporary IP ban after sustained flood (in-memory). */
function createFloodBanGuard({
  windowMs = 60_000,
  max = 400,
  banMs = 15 * 60_000,
} = {}) {
  const hits = new Map();
  const bans = new Map();

  return function floodBan(req, res, next) {
    const ip = getClientIp(req);
    const bannedUntil = bans.get(ip);
    const now = Date.now();
    if (bannedUntil && bannedUntil > now) {
      const retryAfter = Math.max(1, Math.ceil((bannedUntil - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ detail: 'Temporarily blocked' });
    }
    if (bannedUntil) bans.delete(ip);

    let bucket = hits.get(ip);
    if (!bucket || now - bucket.start > windowMs) {
      bucket = { start: now, count: 0 };
      hits.set(ip, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      bans.set(ip, now + banMs);
      hits.delete(ip);
      console.warn('[flood-ban]', ip, 'blocked for', banMs / 1000, 'sec');
      res.setHeader('Retry-After', String(Math.ceil(banMs / 1000)));
      return res.status(429).json({ detail: 'Temporarily blocked' });
    }
    next();
  };
}

function rejectOversizedPath(maxLen = 512) {
  return function oversizedPath(req, res, next) {
    const path = req.path || req.url || '';
    if (path.length > maxLen) {
      return res.status(414).json({ detail: 'URI too long' });
    }
    next();
  };
}

/** Layered limits: global → API → sensitive routes. */
function registerDdosProtection(app) {
  app.use(rejectOversizedPath());
  app.use(createFloodBanGuard({
    windowMs: 60_000,
    max: Number(process.env.FLOOD_BAN_MAX_RPM) || 450,
    banMs: Number(process.env.FLOOD_BAN_MS) || 15 * 60_000,
  }));
  app.use(createRateLimiter({
    name: 'global',
    windowMs: 60_000,
    max: Number(process.env.RATE_GLOBAL_RPM) || 200,
  }));
  app.use(createRateLimiter({
    name: 'api',
    windowMs: 60_000,
    max: Number(process.env.RATE_API_RPM) || 90,
    skip: (req) => !String(req.path || '').startsWith('/api/'),
    message: 'API rate limit exceeded',
  }));
  app.use(createRateLimiter({
    name: 'auth',
    windowMs: 60_000,
    max: Number(process.env.RATE_AUTH_RPM) || 25,
    skip: (req) => req.path !== '/api/auth/initdata',
    message: 'Auth rate limit exceeded',
  }));
  app.use(createRateLimiter({
    name: 'owner',
    windowMs: 60_000,
    max: Number(process.env.RATE_OWNER_RPM) || 40,
    skip: (req) => !String(req.path || '').startsWith('/api/owner/'),
    message: 'Owner API rate limit exceeded',
  }));
  app.use(createRateLimiter({
    name: 'admin',
    windowMs: 60_000,
    max: Number(process.env.RATE_ADMIN_RPM) || 40,
    skip: (req) => !String(req.path || '').startsWith('/api/admin/'),
    message: 'Admin API rate limit exceeded',
  }));
  app.use(createRateLimiter({
    name: 'broadcast',
    windowMs: 5 * 60_000,
    max: Number(process.env.RATE_BROADCAST_MAX) || 3,
    skip: (req) => !(req.method === 'POST' && req.path === '/api/owner/broadcast'),
    message: 'Broadcast rate limit exceeded',
  }));
}

function safeApiError(err, fallback = 'Request failed') {
  if (!err) return fallback;
  const msg = String(err.message || err);
  if (/token|secret|password|key|BOT_TOKEN|\.env/i.test(msg)) return fallback;
  return fallback;
}

function logOwnerAction(action, actorId, details = {}) {
  console.log('[owner]', JSON.stringify({
    action,
    actor_id: Number(actorId),
    at: new Date().toISOString(),
    ...details,
  }));
}

module.exports = {
  getOwnerIds,
  getAdminIds,
  isOwnerId,
  isAdminUser,
  syncAccessFlags,
  stripLegacyAccessFlags,
  blockSensitivePaths,
  securityHeaders,
  getClientIp,
  createRateLimiter,
  createFloodBanGuard,
  registerDdosProtection,
  safeApiError,
  logOwnerAction,
};
