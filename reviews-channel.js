'use strict';

// Prefixes and item pools for fake review messages
const DEAL_PREFIXES = ['DEAL', 'TON', 'BTC', 'ETH', 'USDT', 'TRX', 'SOL', 'NC', 'OP'];
const CURRENCIES = ['USDT', 'TON', 'BTC', 'ETH'];
const ITEM_BASES = ['gaming account', 'TG account', 'NFT', 'NFT username'];

const MIN_INTERVAL_MS = 5000;

// Custom emoji IDs (замените на свои при необходимости)
const EMOJI_COIN = { id: '5460825220627595728', fallback: '🪙' };
const EMOJI_CAL = { id: '5460773285883051531', fallback: '📆' };
const EMOJI_MONEY = { id: '5460993939827884284', fallback: '💰' };
const EMOJI_SLOT = { id: '5404558404565875143', fallback: '🎰' };
const EMOJI_HEART = { id: '5460645510605994881', fallback: '❤️‍🔥' };

function platformName() {
  const name = String(process.env.REVIEWS_PLATFORM_NAME || 'Gram').trim();
  return name || 'Gram';
}

function rand(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randFloat(min, max, decimals = 2) {
  return parseFloat((Math.random() * (max - min) + min).toFixed(decimals));
}

function randDealId() {
  const prefix = DEAL_PREFIXES[rand(0, DEAL_PREFIXES.length - 1)];
  const num = rand(1000000, 9999999);
  return `#${prefix}-${num}`;
}

function randAmount(rates) {
  const USD_MIN = 10;
  const USD_MAX = 1000;
  const usdValue = randFloat(USD_MIN, USD_MAX, 2);

  const currency = CURRENCIES[rand(0, CURRENCIES.length - 1)];

  const tonUsd  = parseFloat(rates?.ton_usd)  || 0;
  const btcUsd  = parseFloat(rates?.btc_usd)  || 0;
  const ethUsd  = parseFloat(rates?.eth_usd)  || 0;

  if (currency === 'BTC' && btcUsd > 0) {
    const amount = parseFloat((usdValue / btcUsd).toFixed(6));
    return `${amount} BTC`;
  }
  if (currency === 'TON' && tonUsd > 0) {
    const amount = parseFloat((usdValue / tonUsd).toFixed(2));
    return `${amount} TON`;
  }
  if (currency === 'ETH' && ethUsd > 0) {
    const amount = parseFloat((usdValue / ethUsd).toFixed(4));
    return `${amount} ETH`;
  }
  // USDT or fallback (курс недоступен)
  const formatted = usdValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${formatted} USDT`;
}

function randItem() {
  const count = rand(1, 15);
  const base = ITEM_BASES[rand(0, ITEM_BASES.length - 1)];
  const label = count >= 2 ? `${base}s` : base;
  return `${count} ${label}`;
}

// Build entities array for the review message
function buildEntities(text) {
  const entities = [];
  let offset = 0;

  // Helper: find byte offset of a substring (Telegram uses UTF-16 code units)
  function utf16len(str) {
    let len = 0;
    for (const ch of str) {
      const cp = ch.codePointAt(0);
      len += cp > 0xffff ? 2 : 1;
    }
    return len;
  }

  function addCustomEmoji(emojiObj) {
    const emojiLen = utf16len(emojiObj.fallback);
    entities.push({ offset, length: emojiLen, type: 'bold' });
    entities.push({ offset, length: emojiLen, type: 'custom_emoji', custom_emoji_id: emojiObj.id });
    offset += emojiLen;
  }

  function addBold(str) {
    const len = utf16len(str);
    entities.push({ offset, length: len, type: 'bold' });
    offset += len;
  }

  function addCode(str) {
    const len = utf16len(str);
    entities.push({ offset, length: len, type: 'code' });
    offset += len;
  }

  function skip(str) {
    offset += utf16len(str);
  }

  // Line 1: "🪙 Deal successfully completed\n"
  addCustomEmoji(EMOJI_COIN);
  addBold(' Deal successfully completed');
  skip('\n\n');

  // Line 2: "📆 Deal ID: #XXX-XXXXXXX\n"
  addCustomEmoji(EMOJI_CAL);
  skip(' ');
  addBold('Deal ID:');
  skip(' ');

  const dealId = text.match(/#[\w-]+/)?.[0] || '';
  addCode(dealId);
  skip('\n');

  // Line 3: "💰 Amount: XXX\n"
  addCustomEmoji(EMOJI_MONEY);
  skip(' ');
  addBold('Amount:');
  skip(' ');

  const amountMatch = text.match(/Amount: (.+)\n/)?.[1] || '';
  skip(amountMatch);
  skip('\n\n');

  // Line 4: "🎰 X items\n"
  addCustomEmoji(EMOJI_SLOT);
  skip(' ');

  const itemMatch = text.match(/🎰 (.+)\n/)?.[1] || '';
  addBold(itemMatch);
  skip('\n\n');

  // Last line: "❤️‍🔥 Thanks for using FunPay"
  addCustomEmoji(EMOJI_HEART);
  skip(' ');
  const footer = text.match(/Thanks for using .+!$/)?.[0] || `Thanks for using ${platformName()}!`;
  addBold(footer);

  return entities;
}

function buildReviewMessage(rates) {
  const dealId = randDealId();
  const amount = randAmount(rates);
  const item = randItem();
  const footer = `Thanks for using ${platformName()}!`;

  const text =
    `${EMOJI_COIN.fallback} Deal successfully completed\n\n` +
    `${EMOJI_CAL.fallback} Deal ID: ${dealId}\n` +
    `${EMOJI_MONEY.fallback} Amount: ${amount}\n\n` +
    `${EMOJI_SLOT.fallback} ${item}\n\n` +
    `${EMOJI_HEART.fallback} ${footer}`;

  const entities = buildEntities(text);
  return { text, entities };
}

// Active review jobs: channelId -> { intervalMs, timer, bot }
const activeJobs = new Map();

function startReviewJob(bot, channelId, intervalMs, getRates) {
  if (!intervalMs || intervalMs < MIN_INTERVAL_MS) {
    throw new Error(`Interval must be at least ${MIN_INTERVAL_MS / 1000}s`);
  }
  stopReviewJob(channelId);

  async function sendOne() {
    try {
      const { text, entities } = buildReviewMessage(getRates?.());
      await bot.telegram.sendMessage(channelId, text, {
        entities,
        parse_mode: undefined,
      });
    } catch (err) {
      console.error(`[reviews-channel] Failed to send to ${channelId}:`, err.message);
    }
  }

  // Send first message immediately
  sendOne();

  const timer = setInterval(sendOne, intervalMs);
  activeJobs.set(String(channelId), { intervalMs, timer, getRates });
}

function stopReviewJob(channelId) {
  const key = String(channelId);
  const job = activeJobs.get(key);
  if (job) {
    clearInterval(job.timer);
    activeJobs.delete(key);
    return true;
  }
  return false;
}

function listReviewJobs() {
  const result = [];
  for (const [channelId, job] of activeJobs) {
    result.push({ channelId, intervalMs: job.intervalMs });
  }
  return result;
}

// Parse timing string like "30s", "5m", "2h" → milliseconds
function parseTiming(str) {
  const m = String(str || '').trim().match(/^(\d+(?:\.\d+)?)\s*([smh]?)$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unit = (m[2] || 's').toLowerCase();
  let ms;
  if (unit === 'h') ms = Math.round(n * 3600 * 1000);
  else if (unit === 'm') ms = Math.round(n * 60 * 1000);
  else ms = Math.round(n * 1000);
  if (ms < MIN_INTERVAL_MS) return null;
  return ms;
}

module.exports = {
  startReviewJob,
  stopReviewJob,
  listReviewJobs,
  parseTiming,
  buildReviewMessage,
  platformName,
  MIN_INTERVAL_MS,
};
