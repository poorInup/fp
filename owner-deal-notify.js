const { getOwnerIds } = require('./security');

/** Max owner alerts caused by one user per hour. */
const ACTOR_HOURLY_LIMIT = 20;
/** Max owner alerts across all users per minute. */
const GLOBAL_MINUTE_LIMIT = 20;
/** How long dedupe keys are kept in DB. */
const LOG_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const OWNER_EVENTS = new Set(['created', 'joined', 'completed']);

/** Premium emoji IDs for owner deal alerts (как в эталонных сообщениях). */
const OWNER_EMOJI = {
  created: { id: '5382357040008021292', fallback: '🆕' },
  joined: { id: '5210935566555714476', fallback: '🥷' },
  completed: { id: '5211226456100738227', fallback: '✅' },
  money: { id: '5258204546391351475', fallback: '💰' },
  type: { id: '5203910550542631009', fallback: '📋' },
  description: { id: '6030848053177486888', fallback: '❓' },
  creator: { id: '5258011929993026890', fallback: '👤' },
  seller: { id: '5886285355279193209', fallback: '🏷' },
};

let globalWindow = { start: Date.now(), count: 0 };
const actorWindows = new Map();

function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function ensureNotifyLog(db) {
  if (!db.owner) db.owner = {};
  if (!db.owner.deal_notify_log || typeof db.owner.deal_notify_log !== 'object') {
    db.owner.deal_notify_log = {};
  }
  return db.owner.deal_notify_log;
}

function pruneNotifyLog(log) {
  const cutoff = Date.now() - LOG_TTL_MS;
  for (const tag of Object.keys(log)) {
    const entry = log[tag] || {};
    const last = Math.max(
      entry.created ? Date.parse(entry.created) : 0,
      entry.joined ? Date.parse(entry.joined) : 0,
      entry.completed ? Date.parse(entry.completed) : 0,
    );
    if (!last || last < cutoff) delete log[tag];
  }
}

function alreadyNotified(log, tag, event) {
  return !!(log[tag] && log[tag][event]);
}

function markNotified(log, tag, event) {
  if (!log[tag]) log[tag] = {};
  log[tag][event] = new Date().toISOString();
}

function checkActorRate(actorUserId) {
  const id = Number(actorUserId);
  if (!id) return true;
  const now = Date.now();
  let bucket = actorWindows.get(id);
  if (!bucket || now - bucket.start > 60 * 60 * 1000) {
    bucket = { start: now, count: 0 };
    actorWindows.set(id, bucket);
  }
  if (bucket.count >= ACTOR_HOURLY_LIMIT) return false;
  bucket.count += 1;
  return true;
}

function checkGlobalRate() {
  const now = Date.now();
  if (now - globalWindow.start > 60 * 1000) {
    globalWindow = { start: now, count: 0 };
  }
  if (globalWindow.count >= GLOBAL_MINUTE_LIMIT) return false;
  globalWindow.count += 1;
  return true;
}

function canNotifyOwner(db, tag, event, actorUserId) {
  if (!OWNER_EVENTS.has(event)) return { ok: false, reason: 'unknown_event' };
  const log = ensureNotifyLog(db);
  pruneNotifyLog(log);
  if (alreadyNotified(log, tag, event)) return { ok: false, reason: 'dedupe' };
  if (!checkGlobalRate()) return { ok: false, reason: 'global_rate' };
  if (!checkActorRate(actorUserId)) return { ok: false, reason: 'actor_rate' };
  return { ok: true, log };
}

function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function premiumEmoji(key) {
  const e = OWNER_EMOJI[key];
  if (!e) return '';
  return `<tg-emoji emoji-id="${e.id}">${e.fallback}</tg-emoji>`;
}

function dealTypeLabel(deal) {
  return (deal.deal_type || 'sell').toLowerCase() === 'buy' ? 'Покупка' : 'Продажа';
}

