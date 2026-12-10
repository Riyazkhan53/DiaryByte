const mongoose = require('mongoose');

// All user data lives in the "diarybyte" database, one collection per feature.
// strict: false so future app-side fields survive round-trips.
const COLLECTIONS = {
  movies: {
    fields: [
      'id',
      'title',
      'platform',
      'type',
      'status',
      'addedAt',
      'tmdbId',
      'mediaType',
      'posterPath',
      // Full poster URL and OTT deep link for titles from Streaming Availability
      'posterUri',
      'link',
      'rating',
      'releaseDate',
    ],
  },
  passwords: {
    fields: ['id', 'site', 'username', 'password', 'createdAt'],
  },
  // Demat accounts and their day-by-day entries (one collection):
  // type 'account': name, balance, balanceDate, balanceSetAt
  // type 'entry': accountId, kind 'pnl' | 'deposit' | 'withdraw', date, amount (pnl signed)
  demat: {
    fields: [
      'id',
      'type',
      'name',
      'balance',
      'balanceDate',
      'balanceSetAt',
      'accountId',
      'kind',
      'date',
      'amount',
      // day P/L: brokerage + charges (₹) and number of executed orders
      'charges',
      'executions',
      'note',
      // invest entries: the My Investments purchase they paid for
      'sourceId',
      'createdAt',
      'updatedAt',
    ],
  },
  // Vouchers & gift cards. kind: giftcard | voucher | coupon; expiry 'YYYY-MM-DD'
  vouchers: {
    fields: [
      'id',
      'brand',
      'kind',
      'code',
      'pin',
      'amount',
      'minOrder',
      'expiry',
      'note',
      'used',
      'usedAt',
      'createdAt',
      'updatedAt',
    ],
  },
  banking: {
    fields: [
      'id',
      'bankName',
      'accountType',
      'accountNumber',
      'ifsc',
      'upiId',
      'balance',
      'createdAt',
    ],
  },
  diary: {
    fields: ['id', 'title', 'content', 'mood', 'date', 'createdAt'],
  },
  // Personal Documents (Aadhaar, PAN, passport...): always { id, enc,
  // createdAt } sealed with the vault code. Only remind { type, expiry }
  // is readable, for expiry reminders.
  iddocs: {
    fields: ['id', 'enc', 'createdAt', 'remind'],
  },
  // Smart fill: message formats learned from shared tickets and OTT shares
  // (anchor text around each field), so the next one is read without AI.
  // Authenticator (2-step codes): each account { id, enc, createdAt },
  // sealed with the vault code on the phone. The server can't read the
  // keys; the watch unlocks them with the vault code.
  authenticator: {
    fields: ['id', 'enc', 'createdAt'],
  },
  // F&O paper trades (index futures & options, for learning) and their settings.
  fnotrades: {
    fields: [
      'id', 'underlying', 'kind', 'side', 'strike', 'expiry', 'lots', 'lotSize', 'entryPrice', 'entrySpot', 'iv', 'stop', 'target',
      'autoClose', 'priceSource', 'note', 'status', 'exitPrice', 'exitReason', 'exitAt', 'closedBy', 'lastPrice', 'lastPriceAt',
      'createdAt', 'updatedAt',
    ],
  },
  // Trading training runs: paper trading for a set number of days, then a verdict.
  training: {
    fields: ['id', 'status', 'market', 'startDate', 'endDate', 'targetDays', 'tradesPerDay', 'capital', 'riskPct', 'leverage', 'result', 'completedAt', 'createdAt', 'updatedAt'],
  },
  fnosettings: {
    fields: ['id', 'capital', 'riskPct', 'marginPct', 'riskFreePct', 'autoClose', 'lots', 'updatedAt'],
  },
  // My Wishlist: dream buys, wealth goals (levels) and life experiences.
  wishlist: {
    fields: ['id', 'section', 'title', 'category', 'price', 'saved', 'targetDate', 'status', 'doneAt', 'note', 'levels', 'current', 'source', 'createdAt', 'updatedAt'],
  },
  // IPOs you applied for (id = the IPO's id) and whether you were allotted.
  ipoapps: {
    fields: ['id', 'name', 'board', 'openDate', 'closeDate', 'listingDate', 'priceHigh', 'lotSize', 'status', 'result', 'createdAt', 'updatedAt'],
  },
  learned: {
    fields: ['id', 'kind', 'source', 'parts', 'slots', 'constants', 'sig', 'hits', 'label', 'createdAt', 'updatedAt'],
  },
  vault: {
    // photos: JPEG data URIs (shrunk to 1600 px wide in the app).
    // With a vault code set, items are only { id, enc, createdAt }: enc is
    // the AES-GCM-sealed title, content and photos.
    fields: ['id', 'title', 'content', 'photos', 'enc', 'createdAt'],
  },
  // The Personal Vault's lock (one document, id 'vault-code'): the PBKDF2
  // salt and round count and a sealed check value — never the code itself —
  // so every device asks for the same code. `hash` is from older app versions.
  vaultlock: {
    fields: ['id', 'enabled', 'salt', 'iterations', 'verifier', 'hash', 'updatedAt'],
  },
  todo: {
    fields: ['id', 'title', 'note', 'done', 'createdAt', 'completedAt', 'dueDate', 'dueTime'],
  },
  expenditure: {
    // sourceId links an expense to the EMI/bill in "debts" it pays.
    // paidVia 'card' (+ cardId, cardLabel): paid by credit card, so it's on that card's next bill.
    fields: ['id', 'title', 'amount', 'category', 'month', 'date', 'createdAt', 'sourceId', 'paidVia', 'cardId', 'cardLabel', 'updatedAt'],
  },
  cards: {
    fields: [
      'id',
      'name',
      'number',
      'expiry',
      'cvv',
      'cardType',
      'bankName',
      'brand',
      'grid',
      'createdAt',
    ],
  },
  investments: {
    fields: [
      'id',
      'category',
      'name',
      'invested',
      'current',
      'detail',
      'note',
      'createdAt',
      'updatedAt',
      // mutual funds linked to a scheme: current = units × latest NAV
      'schemeCode',
      'units',
      'nav',
      'navDate',
      // digital gold/silver: current = grams × rate (₹/g)
      'grams',
      'rate',
      'rateDate',
      'rateSource',
      // stocks: market 'IN' | 'US'; current = quantity × price (× usdInr for US)
      'market',
      'symbol',
      'exchange',
      'quantity',
      // splits / bonus issues already applied to the quantity: [{ date, numerator, denominator, before, after, undone? }]
      'splitsApplied',
      // imported from a demat / broker statement: the ISIN, and when
      'isin',
      'importedFrom',
      'importedAt',
      'price',
      'priceCurrency',
      'priceDate',
      'priceTime',
      'priceFetchedAt',
      'usdInr',
      // US stocks entered in dollars: $ invested, ₹/$ paid, $ value (if typed)
      'investedUsd',
      'investRate',
      // crypto: CoinGecko coin id and ticker; current = quantity × price (₹), change24h %
      'coinId',
      'coinSymbol',
      'change24h',
      // US stocks: the day you bought (its ₹/$ fills investRate)
      'boughtOn',
      // stocks added more than once: each purchase { date, quantity, invested, investedUsd?, investRate? }
      'lots',
      // purchases recorded as spent: { id, via: 'expense' | 'card', amount, month, cardId?, cardLabel? }
      'payments',
      // FD that grows daily: rate % a year, interest earned as of fdAsOf, optional maturity
      'fdRate',
      'fdInterest',
      'fdAsOf',
      'fdMaturity',
      'currentUsd',
      // monthly SIP: sip { amount, day, startMonth, endMonth? }, custom
      // amounts per month and the installments already recorded
      'sip',
      'sipAmounts',
      'sipDone',
    ],
  },
  debts: {
    fields: [
      'id',
      'name',
      'type',
      'principal',
      'outstanding',
      'emi',
      'dueDate',
      'note',
      'remainingEmis',
      'interestRate',
      'updatedAt',
      'createdAt',
      // section: 'emi' (loans) | 'card' (credit card bills) | 'bill' (other bills)
      // | 'cardout' (a card's current outstanding + available limit)
      'section',
      'available',
      'creditLimit',
      // card outstanding: when outstanding/available were last typed in
      'balanceAt',
      // EMI schedule
      'manual',
      'tenure',
      'startMonth',
      'emiDay',
      'paidMonths',
      // credit card / other bills
      'amount',
      'minDue',
      'billType',
      'month',
      'paid',
      'paidAt',
      // monthly bills: due on dueDay every month from startMonth (to endMonth);
      // amounts holds each month's actual figure when it varies
      'recurring',
      'variable',
      'dueDay',
      'endMonth',
      'amounts',
      // credit card bill linked to a card saved in "cards" (no full number)
      'cardId',
      'cardLast4',
      // card bills: what each Total Spend entry (by id) added to `amount`,
      // and whether the bill was created from spends
      'spendAmounts',
      'fromSpends',
      // card bills: the shares already in My Expenditure (not counted again when paid)
      'countedAmounts',
      // other bills: how you paid last time ('bank' | 'card') and with which card
      'payVia',
      'payCardId',
    ],
  },
  autopays: {
    fields: [
      'id',
      'name',
      'amount',
      'recurrence',
      'startDate',
      'dates',
      'ackDue',
      'createdAt',
    ],
  },
  tickets: {
    fields: [
      'id',
      'type',
      'title',
      'from',
      'to',
      'venue',
      'date',
      'time',
      'seat',
      'bookingRef',
      'note',
      'image',
      'link',
      // marked done (trip taken / show watched) before its day ends
      'completed',
      'completedAt',
      'createdAt',
    ],
  },
  dates: {
    fields: ['id', 'title', 'date', 'section', 'note', 'updatedAt', 'createdAt'],
  },
  // One document per month ('YYYY-MM'), holding that month's income entries
  // and how any shortfall was covered (borrowed / savings / extra income).
  months: {
    fields: ['id', 'month', 'incomes', 'adjustments', 'createdAt'],
  },
  // Setup Check log: a stock's indicator readings, the score and signal.
  setups: {
    fields: [
      'id',
      'symbol',
      'name',
      'market',
      'price',
      'inputs',
      'threshold',
      'signal',
      'bullPct',
      'bearPct',
      'note',
      'createdAt',
    ],
  },
  // Intraday engine settings, saved from the app (one document).
  tradingconfig: {
    fields: [
      'id',
      // 'US' for the NASDAQ settings; the NSE settings have none (or 'NSE')
      'market',
      'capital',
      'riskPct',
      'dailyLossPct',
      'limitPositions',
      'maxOpenPositions',
      'maxQuantity',
      'atrMultiple',
      'rewardRisk',
      'slippagePct',
      'threshold',
      'maxDelayMin',
      'breakoutLookback',
      'maxHoldMin',
      'allowShort',
      'watchlist',
      'scannerOn',
      'autoPaper',
      // your broker's charges (brokeragePct, brokerageCap, brokerageMin, …) and exit rules
      'charges',
      'minNetRR',
      'trailAtR',
      'weakExit',
      // learn from results: raise the score needed where past trades lost
      'learnOn',
      // phone alerts via ntfy: topic, master switch and each kind
      'alertTopic',
      'alertsOn',
      'alertEntries',
      'alertExits',
      'alertSummary',
      // alerts for new buybacks and corporate actions in your stocks (on unless false)
      'alertCorp',
      // watchlist packages: your own saved sets, and the one in use
      'packages',
      'activePackage',
      'updatedAt',
    ],
  },
  // Written by the server's scanner; the app only reads these.
  signals: {
    fields: ['id', 'symbol', 'key', 'state', 'side', 'score', 'rawScore', 'penalties', 'ruleVersion', 'provider', 'dataStatus', 'dataAgeMin', 'candleTime', 'indicators', 'gates', 'plan', 'createdAt'],
  },
  // Every scanned completed candle's decision (BUY/SELL/WAIT/...), one per
  // symbol and candle (id = "SYMBOL:candleTime"). Kept for one day to save
  // space; the paper trades in enginetrades stay until deleted.
  tradingsignals: {
    expireDays: 1,
    indexes: [{ candleTime: -1 }, { symbol: 1, candleTime: -1 }],
    fields: [
      'id', 'market', 'symbol', 'timeframe', 'candleTime', 'key', 'state', 'side', 'score', 'rawScore', 'threshold',
      'failedConditions', 'nextAction', 'ruleVersion', 'provider', 'dataStatus', 'indicators', 'plan', 'tradeId',
      'patterns', 'createdAt',
    ],
  },
  // Engine backtests: the latest run's simulated trades per market (they
  // teach the engine like live paper trades), and each run's summary.
  backtesttrades: {
    indexes: [{ market: 1 }],
    fields: [
      'id', 'market', 'runId', 'symbol', 'side', 'signalTime', 'entryTime', 'exitTime', 'entryPrice', 'exitPrice',
      'quantity', 'exitReason', 'grossPnl', 'costs', 'netPnl', 'r', 'score', 'status', 'createdAt',
    ],
  },
  backtests: {
    fields: ['id', 'data', 'ranAt'],
  },
  // Daily support / resistance per stock and day (id SYMBOL:DATE), worked out
  // once a day by the engine; kept a few weeks.
  stocklevels: {
    expireDays: 21,
    fields: ['id', 'symbol', 'market', 'date', 'levels', 'computedAt'],
  },
  // IPO Watch: every IPO ever found (id = name slug), kept and updated by
  // each search so nothing disappears between searches.
  iporecords: {
    fields: ['id', 'data', 'firstSeenAt', 'updatedAt'],
  },
  // IPO Watch: cached AI web research (the IPO list and per-IPO reviews).
  ipocache: {
    expireDays: 3,
    fields: ['id', 'data', 'fetchedAt'],
  },
  enginetrades: {
    fields: [
      'id', 'market', 'symbol', 'side', 'signalKey', 'signalTime', 'plan', 'score', 'ruleVersion', 'provider', 'indicators',
      'status', 'entryTime', 'entryPrice', 'stop', 'target', 'quantity', 'exitTime', 'exitPrice', 'exitReason',
      'grossPnl', 'costs', 'netPnl', 'r', 'bothTouched', 'resolvedBy', 'createdAt', 'updatedAt',
      // source: 'auto' (scanner) | 'demo' (started from the app); exit engine state
      'source', 'signalState', 'stopMoved', 'finalStop', 'lastPrice', 'openPnl', 'liveAction', 'actionNote',
    ],
  },
  // Paper trades: practice positions, open or closed with a review.
  trades: {
    fields: [
      'id',
      'symbol',
      'name',
      'market',
      'side',
      'entryPrice',
      'quantity',
      'stopLoss',
      'target',
      'entryDate',
      'plan',
      'setupId',
      'setupSignal',
      'setupBullPct',
      'setupBearPct',
      'status',
      'exitPrice',
      'exitDate',
      'exitReason',
      'followedPlan',
      'review',
      // auto-close at target / stop-loss (on unless false), and who closed it ('auto')
      'autoClose',
      'closedBy',
      // Trading training: the training run's id, and what the engine said at entry
      'training',
      'engineState',
      'engineSide',
      'engineScore',
      'engineAgreed',
      'createdAt',
      'updatedAt',
    ],
  },
  // Total Spend: what was spent in a month and what it was paid from.
  // source: card | cred | icici | canara | jupiter | cash | other
  spends: {
    fields: [
      'id',
      'title',
      'amount',
      'month',
      'date',
      'source',
      'cardId',
      'cardLabel',
      'sourceNote',
      'category',
      'addToExpenses',
      // could have been avoided; adds to the month's "Can be saved"
      'avoidable',
      'note',
      'createdAt',
      'updatedAt',
    ],
  },
};

