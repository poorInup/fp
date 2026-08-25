const fs = require('fs');
const path = require('path');
const { Markup } = require('telegraf');

const WELCOME_VIDEO_PATH = path.join(__dirname, '..', 'welcome_vid1eo.mp4');
const WELCOME_MEDIA_CACHE_PATH = path.join(__dirname, '..', '.welcome-media-cache.json');

/** Optional manual override. Prefer local welcome_vid1eo.mp4 + auto cache. */
function welcomeVideoFileIdOverride() {
  return String(process.env.WELCOME_VIDEO_FILE_ID || '').trim();
}

function welcomeVideoKind() {
  return String(process.env.WELCOME_VIDEO_KIND || 'auto').trim().toLowerCase();
}

function welcomeSendTimeoutMs() {
  const n = Number(process.env.WELCOME_SEND_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 20000;
}

/** In-flight upload so parallel /start don't re-upload the same file. */
let welcomeMediaEnsurePromise = null;
const WEBAPP_BUTTON_STYLE = 'primary';

const OPEN_APP_LABELS = {
  ru: 'Открыть Funpay',
  en: 'Open Funpay',
  uk: 'Відкрити Funpay',
  ar: 'فتح Funpay',
  zh: '打开 Funpay',
};

/** Premium custom emoji IDs (как в эталонном сообщении Telegram). */
const WELCOME_EMOJI = {
  globe: { id: '5776233299424843260', fallback: '🌐' },
  wave: { id: '5985478698722136468', fallback: '👋' },
  briefcase: { id: '5258260149037965799', fallback: '💼' },
  sparkles: { id: '5890925363067886150', fallback: '✨' },
  book: { id: '5212947939122516862', fallback: '❓' },
  soon: { id: '5775896410780079073', fallback: '🕓' },
  heart: { id: '5305794742536124719', fallback: '💌' },
  shield: { id: '6030445631921721471', fallback: '🛡' },
  handshake: { id: '5357080225463149588', fallback: '🤝' },
};

function premiumEmoji(key) {
  const e = WELCOME_EMOJI[key];
  return `<tg-emoji emoji-id="${e.id}">${e.fallback}</tg-emoji>`;
}

const APP_LANGS = [
  { code: 'ru', label: '🇷🇺 Русский' },
  { code: 'en', label: '🇬🇧 English' },
  { code: 'uk', label: '🇺🇦 Українська' },
  { code: 'ar', label: '🇸🇦 العربية' },
  { code: 'zh', label: '🇨🇳 中文' },
];

const SETLANG_PREFIX = 'setlang:';

const COPY = {
  ru: {
    welcomeBlocks: ({ support }) => [
      `${premiumEmoji('wave')} Добро пожаловать!`,
      `${premiumEmoji('briefcase')} Funpay - надёжный сервис для безопасных сделок!`,
      `${premiumEmoji('sparkles')} Автоматизировано, быстро и без лишних хлопот!`,
      `${premiumEmoji('book')} Комиссия за услугу: всего 1%`,
      `${premiumEmoji('soon')} Поддержка 24/7: ${support}`,
      `${premiumEmoji('heart')} Теперь ваши сделки под защитой! ${premiumEmoji('shield')}`,
    ],
    openApp: OPEN_APP_LABELS.ru,
    languageChanged: 'Язык изменён',
    dealWelcomeTitle: 'Ссылка на сделку',
    dealWelcomeBody: 'Откройте мини-приложение, чтобы присоединиться к сделке или посмотреть детали.',
    openDeal: 'Открыть сделку',
    buyerJoinedTitle: 'Покупатель присоединился',
    buyerJoinedHint: 'Ожидается оплата от покупателя.',
    sellerJoinedTitle: 'Продавец присоединился',
    sellerJoinedHint: 'Можно переходить к оплате сделки.',
    paidTitle: 'Сделка оплачена',
    paidHint: 'Средства в эскроу. Передайте товар и отметьте передачу в приложении.',
    sentTitle: 'Товар передан',
    sentHint: 'Продавец отметил передачу. Подтвердите получение в приложении.',
    completedTitle: 'Сделка завершена',
    completedHint: 'Средства зачислены продавцу. Спасибо за использование сервиса!',
    cancelledTitle: 'Сделка отменена',
    cancelledHint: 'Сделка была отменена одной из сторон.',
    amount: 'Сумма',
    type: 'Тип',
    typeBuy: 'Покупка',
    typeSell: 'Продажа',
    party: 'Участник',
    status: 'Статус',
  },
  en: {
    welcomeBlocks: ({ support }) => [
      `${premiumEmoji('wave')} Welcome!`,
      `${premiumEmoji('briefcase')} Funpay - a reliable service for secure deals!`,
      `${premiumEmoji('sparkles')} Automated, fast, and hassle-free!`,
      `${premiumEmoji('book')} Service fee: only 1%`,
      `${premiumEmoji('soon')} Support 24/7: ${support}`,
      `${premiumEmoji('heart')} Your deals are now protected! ${premiumEmoji('shield')}`,
    ],
    openApp: OPEN_APP_LABELS.en,
    languageChanged: 'Language changed',
    dealWelcomeTitle: 'Deal link',
    dealWelcomeBody: 'Open the mini app to join this deal or view details.',
    openDeal: 'Open deal',
    buyerJoinedTitle: 'Buyer joined',
    buyerJoinedHint: 'Waiting for the buyer to pay.',
    sellerJoinedTitle: 'Seller joined',
    sellerJoinedHint: 'You can proceed to payment.',
    paidTitle: 'Deal paid',
    paidHint: 'Funds are in escrow. Deliver the item and mark as sent in the app.',
    sentTitle: 'Item delivered',
    sentHint: 'The seller marked delivery. Confirm receipt in the app.',
    completedTitle: 'Deal completed',
    completedHint: 'Funds released to the seller. Thank you!',
    cancelledTitle: 'Deal cancelled',
    cancelledHint: 'The deal was cancelled.',
    amount: 'Amount',
    type: 'Type',
    typeBuy: 'Buy',
    typeSell: 'Sell',
    party: 'Participant',
    status: 'Status',
  },
  uk: {
    welcomeBlocks: ({ support }) => [
      `${premiumEmoji('wave')} Вітаємо!`,
      `${premiumEmoji('briefcase')} Funpay - надійний сервіс для безпечних угод!`,
      `${premiumEmoji('sparkles')} Автоматизовано, швидко і без зайвих клопотів!`,
      `${premiumEmoji('book')} Комісія за послугу: лише 1%`,
      `${premiumEmoji('soon')} Підтримка 24/7: ${support}`,
      `${premiumEmoji('heart')} Тепер ваші угоди під захистом! ${premiumEmoji('shield')}`,
    ],
    openApp: OPEN_APP_LABELS.uk,
    languageChanged: 'Мову змінено',
    dealWelcomeTitle: 'Посилання на угоду',
    dealWelcomeBody: 'Відкрийте міні-додаток, щоб приєднатися до угоди або переглянути деталі.',
    openDeal: 'Відкрити угоду',
    buyerJoinedTitle: 'Покупець приєднався',
    buyerJoinedHint: 'Очікується оплата від покупця.',
    sellerJoinedTitle: 'Продавець приєднався',
    sellerJoinedHint: 'Можна переходити до оплати угоди.',
    paidTitle: 'Угоду оплачено',
    paidHint: 'Кошти в ескроу. Передайте товар і відмітьте передачу в додатку.',
    sentTitle: 'Товар передано',
    sentHint: 'Продавець відмітив передачу. Підтвердіть отримання в додатку.',
    completedTitle: 'Угоду завершено',
    completedHint: 'Кошти зараховано продавцю. Дякуємо за використання сервісу!',
    cancelledTitle: 'Угоду скасовано',
    cancelledHint: 'Угоду було скасовано однією зі сторін.',
    amount: 'Сума',
    type: 'Тип',
    typeBuy: 'Купівля',
    typeSell: 'Продаж',
    party: 'Учасник',
    status: 'Статус',
  },
  ar: {
    welcomeBlocks: ({ support }) => [
      `${premiumEmoji('wave')} مرحبًا!`,
      `${premiumEmoji('briefcase')} Funpay - خدمة موثوقة للصفقات الآمنة!`,
      `${premiumEmoji('sparkles')} آلي وسريع وخالٍ من المتاعب!`,
      `${premiumEmoji('book')} رسوم الخدمة: 1% فقط`,
      `${premiumEmoji('soon')} الدعم على مدار الساعة: ${support}`,
      `${premiumEmoji('heart')} صفقاتك الآن محمية! ${premiumEmoji('shield')}`,
    ],
    openApp: OPEN_APP_LABELS.ar,
    languageChanged: 'تم تغيير اللغة',
    dealWelcomeTitle: 'رابط الصفقة',
    dealWelcomeBody: 'افتح التطبيق المصغر للانضمام إلى الصفقة أو عرض التفاصيل.',
    openDeal: 'فتح الصفقة',
    buyerJoinedTitle: 'انضم المشتري',
    buyerJoinedHint: 'في انتظار دفع المشتري.',
    sellerJoinedTitle: 'انضم البائع',
    sellerJoinedHint: 'يمكنك المتابعة إلى الدفع.',
    paidTitle: 'تم دفع الصفقة',
    paidHint: 'الأموال في الضمان. سلّم السلعة وعلّم على التسليم في التطبيق.',
    sentTitle: 'تم تسليم السلعة',
    sentHint: 'البائع علّم على التسليم. أكد الاستلام في التطبيق.',
    completedTitle: 'اكتملت الصفقة',
    completedHint: 'تم تحويل الأموال إلى البائع. شكرًا لك!',
    cancelledTitle: 'تم إلغاء الصفقة',
    cancelledHint: 'تم إلغاء الصفقة من إحدى الأطراف.',
    amount: 'المبلغ',
    type: 'النوع',
    typeBuy: 'شراء',
    typeSell: 'بيع',
    party: 'المشارك',
    status: 'الحالة',
  },
  zh: {
    welcomeBlocks: ({ support }) => [
      `${premiumEmoji('wave')} 欢迎！`,
      `${premiumEmoji('briefcase')} Funpay - 安全可靠的交易服务！`,
      `${premiumEmoji('sparkles')} 自动化、快速、省心！`,
      `${premiumEmoji('book')} 服务费：仅 1%`,
      `${premiumEmoji('soon')} 全天候支持：${support}`,
      `${premiumEmoji('heart')} 您的交易现已受到保护！${premiumEmoji('shield')}`,
    ],
    openApp: OPEN_APP_LABELS.zh,
    languageChanged: '语言已更改',
    dealWelcomeTitle: '交易链接',
    dealWelcomeBody: '打开小程序加入此交易或查看详情。',
    openDeal: '打开交易',
    buyerJoinedTitle: '买家已加入',
    buyerJoinedHint: '等待买家付款。',
    sellerJoinedTitle: '卖家已加入',
    sellerJoinedHint: '可以进行付款。',
    paidTitle: '交易已付款',
    paidHint: '资金在托管中。请交付商品并在应用中标记已发送。',
    sentTitle: '商品已交付',
    sentHint: '卖家已标记交付。请在应用中确认收货。',
    completedTitle: '交易已完成',
    completedHint: '资金已转给卖家。感谢使用！',
    cancelledTitle: '交易已取消',
    cancelledHint: '交易已被一方取消。',
    amount: '金额',
    type: '类型',
    typeBuy: '买入',
    typeSell: '卖出',
    party: '参与方',
    status: '状态',
  },
};

function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function pickLang(lang) {
  const code = normalizeAppLang(lang);
  return COPY[code] || COPY.ru;
}

function languageLabel(code) {
  return APP_LANGS.find((l) => l.code === code)?.label || code;
}

function formatSupportMention(username) {
  const raw = String(username || '').trim().replace(/^@/, '');
  if (!raw) return '-';
  return `<a href="https://t.me/${esc(raw)}">@${esc(raw)}</a>`;
}

function formatSupportAt(username) {
  const raw = String(username || 'FunPay_Relayer').trim().replace(/^@/, '');
  return `@${raw}`;
}

function buildWelcomeText(t, { support }) {
  const blocks =
    typeof t.welcomeBlocks === 'function'
      ? t.welcomeBlocks({ support })
      : t.welcomeBlocks;
  if (!blocks.length) return '';
  if (blocks.length < 6) {
    return blocks.map((block) => `<blockquote>${block}</blockquote>`).join('\n');
  }
  return [
    `<blockquote>${blocks[0]}</blockquote>`,
    `<blockquote>${blocks[1]}\n${blocks[2]}</blockquote>`,
    `<blockquote>${blocks[3]}\n${blocks[4]}</blockquote>`,
    `<blockquote>${blocks[5]}</blockquote>`,
  ].join('\n');
}

function formatParty(user) {
  if (!user) return '-';
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  const uname = user.username ? `@${user.username}` : '';
  if (name && uname) return `${esc(name)} (${esc(uname)})`;
  if (uname) return esc(uname);
  if (name) return esc(name);
  return '-';
}

function formatPartyFromDeal(deal, role) {
  if (role === 'seller') {
    return formatParty({
      first_name: deal.seller_first_name,
      username: deal.seller_username,
    });
  }
  return formatParty({
    first_name: deal.buyer_first_name,
    username: deal.buyer_username,
  });
}

function dealTypeLabel(deal, t) {
  return (deal.deal_type || 'sell').toLowerCase() === 'buy' ? t.typeBuy : t.typeSell;
}

function dealCardLines(deal, tag, t) {
  const amount = `${deal.amount} ${deal.currency || 'TON'}`;
  return [
    `<b>${esc(tag)}</b>`,
    `💰 ${t.amount}: <b>${esc(amount)}</b>`,
    `📋 ${t.type}: ${esc(dealTypeLabel(deal, t))}`,
  ];
}

function wrapCard(titleEmoji, title, hint, deal, tag, t, extraLines = []) {
  const lines = [
    `${titleEmoji} <b>${esc(title)}</b>`,
    '',
    ...dealCardLines(deal, tag, t),
    ...extraLines,
    '',
    `<i>${esc(hint)}</i>`,
  ];
  return lines.join('\n');
}

function normalizeAppLang(lang) {
  const code = String(lang || 'ru').slice(0, 2).toLowerCase();
  return APP_LANGS.some((l) => l.code === code) ? code : 'ru';
}

function buildSetLangCallback(lang, startPayload) {
  const code = normalizeAppLang(lang);
  const payload = String(startPayload || '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 40);
  const base = `${SETLANG_PREFIX}${code}`;
  const data = payload ? `${base}:${payload}` : base;
  return data.slice(0, 64);
}

function parseSetLangCallback(data) {
  if (!data || !data.startsWith(SETLANG_PREFIX)) return null;
  const rest = data.slice(SETLANG_PREFIX.length);
  const sep = rest.indexOf(':');
  const lang = sep === -1 ? rest : rest.slice(0, sep);
  const startPayload = sep === -1 ? '' : rest.slice(sep + 1);
  if (!APP_LANGS.some((l) => l.code === lang)) return null;
  return { lang, startPayload };
}

function languagePickerKeyboard(startPayload = '') {
  const rows = [];
  for (let i = 0; i < APP_LANGS.length; i += 2) {
    rows.push(
      APP_LANGS.slice(i, i + 2).map((l) => ({
        text: l.label,
        callback_data: buildSetLangCallback(l.code, startPayload),
        style: WEBAPP_BUTTON_STYLE,
      })),
    );
  }
  return Markup.inlineKeyboard(rows);
}

async function sendLanguagePicker(bot, chatId, { startPayload } = {}) {
  const safePayload = String(startPayload || '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 40);
  const text = `${premiumEmoji('globe')} <b>Choose language / Выберите язык</b>`;
  await sendHtml(bot, chatId, text, languagePickerKeyboard(safePayload));
}

function webAppButton(url, label = OPEN_APP_LABELS.en) {
  const btn = { text: label, web_app: { url } };
  if (Object.values(OPEN_APP_LABELS).includes(label)) btn.style = WEBAPP_BUTTON_STYLE;
  return btn;
}

function webAppOpenKeyboard(url, label) {
  if (!url) return undefined;
  return Markup.inlineKeyboard([[webAppButton(url, label || OPEN_APP_LABELS.en)]]);
}

function appKeyboard(label, url) {
  if (!url) return undefined;
  const text = label || OPEN_APP_LABELS.en;
  return Markup.inlineKeyboard([[webAppButton(url, text)]]);
}

async function sendHtml(bot, chatId, text, keyboard) {
  if (!bot?.telegram || !chatId) return;
  try {
    await bot.telegram.sendMessage(chatId, text, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(keyboard || {}),
    });
  } catch (err) {
    console.error(`Bot notify → ${chatId}:`, err.message);
  }
}

function withSendTimeout(promise, label) {
  const timeoutMs = welcomeSendTimeoutMs();
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`${label} timeout`)), timeoutMs);
    }),
  ]);
}

