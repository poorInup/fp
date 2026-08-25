function defaultOwnerState() {
  return {
    settings: {
      logs_channel: '',
      escrow_username: '',
      reviews_channel_username: '',
      banner_url: '',
      ton_address: '',
      usdt_address: '',
    },
    banned: [],
    whitelist: [],
    escrow_accounts: [],
    active_escrow_phone: '',
    admin_requests: [],
    deal_notify_log: {},
  };
}

function defaultAdminState() {
  return {
    trading_volume_usd: null,
    deal_counts: { successful: null, active: null, completed: null, cancelled: null, total: null },
  };
}

const {
  isOwnerId,
  isAdminUser,
  stripLegacyAccessFlags,
  safeApiError,
  logOwnerAction,
} = require('./security');

function grantPanelAccess(db, { ensureUser, saveDB }, tgUser) {
  ensureDbShape(db);
  const u = ensureUser(tgUser.id, {
    first_name: tgUser.first_name,
    last_name: tgUser.last_name,
    username: tgUser.username,
  });
  u.fp_panel_admin = true;
  saveDB();
  return u;
}

const ADMIN_REQ_PREFIX = 'adminreq:';

function getAdminRequests(db) {
  ensureDbShape(db);
  return db.owner.admin_requests;
}

function findPendingAdminRequest(db, userId) {
  return getAdminRequests(db).find(
    (r) => Number(r.user_id) === Number(userId) && r.status === 'pending',
  );
}

function grantWorkerAccess(db, tgUser, { ensureUser, saveDB }) {
  ensureDbShape(db);
  const u = ensureUser(tgUser.id, {
    first_name: tgUser.first_name,
    last_name: tgUser.last_name,
    username: tgUser.username,
  });
  if (isAdminUser(u)) return { ok: false, code: 'already_admin', user: u };

  db.owner.admin_requests = getAdminRequests(db).filter(
    (r) => Number(r.user_id) !== Number(u.id),
  );

  const user = grantPanelAccess(db, { ensureUser, saveDB }, tgUser);
  return { ok: true, user };
}

function createAdminAccessRequest(db, tgUser, ensureUser) {
  ensureDbShape(db);
  const u = ensureUser(tgUser.id, {
    first_name: tgUser.first_name,
    last_name: tgUser.last_name,
    username: tgUser.username,
  });
  if (isAdminUser(u)) return { ok: false, code: 'already_admin', user: u };
  const existing = findPendingAdminRequest(db, u.id);
  if (existing) return { ok: false, code: 'pending', request: existing, user: u };
  const request = {
    user_id: u.id,
    first_name: u.first_name || tgUser.first_name || '',
    username: u.username || tgUser.username || '',
    requested_at: new Date().toISOString(),
    status: 'pending',
  };
  getAdminRequests(db).push(request);
  return { ok: true, request, user: u };
}

function parseAdminReqCallback(data) {
  if (!data || !data.startsWith(ADMIN_REQ_PREFIX)) return null;
  const rest = data.slice(ADMIN_REQ_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep === -1) return null;
  const action = rest.slice(0, sep);
  const userId = Number(rest.slice(sep + 1));
  if (!['approve', 'deny'].includes(action) || !Number.isFinite(userId) || userId <= 0) return null;
  return { action, userId };
}

function resolveAdminAccessRequest(db, userId, approved, { ensureUser, saveDB, grantPanelAccess }) {
  ensureDbShape(db);
  const requests = getAdminRequests(db);
  const idx = requests.findIndex(
    (r) => Number(r.user_id) === Number(userId) && r.status === 'pending',
  );
  if (idx === -1) return { ok: false, code: 'not_found' };
  const request = requests[idx];
  requests.splice(idx, 1);
  if (approved) {
    const u = grantPanelAccess(db, { ensureUser, saveDB }, {
      id: request.user_id,
      first_name: request.first_name,
      username: request.username,
    });
    return { ok: true, approved: true, user: u, request };
  }
  saveDB();
  return { ok: true, approved: false, request };
}