const modelCache = {};

function getCollectionNames() {
  return Object.keys(COLLECTIONS);
}

function getModel(name) {
  if (!COLLECTIONS[name]) {
    throw new Error(`Unknown collection: ${name}`);
  }
  if (!modelCache[name]) {
    const { expireDays } = COLLECTIONS[name];
    const schema = new mongoose.Schema(
      {
        id: { type: String, required: true, unique: true },
        // Server-written logs set loggedAt; MongoDB deletes them after expireDays.
        ...(expireDays ? { loggedAt: { type: Date, expires: expireDays * 24 * 60 * 60 } } : {}),
      },
      // No mongoose timestamps — the app manages createdAt/addedAt itself
      // and we want its values preserved exactly on round-trips.
      { strict: false, collection: name }
    );
    (COLLECTIONS[name].indexes || []).forEach((index) => schema.index(index));
    modelCache[name] = mongoose.model(name, schema);
  }
  return modelCache[name];
}

function sanitize(name, raw) {
  const clean = {};
  COLLECTIONS[name].fields.forEach((field) => {
    if (raw[field] !== undefined) {
      clean[field] = raw[field];
    }
  });
  return clean;
}

// Items deleted from any collection are kept here for 30 days so they can
// be restored. MongoDB removes them automatically after that.
const TRASH_DAYS = 30;
let trashModel = null;

