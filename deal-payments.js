const { usdPerUnit, crossRate } = require('./deal-stats');
const { notifyDealEvent, notifyDealBroadcast } = require('./bot-notify');
const { notifyOwnersDealEvent } = require('./owner-deal-notify');

const PAY_CURRENCIES = [
  'TON', 'USDT', 'STARS', 'RUB', 'USD', 'EUR', 'GBP', 'CNY', 'JPY', 'TRY', 'UAH', 'KZT',
  'BTC', 'ETH',
];

function round8(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Number(x.toFixed(8));
}

function dealTotals(deal) {
  const amount = Number(deal.amount) || 0;
  const fee = round8(amount * 0.01);
  const total = round8(amount + fee);
  return { amount, fee, total };
}

function getBalance(user, currency) {
  const c = String(currency || '').toUpperCase();
  if (!user.balance[c] && user.balance[c] !== 0) user.balance[c] = 0;
  return Number(user.balance[c]) || 0;
}

function debitBalance(user, currency, amount) {
  const c = String(currency || '').toUpperCase();
  const have = getBalance(user, c);
  if (have + 1e-9 < amount) return false;
  user.balance[c] = round8(have - amount);
  return true;
}

function creditBalance(user, currency, amount) {
  const c = String(currency || '').toUpperCase();
  user.balance[c] = round8(getBalance(user, c) + amount);
}

function addTransaction(user, tx) {
  if (!Array.isArray(user.transactions)) user.transactions = [];
  user.transactions.unshift({
    id: 'tx_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    created_at: new Date().toISOString(),
    ...tx,
  });
}

function buildPayQuote(deal, srcCurrency, rates, user) {
  const dealCurrency = String(deal.currency || 'TON').toUpperCase();
  const src = String(srcCurrency || '').toUpperCase();
  const { amount, fee, total } = dealTotals(deal);
  const have = getBalance(user, src);

  if (src === dealCurrency) {
    return {
      deal_currency: dealCurrency,
      src_currency: src,
      rate: 1,
      amount,
      src_amount: amount,
      src_fee: fee,
      conv_fee: 0,
      src_total: total,
      have,
      sufficient: have + 1e-9 >= total,
    };
  }

  const rate = crossRate(dealCurrency, src, rates);
  if (!rate) return null;

  const src_amount = round8(amount * rate);
  const deal_fee_src = round8(fee * rate);
  const base = round8(total * rate);
  const conv_fee = round8(base * 0.01);
  const src_total = round8(base + conv_fee);
  const src_fee = round8(deal_fee_src + conv_fee);

  return {
    deal_currency: dealCurrency,
    src_currency: src,
    rate,
    amount,
    src_amount,
    src_fee,
    conv_fee,
    src_total,
    have,
    sufficient: have + 1e-9 >= src_total,
  };
}

function isBuyer(deal, uid) {
  return deal.buyer_id != null && Number(deal.buyer_id) === uid;
}

function isSeller(deal, uid) {
  return deal.seller_id != null && Number(deal.seller_id) === uid;
}

function assertCanPay(deal, user) {
  if (!isBuyer(deal, user.id)) return { status: 403, detail: 'Only buyer can pay' };
  if (deal.status !== 'wait_payment') return { status: 400, detail: 'Deal is not awaiting payment' };
  if (deal.buyer_id == null || deal.seller_id == null) {
    return { status: 400, detail: 'Counterparty not joined' };
  }
  return null;
}

function applyEscrowPayment(deal, user, quote, tag) {
  if (!debitBalance(user, quote.src_currency, quote.src_total)) {
    return { status: 402, detail: 'Insufficient funds' };
  }

  const now = new Date().toISOString();
  deal.status = 'paid';
  deal.paid_at = now;
  deal.escrow_amount = quote.amount;
  deal.escrow_currency = quote.deal_currency;
  deal.paid_total = quote.src_total;
  deal.paid_currency = quote.src_currency;
  deal.paid_fee = round8(quote.src_fee - quote.conv_fee);
  deal.paid_conv_fee = quote.conv_fee;
  if (quote.src_currency !== quote.deal_currency) {
    deal.paid_from_currency = quote.src_currency;
  }

  addTransaction(user, {
    type: 'deal_pay',
    amount: -quote.src_total,
    currency: quote.src_currency,
    deal_tag: tag,
    text_plain: `Payment for deal #${tag}`,
  });

  return { status: 200, deal };
}