function creatorRole(deal) {
  return (deal.deal_type || 'sell').toLowerCase() === 'buy' ? 'buyer' : 'seller';
}

function amountLine(deal) {
  const amount = `${deal.amount} ${deal.currency || 'TON'}`;
  return `${premiumEmoji('money')} ${esc(amount)}`;
}

function descriptionLine(deal) {
  const desc = String(deal.description || '').trim();
  return `${premiumEmoji('description')} Описание сделки: ${esc(desc)}`;
}

function formatPartyFromDeal(deal, role) {
  const first_name = role === 'seller'
    ? (deal.seller_first_name || '')
    : (deal.buyer_first_name || '');
  const username = role === 'seller'
    ? (deal.seller_username || '')
    : (deal.buyer_username || '');
  const name = String(first_name).trim();
  const uname = String(username).trim().replace(/^@/, '');
  if (name && uname) {
    return `${esc(name)} (<a href="https://t.me/${esc(uname)}">@${esc(uname)}</a>)`;
  }
  if (uname) return `<a href="https://t.me/${esc(uname)}">@${esc(uname)}</a>`;
  if (name) return esc(name);
  return '—';
}

function buildOwnerDealText(event, deal, tag) {
  const dealTag = esc(tag);
  switch (event) {
    case 'created':
      return [
        `${premiumEmoji('created')} Новая сделка`,
        dealTag,
        amountLine(deal),
        `${premiumEmoji('type')} Тип: ${esc(dealTypeLabel(deal))}`,
        descriptionLine(deal),
        `${premiumEmoji('creator')} Создатель: ${formatPartyFromDeal(deal, creatorRole(deal))}`,
      ].join('\n');
    case 'joined':
      return [
        `${premiumEmoji('joined')} В сделку вошла вторая сторона`,
        dealTag,
        amountLine(deal),
        descriptionLine(deal),
        `🛒 Покупатель: ${formatPartyFromDeal(deal, 'buyer')}`,
        `${premiumEmoji('seller')} Продавец: ${formatPartyFromDeal(deal, 'seller')}`,
      ].join('\n');
    case 'completed': {
      const body = [
        `${premiumEmoji('completed')} Сделка завершена`,
        dealTag,
        amountLine(deal),
        descriptionLine(deal),
        `🛒 Покупатель: ${formatPartyFromDeal(deal, 'buyer')}`,
        `${premiumEmoji('seller')} Продавец: ${formatPartyFromDeal(deal, 'seller')}`,
      ].join('\n');
      return `<b>${body}</b>`;
    }
    default:
      return null;
  }
}

async function sendOwnerHtml(bot, chatId, text) {
  if (!bot?.telegram || !chatId) return;
  try {
    await bot.telegram.sendMessage(chatId, text, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    });
  } catch (err) {
    console.error(`Owner deal notify → ${chatId}:`, err.message);
  }
}

/**
 * Notify owners about a deal lifecycle event.
 * Anti-spam: per-deal dedupe, per-actor hourly cap, global minute cap.
 */
async function notifyOwnersDealEvent(bot, event, { deal, tag, actorUserId, db, webAppUrl, saveDB }) {
  if (!bot || !deal || !tag || !db) return;

  const owners = getOwnerIds();
  if (!owners.size) return;

  const gate = canNotifyOwner(db, tag, event, actorUserId);
  if (!gate.ok) {
    if (gate.reason !== 'dedupe') {
      console.warn(`Owner deal notify skipped (${gate.reason}): ${event} ${tag}`);
    }
    return;
  }

  const text = buildOwnerDealText(event, deal, tag);
  if (!text) return;

  markNotified(gate.log, tag, event);
  if (typeof saveDB === 'function') saveDB();

  await Promise.all(
    [...owners].map((ownerId) => sendOwnerHtml(bot, ownerId, text)),
  );
}

module.exports = {
  notifyOwnersDealEvent,
  canNotifyOwner,
};
