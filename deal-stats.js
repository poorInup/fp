function round2(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Number(x.toFixed(2));
}

function usdPerUnit(currency, rates) {
  const c = String(currency || '').toUpperCase();
  if (c === 'USDT') return 1;
  if (c === 'TON') return Number(rates.ton_usd) || 0;
  if (c === 'BTC') return Number(rates.btc_usd) || 0;
  if (c === 'ETH') return Number(rates.eth_usd) || 0;
  if (c === 'RUB') {
    const usdtRub = Number(rates.usdt_rub) || 0;
    return usdtRub > 0 ? 1 / usdtRub : 0;
  }
  if (c === 'STARS') return 0.015;
  if (c === 'EUR') return 1.08;
  if (c === 'GBP') return 1.27;
  if (c === 'CNY') return 0.14;
  if (c === 'JPY') return 0.0067;
  if (c === 'TRY') return 0.031;
  if (c === 'UAH') return 0.024;
  if (c === 'KZT') return 0.0021;
  if (c === 'USD') return 1;
  return 0;
}

/** How many `to` units per 1 `from` unit. */
function crossRate(from, to, rates) {
  const fromUsd = usdPerUnit(from, rates);
  const toUsd = usdPerUnit(to, rates);
  if (!fromUsd || !toUsd) return null;
  return fromUsd / toUsd;
}

function dealAmountUsd(deal, rates) {
  const amount = Number(deal.escrow_amount ?? deal.amount) || 0;
  const currency = (deal.escrow_currency || deal.currency || 'TON').toUpperCase();
  const usd = usdPerUnit(currency, rates);
  if (!usd) return 0;
  return round2(amount * usd);
}

function userInDeal(deal, uid) {
  const id = Number(uid);
  if (deal.seller_id != null && Number(deal.seller_id) === id) return true;
  if (deal.buyer_id != null && Number(deal.buyer_id) === id) return true;
  return false;
}

function collectAllDeals(db) {
  const seen = new Set();
  const list = [];
  for (const bucket of ['as_seller', 'as_buyer']) {
    for (const deal of Object.values(db.deals?.[bucket] || {})) {
      const key = `${deal.created_at}-${deal.seller_id}-${deal.buyer_id}-${deal.amount}-${deal.currency}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(deal);
    }
  }
  return list;
}

function collectUserDeals(db, userId) {
  const seen = new Set();
  const list = [];
  for (const bucket of ['as_seller', 'as_buyer']) {
    for (const [tag, deal] of Object.entries(db.deals?.[bucket] || {})) {
      if (!userInDeal(deal, userId)) continue;
      if (seen.has(tag)) continue;
      seen.add(tag);
      list.push(deal);
    }
  }
  return list;
}

function computeDealCountsFromList(deals) {
  let active = 0;
  let completed = 0;
  let cancelled = 0;
  for (const d of deals) {
    const s = d.status || '';
    if (s === 'completed') completed++;
    else if (s === 'cancelled') cancelled++;
    else active++;
  }
  return {
    successful: completed,
    active,
    completed,
    cancelled,
    total: active + completed + cancelled,
  };
}

function computeTradingVolumeUsd(deals, rates) {
  let volume = 0;
  for (const d of deals) {
    if (d.status !== 'completed') continue;
    volume += dealAmountUsd(d, rates);
  }
  return round2(volume);
}

function computeUserDealStats(db, userId, rates) {
  const deals = collectUserDeals(db, userId);
  return {
    deal_counts: computeDealCountsFromList(deals),
    trading_volume_usd: computeTradingVolumeUsd(deals, rates),
  };
}

function computePlatformDealStats(db, rates) {
  const deals = collectAllDeals(db);
  return {
    deal_counts: computeDealCountsFromList(deals),
    trading_volume_usd: computeTradingVolumeUsd(deals, rates),
  };
}

function defaultDealCounts() {
  return { successful: null, active: null, completed: null, cancelled: null, total: null };
}

function defaultUserStatsOverrides() {
  return {
    trading_volume_usd: null,
    deal_counts: defaultDealCounts(),
  };
}

function ensureUserStatsOverrides(user) {
  if (!user) return defaultUserStatsOverrides();
  if (!user.stats_overrides) {
    user.stats_overrides = defaultUserStatsOverrides();
  } else {
    const o = user.stats_overrides;
    if (!o.deal_counts) {
      o.deal_counts = defaultDealCounts();
    } else if (o.deal_counts.successful === undefined) {
      o.deal_counts.successful = null;
    }
    if (o.trading_volume_usd === undefined) o.trading_volume_usd = null;
  }
  return user.stats_overrides;
}

function applyUserCountOverrides(user, raw) {
  const o = ensureUserStatsOverrides(user).deal_counts || {};
  const pick = (key, fallback) => {
    const v = o[key];
    return v != null && v >= 0 ? v : fallback;
  };
  return {
    successful: pick('successful', raw.successful != null ? raw.successful : raw.completed),
    active: pick('active', raw.active),
    completed: pick('completed', raw.completed),
    cancelled: pick('cancelled', raw.cancelled),
    total: pick('total', raw.total),
  };
}

/** Personal deal stats for one user (admin overrides apply only to that user). */
function getUserDealStats(db, userId, rates) {
  const raw = computeUserDealStats(db, userId, rates || {});
  const user = db.users?.[String(userId)];
  if (!user) return raw;
  ensureUserStatsOverrides(user);
  return {
    deal_counts: applyUserCountOverrides(user, raw.deal_counts),
    trading_volume_usd:
      user.stats_overrides.trading_volume_usd != null
        ? Number(user.stats_overrides.trading_volume_usd)
        : raw.trading_volume_usd,
  };
}

module.exports = {
  usdPerUnit,
  crossRate,
  dealAmountUsd,
  collectAllDeals,
  collectUserDeals,
  computeDealCountsFromList,
  computeTradingVolumeUsd,
  computeUserDealStats,
  computePlatformDealStats,
  getUserDealStats,
  ensureUserStatsOverrides,
  defaultUserStatsOverrides,
  defaultDealCounts,
  userInDeal,
};