function welcomeMediaMethods(kind = welcomeVideoKind()) {
  const k = String(kind || 'auto').trim().toLowerCase();
  if (k === 'video') return ['sendVideo'];
  if (k === 'animation') return ['sendAnimation'];
  if (k === 'document') return ['sendDocument'];
  // animation first: mp4 loops like a sticker/gif (previous production setup)
  return ['sendAnimation', 'sendVideo', 'sendDocument'];
}

function kindFromMethod(method) {
  if (method === 'sendAnimation') return 'animation';
  if (method === 'sendDocument') return 'document';
  return 'video';
}

function fileIdFromMessage(msg) {
  if (!msg || typeof msg !== 'object') return null;
  return (
    msg.animation?.file_id ||
    msg.video?.file_id ||
    msg.document?.file_id ||
    null
  );
}

function readWelcomeMediaCache() {
  try {
    if (!fs.existsSync(WELCOME_MEDIA_CACHE_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(WELCOME_MEDIA_CACHE_PATH, 'utf8'));
    if (!raw || !raw.fileId || !raw.botId) return null;
    return raw;
  } catch {
    return null;
  }
}

function writeWelcomeMediaCache(data) {
  fs.writeFileSync(WELCOME_MEDIA_CACHE_PATH, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function localWelcomeSourceMeta() {
  if (!fs.existsSync(WELCOME_VIDEO_PATH)) return null;
  const st = fs.statSync(WELCOME_VIDEO_PATH);
  return { mtimeMs: st.mtimeMs, size: st.size };
}

function cacheMatchesBotAndFile(cache, botId, meta) {
  return (
    cache &&
    Number(cache.botId) === Number(botId) &&
    meta &&
    Number(cache.sourceMtimeMs) === Number(meta.mtimeMs) &&
    Number(cache.sourceSize) === Number(meta.size) &&
    cache.fileId
  );
}

async function uploadWelcomeMedia(bot, chatId, opts = {}) {
  const methods = welcomeMediaMethods();
  let lastErr = null;
  for (const method of methods) {
    try {
      const msg = await withSendTimeout(
        bot.telegram[method](
          chatId,
          { source: fs.createReadStream(WELCOME_VIDEO_PATH) },
          opts,
        ),
        `${method}(upload)`,
      );
      const fileId = fileIdFromMessage(msg);
      if (!fileId) {
        lastErr = new Error(`${method} returned no file_id`);
        continue;
      }
      return { fileId, kind: kindFromMethod(method), message: msg };
    } catch (err) {
      lastErr = err;
      console.error(`Welcome ${method} upload → ${chatId}:`, err.message);
    }
  }
  throw lastErr || new Error('Welcome media upload failed');
}

/**
 * Resolve welcome media for the current bot.
 * Source of truth: local welcome_vid1eo.mp4.
 * file_id is cached per bot; on BOT_TOKEN / file change it re-uploads automatically.
 */
async function getCachedWelcomeMedia(bot) {
  const override = welcomeVideoFileIdOverride();
  if (override) {
    return { fileId: override, kind: welcomeVideoKind(), source: 'env' };
  }
  const meta = localWelcomeSourceMeta();
  if (!meta) return null;
  const me = await bot.telegram.getMe();
  const cached = readWelcomeMediaCache();
  if (!cacheMatchesBotAndFile(cached, me.id, meta)) return null;
  return { fileId: cached.fileId, kind: cached.kind || 'auto', source: 'cache', botId: me.id };
}

function invalidateWelcomeMediaCache() {
  try {
    if (fs.existsSync(WELCOME_MEDIA_CACHE_PATH)) fs.unlinkSync(WELCOME_MEDIA_CACHE_PATH);
  } catch {
    /* ignore */
  }
}

async function cacheUploadedWelcome(bot, uploaded) {
  const me = await bot.telegram.getMe();
  const meta = localWelcomeSourceMeta();
  if (!meta) return;
  writeWelcomeMediaCache({
    botId: me.id,
    botUsername: me.username || '',
    fileId: uploaded.fileId,
    kind: uploaded.kind,
    sourceMtimeMs: meta.mtimeMs,
    sourceSize: meta.size,
    updatedAt: new Date().toISOString(),
  });
  console.log(`Welcome media cached for @${me.username || me.id} (${uploaded.kind})`);
}

async function uploadAndCacheWelcomeMedia(bot, chatId, opts = {}, { deleteAfter = false } = {}) {
  if (!localWelcomeSourceMeta()) {
    console.warn('Welcome video not found:', WELCOME_VIDEO_PATH);
    return null;
  }

  if (!welcomeMediaEnsurePromise) {
    welcomeMediaEnsurePromise = (async () => {
      const uploaded = await uploadWelcomeMedia(bot, chatId, opts);
      await cacheUploadedWelcome(bot, uploaded);
      if (deleteAfter && uploaded.message?.message_id) {
        await bot.telegram.deleteMessage(chatId, uploaded.message.message_id).catch(() => {});
      }
      return {
        fileId: uploaded.fileId,
        kind: uploaded.kind,
        justUploaded: true,
        uploadChatId: chatId,
        message: uploaded.message,
        deleteAfter,
      };
    })().finally(() => {
      welcomeMediaEnsurePromise = null;
    });
  }

  return welcomeMediaEnsurePromise;
}

async function sendWelcomeMediaByFileId(bot, chatId, fileId, kind, opts) {
  for (const method of welcomeMediaMethods(kind)) {
    try {
      await withSendTimeout(bot.telegram[method](chatId, fileId, opts), method);
      return true;
    } catch (err) {
      console.error(`Welcome ${method} file_id → ${chatId}:`, err.message);
    }
  }
  return false;
}

/**
 * Warm cache on startup (send+delete to owner). Safe no-op if no seed chat / no file / env override.
 */
async function warmWelcomeMediaCache(bot, seedChatId) {
  if (!bot || !seedChatId) return null;
  if (welcomeVideoFileIdOverride()) {
    return { fileId: welcomeVideoFileIdOverride(), kind: welcomeVideoKind(), source: 'env' };
  }
  try {
    const cached = await getCachedWelcomeMedia(bot);
    if (cached) return cached;
    return await uploadAndCacheWelcomeMedia(bot, seedChatId, {}, { deleteAfter: true });
  } catch (err) {
    console.error('Welcome media warm-up failed:', err.message);
    return null;
  }
}

function describeWelcomeMediaSource() {
  if (welcomeVideoFileIdOverride()) {
    return `file_id override (${welcomeVideoKind() || 'auto'})`;
  }
  if (!localWelcomeSourceMeta()) {
    return 'text only (missing welcome_vid1eo.mp4)';
  }
  const cache = readWelcomeMediaCache();
  if (cache?.fileId) {
    return `auto cache (${cache.kind || 'auto'}, bot ${cache.botId})`;
  }
  return 'local welcome_vid1eo.mp4 (will cache on first send / warm-up)';
}

async function sendLanguageChanged(bot, chatId, { lang, webAppUrl }) {
  const code = normalizeAppLang(lang);
  const t = pickLang(code);
  const text = `✅ <b>${esc(t.languageChanged)}</b>\n${languageLabel(code)}`;
  await sendHtml(bot, chatId, text, webAppOpenKeyboard(webAppUrl, t.openApp));
}

async function sendWelcome(bot, chatId, { lang, webAppUrl, supportUsername }) {
  const t = pickLang(lang);
  const text = buildWelcomeText(t, {
    support: formatSupportAt(supportUsername),
  });
  const keyboard = webAppOpenKeyboard(webAppUrl, t.openApp);
  const opts = {
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(keyboard || {}),
  };
  const mediaOpts = { caption: text, ...opts };

  try {
    const cached = await getCachedWelcomeMedia(bot);
    if (cached) {
      const sent = await sendWelcomeMediaByFileId(bot, chatId, cached.fileId, cached.kind, mediaOpts);
      if (sent) return;
      if (cached.source !== 'env') {
        console.warn('Welcome cached file_id failed — re-uploading local file');
        invalidateWelcomeMediaCache();
      }
    }

    if (localWelcomeSourceMeta() && !welcomeVideoFileIdOverride()) {
      const uploaded = await uploadAndCacheWelcomeMedia(bot, chatId, mediaOpts);
      if (uploaded) {
        if (
          uploaded.justUploaded &&
          Number(uploaded.uploadChatId) === Number(chatId) &&
          !uploaded.deleteAfter
        ) {
          return;
        }
        if (await sendWelcomeMediaByFileId(bot, chatId, uploaded.fileId, uploaded.kind, mediaOpts)) {
          return;
        }
      }
    }
  } catch (err) {
    console.error(`Welcome media → ${chatId}:`, err.message);
  }

  await sendHtml(bot, chatId, text, keyboard);
}

async function sendDealWelcome(bot, chatId, { lang, tag, deal, webAppUrl }) {
  const t = pickLang(lang);
  const lines = [
    `🔗 <b>${esc(t.dealWelcomeTitle)}</b>`,
    '',
    ...dealCardLines(deal, tag, t),
    '',
    `<i>${esc(t.dealWelcomeBody)}</i>`,
  ];
  await sendHtml(bot, chatId, lines.join('\n'), appKeyboard(t.openDeal, webAppUrl));
}

async function sendDealWelcomePlaceholder(bot, chatId, { lang, tag, webAppUrl }) {
  const t = pickLang(lang);
  const text = [
    `🔗 <b>${esc(t.dealWelcomeTitle)}</b>`,
    '',
    `<b>${esc(tag)}</b>`,
    '',
    `<i>${esc(t.dealWelcomeBody)}</i>`,
  ].join('\n');
  await sendHtml(bot, chatId, text, appKeyboard(t.openDeal, webAppUrl));
}

function recipientIds(deal, excludeUserId) {
  const ids = [];
  if (deal.seller_id != null) ids.push(Number(deal.seller_id));
  if (deal.buyer_id != null) ids.push(Number(deal.buyer_id));
  const ex = Number(excludeUserId);
  return [...new Set(ids.filter((id) => id && id !== ex))];
}

function buildEventText(event, deal, tag, t) {
  let text;
  switch (event) {
    case 'buyer_joined':
      text = wrapCard(
        '🤝',
        t.buyerJoinedTitle,
        t.buyerJoinedHint,
        deal,
        tag,
        t,
        [`👤 ${t.party}: ${formatPartyFromDeal(deal, 'buyer')}`],
      );
      break;
    case 'seller_joined':
      text = wrapCard(
        '🤝',
        t.sellerJoinedTitle,
        t.sellerJoinedHint,
        deal,
        tag,
        t,
        [`👤 ${t.party}: ${formatPartyFromDeal(deal, 'seller')}`],
      );
      break;
    case 'paid':
      text = wrapCard('💳', t.paidTitle, t.paidHint, deal, tag, t, [
        `👤 ${t.party}: ${formatPartyFromDeal(deal, 'buyer')}`,
      ]);
      break;
    case 'sent':
      text = wrapCard('📦', t.sentTitle, t.sentHint, deal, tag, t);
      break;
    case 'completed':
      text = wrapCard('✅', t.completedTitle, t.completedHint, deal, tag, t);
      break;
    case 'cancelled':
      text = wrapCard('❌', t.cancelledTitle, t.cancelledHint, deal, tag, t);
      break;
    default:
      return null;
  }
  return text;
}

async function notifyDealEvent(bot, event, { deal, tag, actorUserId, db, webAppUrl }) {
  if (!bot) return;
  const recipients = recipientIds(deal, actorUserId);
  await Promise.all(
    recipients.map(async (id) => {
      const lang = db?.users?.[String(id)]?.language;
      const t = pickLang(lang);
      const text = buildEventText(event, deal, tag, t);
      if (!text) return;
      await sendHtml(bot, id, text, appKeyboard(t.openDeal, webAppUrl));
    }),
  );
}

async function sendAdminAccessRequestPending(bot, chatId) {
  const text = [
    `<blockquote>${premiumEmoji('handshake')} <b>Request sent to the owner</b></blockquote>`,
    '',
    '<i>Wait for a decision. You will be notified</i>',
  ].join('\n');
  await sendHtml(bot, chatId, text);
}

function buildAdminReqCallback(action, userId) {
  return `adminreq:${action}:${userId}`.slice(0, 64);
}

async function sendAdminAccessRequestToOwners(bot, ownerIds, request) {
  const uname = request.username ? `@${esc(request.username)}` : '-';
  const text = [
    '<b>Запрос на доступ к панели воркера</b>',
    '',
    `👤 ${esc(request.first_name || 'User')} (${uname})`,
    `ID: <code>${request.user_id}</code>`,
  ].join('\n');
  const keyboard = Markup.inlineKeyboard([[
    {
      text: '✅ Одобрить',
      callback_data: buildAdminReqCallback('approve', request.user_id),
      style: 'success',
    },
    {
      text: '❌ Отклонить',
      callback_data: buildAdminReqCallback('deny', request.user_id),
      style: 'danger',
    },
  ]]);
  await Promise.all(
    [...ownerIds].map((ownerId) => sendHtml(bot, ownerId, text, keyboard)),
  );
}

async function sendAdminAccessApproved(bot, chatId, { webAppUrl, lang } = {}) {
  const code = normalizeAppLang(lang);
  const text = '✅ <b>Access granted</b>\n\nOpen the mini app → <b>Profile</b> tab.';
  const label = OPEN_APP_LABELS[code] || OPEN_APP_LABELS.en;
  await sendHtml(bot, chatId, text, webAppOpenKeyboard(webAppUrl, label));
}

async function sendAdminAccessDenied(bot, chatId) {
  const text = '❌ <b>Access denied</b>\n\n<i>The owner declined your request.</i>';
  await sendHtml(bot, chatId, text);
}

/** Notify all parties (e.g. deal completed). */
async function notifyDealBroadcast(bot, event, { deal, tag, db, webAppUrl }) {
  if (!bot) return;
  const ids = recipientIds(deal, null);
  await Promise.all(
    ids.map(async (id) => {
      const lang = db?.users?.[String(id)]?.language;
      const t = pickLang(lang);
      let text;
      if (event === 'completed') {
        text = wrapCard('✅', t.completedTitle, t.completedHint, deal, tag, t);
      } else {
        return;
      }
      await sendHtml(bot, id, text, appKeyboard(t.openDeal, webAppUrl));
    }),
  );
}

module.exports = {
  sendWelcome,
  sendDealWelcome,
  sendDealWelcomePlaceholder,
  sendLanguageChanged,
  sendLanguagePicker,
  parseSetLangCallback,
  normalizeAppLang,
  notifyDealEvent,
  notifyDealBroadcast,
  webAppOpenKeyboard,
  sendAdminAccessRequestPending,
  sendAdminAccessRequestToOwners,
  sendAdminAccessApproved,
  sendAdminAccessDenied,
  warmWelcomeMediaCache,
  describeWelcomeMediaSource,
};