function getTrashModel() {
  if (!trashModel) {
    const schema = new mongoose.Schema(
      {
        section: { type: String, required: true, index: true },
        itemId: { type: String, required: true },
        item: { type: mongoose.Schema.Types.Mixed, required: true },
        deletedAt: { type: Date, default: Date.now, expires: TRASH_DAYS * 24 * 60 * 60 },
      },
      { collection: 'trash' }
    );
    trashModel = mongoose.model('trash', schema);
  }
  return trashModel;
}

// The app's one account (see ../auth.js). Kept out of COLLECTIONS so the
// generic /api/:collection routes can never read or write it.
let userModel = null;
function getUserModel() {
  if (!userModel) {
    const schema = new mongoose.Schema(
      {
        id: { type: String, required: true, unique: true },
        username: { type: String, required: true },
        salt: String,
        hash: String,
        tokenSecret: String,
        createdAt: String,
      },
      { collection: 'users' }
    );
    userModel = mongoose.model('users', schema);
  }
  return userModel;
}

// Passkeys for signing in from a browser (see ../passkeys.js): the public
// key of each, never anything secret. Also kept out of COLLECTIONS.
let passkeyModel = null;
function getPasskeyModel() {
  if (!passkeyModel) {
    const schema = new mongoose.Schema(
      {
        id: { type: String, required: true, unique: true },
        publicKey: { type: String, required: true },
        counter: { type: Number, default: 0 },
        transports: [String],
        rpID: String,
        name: String,
        createdAt: String,
        lastUsedAt: String,
      },
      { collection: 'passkeys' }
    );
    passkeyModel = mongoose.model('passkeys', schema);
  }
  return passkeyModel;
}

// Drop Mongo's own fields so an item looks exactly as the app stored it.
function toItem(doc) {
  const item = {};
  Object.keys(doc).forEach((key) => {
    if (key !== '_id' && key !== '__v') item[key] = doc[key];
  });
  return item;
}

module.exports = {
  getPasskeyModel,
  COLLECTIONS,
  TRASH_DAYS,
  getCollectionNames,
  getModel,
  getTrashModel,
  getUserModel,
  sanitize,
  toItem,
};