function registerDealPaymentRoutes(app, ctx) {
  const {
    db,
    saveDB,
    requireUser,
    findDealByTag,
    userInDeal,
    syncDealCopies,
    getMarketRates,
    ZERO_BALANCE,
    getBot,
    buildWebAppOpenUrl,
  } = ctx;

  function pushDealNotify(event, deal, tag, actorUserId, broadcast) {
    const bot = typeof getBot === 'function' ? getBot() : null;
    if (!bot) return;
    const webAppUrl = typeof buildWebAppOpenUrl === 'function' ? buildWebAppOpenUrl(tag) : '';
    const payload = { deal, tag, db, webAppUrl };
    if (broadcast) {
      void notifyDealBroadcast(bot, event, payload);
    } else {
      void notifyDealEvent(bot, event, { ...payload, actorUserId });
    }
    if (event === 'completed') {
      void notifyOwnersDealEvent(bot, 'completed', {
        ...payload,
        actorUserId,
        saveDB,
      });
    }
  }

  function getSeller(tag, deal) {
    const key = String(deal.seller_id);
    if (!db.users[key]) {
      db.users[key] = {
        id: Number(deal.seller_id),
        first_name: deal.seller_first_name || '',
        username: deal.seller_username || '',
        language: 'ru',
        balance: { ...ZERO_BALANCE },
        requisites: { wallet: '', card: '', usdt_trc20: '', usdt_bep20: '', usdt_ton: '' },
        transactions: [],
      };
    }
    return db.users[key];
  }

  app.get('/api/deals/:tag/pay-quotes', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const deal = findDealByTag(req.params.tag);
    if (!deal) return res.status(404).json({ detail: 'Deal not found' });
    if (!userInDeal(deal, user.id)) return res.status(403).json({ detail: 'Forbidden' });

    const blocked = assertCanPay(deal, user);
    if (blocked) return res.status(blocked.status).json({ detail: blocked.detail });

    const rates = getMarketRates();
    const quotes = [];
    for (const cur of PAY_CURRENCIES) {
      const q = buildPayQuote(deal, cur, rates, user);
      if (q) quotes.push(q);
    }
    res.json({ quotes });
  });

  app.post('/api/deals/:tag/pay', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const tag = req.params.tag;
    const deal = findDealByTag(tag);
    if (!deal) return res.status(404).json({ detail: 'Deal not found' });

    const blocked = assertCanPay(deal, user);
    if (blocked) return res.status(blocked.status).json({ detail: blocked.detail });

    const quote = buildPayQuote(deal, deal.currency, getMarketRates(), user);
    if (!quote) return res.status(400).json({ detail: 'Unsupported currency' });
    if (!quote.sufficient) return res.status(402).json({ detail: 'Insufficient funds' });

    const result = applyEscrowPayment(deal, user, quote, tag);
    if (result.status !== 200) return res.status(result.status).json({ detail: result.detail });

    syncDealCopies(tag, deal);
    saveDB();
    pushDealNotify('paid', deal, tag, user.id);
    res.json({ ok: true, deal: { ...deal, tag } });
  });

  app.post('/api/deals/:tag/pay-with', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const tag = req.params.tag;
    const deal = findDealByTag(tag);
    if (!deal) return res.status(404).json({ detail: 'Deal not found' });

    const blocked = assertCanPay(deal, user);
    if (blocked) return res.status(blocked.status).json({ detail: blocked.detail });

    const source_currency = String(req.body?.source_currency || '').toUpperCase();
    if (!source_currency) return res.status(400).json({ detail: 'source_currency required' });

    const quote = buildPayQuote(deal, source_currency, getMarketRates(), user);
    if (!quote) return res.status(400).json({ detail: 'Unsupported currency' });
    if (!quote.sufficient) return res.status(402).json({ detail: 'Insufficient funds' });

    const result = applyEscrowPayment(deal, user, quote, tag);
    if (result.status !== 200) return res.status(result.status).json({ detail: result.detail });

    syncDealCopies(tag, deal);
    saveDB();
    pushDealNotify('paid', deal, tag, user.id);
    res.json({ ok: true, deal: { ...deal, tag } });
  });

  app.post('/api/deals/:tag/cancel', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const tag = req.params.tag;
    const deal = findDealByTag(tag);
    if (!deal) return res.status(404).json({ detail: 'Deal not found' });
    if (!userInDeal(deal, user.id)) return res.status(403).json({ detail: 'Forbidden' });

    if (deal.status === 'completed' || deal.status === 'cancelled') {
      return res.status(400).json({ detail: 'Deal already closed' });
    }

    if (deal.status === 'paid' || deal.status === 'sent') {
      const buyer = db.users[String(deal.buyer_id)];
      if (buyer && deal.paid_currency && deal.paid_total) {
        creditBalance(buyer, deal.paid_currency, deal.paid_total);
        addTransaction(buyer, {
          type: 'deal_refund',
          amount: deal.paid_total,
          currency: deal.paid_currency,
          deal_tag: tag,
          text_plain: `Refund for cancelled deal #${tag}`,
        });
      }
    }

    deal.status = 'cancelled';
    deal.cancelled_at = new Date().toISOString();
    syncDealCopies(tag, deal);
    saveDB();
    pushDealNotify('cancelled', deal, tag, user.id);
    res.json({ ok: true, deal: { ...deal, tag } });
  });

  app.post('/api/deals/:tag/sent', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const tag = req.params.tag;
    const deal = findDealByTag(tag);
    if (!deal) return res.status(404).json({ detail: 'Deal not found' });
    if (!isSeller(deal, user.id)) return res.status(403).json({ detail: 'Only seller' });
    if (deal.status !== 'paid') return res.status(400).json({ detail: 'Deal is not paid' });

    deal.status = 'sent';
    deal.sent_at = new Date().toISOString();
    syncDealCopies(tag, deal);
    saveDB();
    pushDealNotify('sent', deal, tag, user.id);
    res.json({ ok: true, deal: { ...deal, tag } });
  });

  app.post('/api/deals/:tag/confirm', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const tag = req.params.tag;
    const deal = findDealByTag(tag);
    if (!deal) return res.status(404).json({ detail: 'Deal not found' });
    if (!isBuyer(deal, user.id)) return res.status(403).json({ detail: 'Only buyer' });
    if (deal.status !== 'sent') return res.status(400).json({ detail: 'Deal is not delivered' });

    const seller = getSeller(tag, deal);
    const amount = Number(deal.escrow_amount ?? deal.amount) || 0;
    const currency = deal.escrow_currency || deal.currency || 'TON';
    creditBalance(seller, currency, amount);
    addTransaction(seller, {
      type: 'deal_payout',
      amount,
      currency,
      deal_tag: tag,
      text_plain: `Payout for deal #${tag}`,
    });

    deal.status = 'completed';
    deal.completed_at = new Date().toISOString();
    syncDealCopies(tag, deal);
    saveDB();
    pushDealNotify('completed', deal, tag, user.id, true);
    res.json({ ok: true, deal: { ...deal, tag } });
  });

  app.post('/api/deals/:tag/paid', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const tag = req.params.tag;
    const deal = findDealByTag(tag);
    if (!deal) return res.status(404).json({ detail: 'Deal not found' });
    if (!userInDeal(deal, user.id)) return res.status(403).json({ detail: 'Forbidden' });
    if (deal.status !== 'wait_payment') return res.status(400).json({ detail: 'Deal is not awaiting payment' });

    deal.status = 'paid';
    deal.paid_at = new Date().toISOString();
    deal.paid_externally = true;
    syncDealCopies(tag, deal);
    saveDB();
    pushDealNotify('paid', deal, tag, user.id);
    res.json({ ok: true, deal: { ...deal, tag } });
  });
}

module.exports = {
  registerDealPaymentRoutes,
  dealTotals,
  buildPayQuote,
};