function ensureDbShape(db) {
  if (!db.admin) {
    db.admin = defaultAdminState();
  } else {
    if (!db.admin.deal_counts) {
      db.admin.deal_counts = { successful: null, active: null, completed: null, cancelled: null, total: null };
    } else if (db.admin.deal_counts.successful === undefined) {
      db.admin.deal_counts.successful = null;
    }
    if (db.admin.trading_volume_usd === undefined) {
      db.admin.trading_volume_usd = null;
    }
  }
  if (!db.owner) db.owner = defaultOwnerState();
  if (!Array.isArray(db.owner.admin_requests)) db.owner.admin_requests = [];
  if (!db.owner.deal_notify_log || typeof db.owner.deal_notify_log !== 'object') {
    db.owner.deal_notify_log = {};
  }
  return stripLegacyAccessFlags(db);
}

function isUserBanned(db, userId) {
  ensureDbShape(db);
  return db.owner.banned.some((b) => Number(b.user_id) === Number(userId));
}

function banUserByIdentifier(db, identifier, ensureUser, reason = '') {
  ensureDbShape(db);
  const target = resolveUserRecord(db, identifier, ensureUser);
  if (!target) return { ok: false, error: 'not_found' };
  if (!db.owner.banned.some((b) => Number(b.user_id) === Number(target.id))) {
    db.owner.banned.push({
      user_id: target.id,
      first_name: target.first_name || '',
      username: target.username || '',
      reason: String(reason || '').trim(),
      banned_at: new Date().toISOString(),
    });
  }
  return { ok: true, user: target };
}

function unbanUserByIdentifier(db, identifier, ensureUser) {
  ensureDbShape(db);
  const target = resolveUserRecord(db, identifier, ensureUser);
  if (!target) return { ok: false, error: 'not_found' };
  db.owner.banned = db.owner.banned.filter((b) => Number(b.user_id) !== Number(target.id));
  return { ok: true, user: target };
}

const {
  collectAllDeals,
  computeDealCountsFromList,
  computePlatformDealStats,
  getUserDealStats,
  ensureUserStatsOverrides,
} = require('./deal-stats');

function computeDealCounts(db) {
  return computeDealCountsFromList(collectAllDeals(db));
}

/** Platform-wide stats (no per-user admin overrides). */
function getPlatformStats(db, rates) {
  ensureDbShape(db);
  return computePlatformDealStats(db, rates || {});
}

function resolveUserRecord(db, identifier, ensureUser) {
  const raw = String(identifier || '').trim();
  if (!raw) return null;
  const idStr = raw.replace(/^@/, '');
  if (/^\d+$/.test(idStr)) {
    const key = String(idStr);
    if (db.users[key]) return db.users[key];
    return ensureUser(Number(idStr), {});
  }
  const uname = idStr.toLowerCase();
  for (const u of Object.values(db.users)) {
    if (u.username && u.username.toLowerCase() === uname) return u;
  }
  return null;
}

function registerAdminRoutes(app, ctx) {
  const {
    db,
    saveDB,
    requireUser,
    getInitDataFromRequest,
    getBot,
    ZERO_BALANCE,
    getMarketRates,
  } = ctx;

  function requireAdmin(req, res) {
    const user = requireUser(req, res);
    if (!user) return null;
    if (!isAdminUser(user)) {
      res.status(403).json({ detail: 'Forbidden' });
      return null;
    }
    return user;
  }

  function requireOwner(req, res) {
    const user = requireUser(req, res);
    if (!user) return null;
    if (!isOwnerId(user.id)) {
      res.status(403).json({ detail: 'Forbidden' });
      return null;
    }
    return user;
  }

  app.get('/api/admin/me', (req, res) => {
    const user = requireAdmin(req, res);
    if (!user) return;
    res.json({ is_admin: true, user_id: user.id });
  });

  app.get('/api/stats', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const rates = typeof getMarketRates === 'function' ? getMarketRates() : {};
    res.json(getUserDealStats(db, user.id, rates));
  });

  app.get('/api/admin/stats', (req, res) => {
    const user = requireAdmin(req, res);
    if (!user) return;
    const rates = typeof getMarketRates === 'function' ? getMarketRates() : {};
    res.json(getUserDealStats(db, user.id, rates));
  });

  app.post('/api/admin/credit-self', (req, res) => {
    const user = requireAdmin(req, res);
    if (!user) return;
    const currency = (req.body.currency || 'TON').toUpperCase();
    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 1_000_000) {
      return res.status(400).json({ detail: 'Invalid amount' });
    }
    if (!user.balance[currency] && user.balance[currency] !== 0) {
      user.balance[currency] = 0;
    }
    user.balance[currency] = Number((user.balance[currency] + amount).toFixed(8));
    user.transactions.unshift({
      id: 'tx_' + Date.now(),
      type: 'admin_credit',
      amount,
      currency,
      created_at: new Date().toISOString(),
      text_plain: amount < 0 ? 'Admin debit' : 'Admin credit',
    });
    saveDB();
    res.json({ balance: user.balance[currency] });
  });

  app.post('/api/admin/volume-override', (req, res) => {
    const user = requireAdmin(req, res);
    if (!user) return;
    const amount = Number(req.body.amount_usd);
    if (!Number.isFinite(amount) || amount < 0) {
      return res.status(400).json({ detail: 'Invalid amount' });
    }
    ensureUserStatsOverrides(user);
    user.stats_overrides.trading_volume_usd = amount;
    saveDB();
    const rates = typeof getMarketRates === 'function' ? getMarketRates() : {};
    res.json({ ok: true, ...getUserDealStats(db, user.id, rates) });
  });

  app.post('/api/admin/deal-counts-override', (req, res) => {
    const user = requireAdmin(req, res);
    if (!user) return;
    ensureUserStatsOverrides(user);
    const keys = ['successful', 'active', 'completed', 'cancelled', 'total'];
    for (const key of keys) {
      const v = req.body[key];
      if (v === null || v === undefined || v === '') {
        user.stats_overrides.deal_counts[key] = null;
      } else {
        const n = Number(v);
        user.stats_overrides.deal_counts[key] = Number.isFinite(n) && n >= 0 ? n : null;
      }
    }
    saveDB();
    const rates = typeof getMarketRates === 'function' ? getMarketRates() : {};
    res.json({ ok: true, ...getUserDealStats(db, user.id, rates) });
  });

  app.get('/api/owner/me', (req, res) => {
    const user = requireOwner(req, res);
    if (!user) return;
    res.json({ is_owner: true, user_id: user.id });
  });

  app.get('/api/owner/settings', (req, res) => {
    if (!requireOwner(req, res)) return;
    ensureDbShape(db);
    res.json({ ...db.owner.settings });
  });

  app.post('/api/owner/settings', (req, res) => {
    if (!requireOwner(req, res)) return;
    ensureDbShape(db);
    const fields = ['logs_channel', 'escrow_username', 'reviews_channel_username', 'banner_url', 'ton_address', 'usdt_address'];
    for (const f of fields) {
      if (req.body[f] != null) db.owner.settings[f] = String(req.body[f]).trim();
    }
    saveDB();
    res.json({ ok: true, ...db.owner.settings });
  });

  app.get('/api/owner/banned', (req, res) => {
    if (!requireOwner(req, res)) return;
    ensureDbShape(db);
    res.json({ items: db.owner.banned });
  });

  app.post('/api/owner/ban', (req, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const result = banUserByIdentifier(db, req.body.identifier, ctx.ensureUser, req.body.reason);
    if (!result.ok) return res.status(404).json({ detail: 'User not found' });
    if (isOwnerId(result.user.id)) {
      return res.status(400).json({ detail: 'Cannot ban owner' });
    }
    saveDB();
    logOwnerAction('ban', owner.id, { target_id: result.user.id });
    res.json({ ok: true });
  });

  app.post('/api/owner/unban', (req, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const result = unbanUserByIdentifier(db, req.body.identifier, ctx.ensureUser);
    if (!result.ok) return res.status(404).json({ detail: 'User not found' });
    saveDB();
    logOwnerAction('unban', owner.id, { target_id: result.user.id });
    res.json({ ok: true });
  });

  app.get('/api/owner/whitelist', (req, res) => {
    if (!requireOwner(req, res)) return;
    ensureDbShape(db);
    const items = db.owner.whitelist.map((id) => {
      const u = db.users[String(id)] || { id };
      return {
        user_id: Number(id),
        first_name: u.first_name || '',
        username: u.username || '',
      };
    });
    res.json({ items });
  });

  app.post('/api/owner/whitelist/add', (req, res) => {
    if (!requireOwner(req, res)) return;
    const uid = Number(req.body.user_id);
    if (!uid) return res.status(400).json({ detail: 'Invalid user_id' });
    ensureDbShape(db);
    if (!db.owner.whitelist.includes(uid)) db.owner.whitelist.push(uid);
    saveDB();
    res.json({ ok: true });
  });

  app.post('/api/owner/whitelist/remove', (req, res) => {
    if (!requireOwner(req, res)) return;
    const uid = Number(req.body.user_id);
    ensureDbShape(db);
    db.owner.whitelist = db.owner.whitelist.filter((id) => Number(id) !== uid);
    saveDB();
    res.json({ ok: true });
  });

  app.post('/api/owner/resolve-user', (req, res) => {
    if (!requireOwner(req, res)) return;
    const query = (req.body.query || '').trim();
    const u = resolveUserRecord(db, query, ctx.ensureUser);
    if (!u) return res.json({ ok: false, error: 'User not found' });
    ensureDbShape(db);
    res.json({
      ok: true,
      user_id: u.id,
      first_name: u.first_name || '',
      username: u.username || '',
      in_whitelist: db.owner.whitelist.includes(Number(u.id)),
    });
  });

  app.post('/api/owner/validate-chat', async (req, res) => {
    if (!requireOwner(req, res)) return;
    const chatId = String(req.body.chat_id || '').trim();
    if (!chatId) return res.json({ ok: false, error: 'Empty chat_id' });
    const bot = getBot();
    if (!bot) return res.json({ ok: false, error: 'Bot not configured' });
    try {
      const chat = await bot.telegram.getChat(chatId);
      const typeLabels = {
        channel: 'channel',
        supergroup: 'supergroup',
        group: 'group',
        private: 'private',
      };
      res.json({
        ok: true,
        title: chat.title || chat.username || String(chat.id),
        type: chat.type,
        type_label: typeLabels[chat.type] || chat.type,
      });
    } catch (e) {
      res.json({ ok: false, error: safeApiError(e, 'Cannot access chat') });
    }
  });

  app.get('/api/owner/broadcast/stats', (req, res) => {
    if (!requireOwner(req, res)) return;
    const users = Object.values(db.users);
    res.json({
      all: users.length,
      admins: users.filter((u) => isAdminUser(u)).length,
    });
  });

  app.post('/api/owner/broadcast', async (req, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;
    const text = (req.body.text || '').trim();
    const target = req.body.target === 'admins' ? 'admins' : 'all';
    const parse_mode = req.body.parse_mode === 'Markdown' ? 'Markdown' : 'HTML';
    if (!text) return res.status(400).json({ detail: 'Empty text' });
    if (text.length > 4000) return res.status(400).json({ detail: 'Text too long' });
    const bot = getBot();
    if (!bot) return res.status(503).json({ detail: 'Bot not configured' });

    let recipients = Object.values(db.users);
    if (target === 'admins') recipients = recipients.filter((u) => isAdminUser(u));

    let sent = 0;
    let failed = 0;
    for (const u of recipients) {
      try {
        await bot.telegram.sendMessage(u.id, text, { parse_mode });
        sent++;
      } catch {
        failed++;
      }
    }
    logOwnerAction('broadcast', owner.id, { target, sent, failed, total: recipients.length });
    res.json({ ok: true, sent, failed, total: recipients.length });
  });

  app.get('/api/owner/escrow-accounts', (req, res) => {
    if (!requireOwner(req, res)) return;
    ensureDbShape(db);
    res.json({
      accounts: db.owner.escrow_accounts,
      active: db.owner.active_escrow_phone || '',
    });
  });

  app.post('/api/owner/escrow-accounts/active', (req, res) => {
    if (!requireOwner(req, res)) return;
    const phone = String(req.body.phone || '').trim();
    ensureDbShape(db);
    db.owner.active_escrow_phone = phone;
    saveDB();
    res.json({ ok: true });
  });

  app.delete('/api/owner/escrow-accounts/:phone', (req, res) => {
    if (!requireOwner(req, res)) return;
    const phone = decodeURIComponent(req.params.phone);
    ensureDbShape(db);
    db.owner.escrow_accounts = db.owner.escrow_accounts.filter((a) => a.phone !== phone);
    if (db.owner.active_escrow_phone === phone) db.owner.active_escrow_phone = '';
    saveDB();
    res.json({ ok: true });
  });

}


module.exports = {
  registerAdminRoutes,
  grantPanelAccess,
  grantWorkerAccess,
  createAdminAccessRequest,
  parseAdminReqCallback,
  resolveAdminAccessRequest,
  findPendingAdminRequest,
  isUserBanned,
  banUserByIdentifier,
  unbanUserByIdentifier,
  ensureDbShape,
  defaultOwnerState,
  defaultAdminState,
};
