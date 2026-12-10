// Dates such as "today" and "this month" are the owner's (India).
process.env.TZ = process.env.TZ || 'Asia/Kolkata';
const mongoose = require('mongoose');
const {
  TRASH_DAYS,
  getCollectionNames,
  getModel,
  getTrashModel,
  sanitize,
  toItem,
} = require('./models');
const { getQuotes, getCandles, getIntradayBundle, searchSymbols, isSymbol, getUsdInrOn } = require('./quotes');
const { searchCoins, getCryptoPrices } = require('./crypto');
const ai = require('./ai/agent');
const ipo = require('./ai/ipo');
const ticketAi = require('./ai/ticket');
const ottAi = require('./ai/ott');
const { mountAuth, issueToken } = require('./auth');
const { mountWatch, mountWatchPublic } = require('./watch');
const AnthropicSdk = require('@anthropic-ai/sdk');
const engineService = require('./engine/service');
const backtest = require('./engine/backtest');
const { kiteConfigured, kiteCreateSession, kiteLoginUrl } = require('./engine/providers');

async function connectDatabase() {
  let uri = process.env.MONGODB_URI;
  if (!uri || process.env.MONGO_MEMORY === '1') {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('MONGODB_URI is required in production');
    }
    const { MongoMemoryServer } = require('mongodb-memory-server');
    const memServer = await MongoMemoryServer.create();
    uri = memServer.getUri('diarybyte');
    console.log('[db] Using in-memory MongoDB (development only)');
  }
  // Force a meaningful database name regardless of what the URI ends with
  // (Atlas defaults to "test" when no database is in the connection string).
  const dbName = process.env.MONGODB_DB || 'diarybyte';
  await mongoose.connect(uri, { dbName });
  console.log(`[db] Connected to MongoDB (db: ${dbName})`);
}

const OROPOCKET_URL = 'https://api.oropocket.com/public/prices';
const TROY_OUNCE_G = 31.1035;
const METAL_GST = 0.03;
// Metals besides gold: names the feed might use, the per-kg cut-off (a quote
// above it can't be per gram), the international future (USD per troy
// ounce) and India's import duty, for an estimate when the feed has none.
const OTHER_METALS = [
  { key: 'silver', names: ['silver', 'Silver', 'SILVER', 'xag', 'XAG', 'silver999'], perKgAbove: 2000, future: 'SI=F', duty: 0.06 },
  { key: 'platinum', names: ['platinum', 'Platinum', 'PLATINUM', 'xpt', 'XPT'], perKgAbove: 50000, future: 'PL=F', duty: 0.064 },
];

/** A metal's ₹/g from the feed under any of its likely names, or null. */
function feedMetal(data, metal) {
  const raw = metal.names.map((n) => data[n]).find(Boolean);
  if (!raw) return null;
  const perGram = (n) => (n > metal.perKgAbove ? n / 1000 : n);
  const buy = perGram(parseFloat(raw.buy ?? raw.buyPrice ?? raw.buy_price));
  const sell = perGram(parseFloat(raw.sell ?? raw.sellPrice ?? raw.sell_price));
  if (!(buy > 0) || !(sell > 0)) return null;
  return { buy: Math.round(buy * 100) / 100, sell: Math.round(sell * 100) / 100, gst: parseFloat(raw.gst) || null, source: 'OroPocket' };
}

/**
 * Estimated Indian ₹/g when the feed has none: the international future
 * (USD per troy ounce) × USD→INR, plus import duty; buying adds 3% GST.
 */
async function estimatedMetal(metal) {
  const { quotes, usdInr } = await getQuotes([metal.future]);
  const usdOz = quotes[metal.future]?.price;
  if (!(usdOz > 0) || !(usdInr > 0)) return null;
  const sell = Math.round(((usdOz * usdInr) / TROY_OUNCE_G) * (1 + metal.duty) * 100) / 100;
  return { buy: Math.round(sell * (1 + METAL_GST) * 100) / 100, sell, gst: METAL_GST * 100, source: 'estimate' };
}
const GOLD_CACHE_MS = 5 * 60 * 1000;

/** Send a friendly error for a failed Claude call. */
function aiError(res, error, label) {
  const A = AnthropicSdk.default || AnthropicSdk;
  let status = error.status || 502;
  let message = error.message;
  if (error instanceof A.AuthenticationError || error instanceof A.PermissionDeniedError) {
    status = 503;
    message = 'The Anthropic API key on the server was rejected. Check ANTHROPIC_API_KEY in Render.';
  } else if (error instanceof A.RateLimitError) {
    status = 429;
    message = 'The AI is busy (rate limit). Try again in a minute.';
  } else if (error instanceof A.BadRequestError && /credit|billing|balance/i.test(error.message)) {
    status = 402;
    message = 'Your Anthropic account is out of credit. Add credit at console.anthropic.com.';
  } else if (error instanceof A.APIError) {
    console.error(`[ai] ${label} failed`, error.status, error.message);
    message = 'The AI service had a problem. Try again shortly.';
  } else if (status >= 500 && !error.code) {
    console.error(`[ai] ${label} failed`, error.message);
  }
  res.status(status).json({ error: message, code: error.code });
}

function createApp() {
  const express = require('express');
  const cors = require('cors');
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '25mb' }));

  // Kite Connect redirects the browser here after login (no API key header
  // on a redirect, so this sits outside /api). Set it as the redirect URL
  // in the Kite developer console: https://<server>/kite/callback
  app.get('/kite/callback', async (req, res) => {
    const page = (msg) =>
      `<!doctype html><meta name="viewport" content="width=device-width"><body style="font-family:system-ui;padding:24px"><p>${msg}</p></body>`;
    if (req.query.status !== 'success' || typeof req.query.request_token !== 'string') {
      return res.status(400).send(page('Kite login was cancelled or failed.'));
    }
    try {
      await kiteCreateSession(req.query.request_token);
      res.send(page('Kite connected for today. You can close this tab and go back to DiaryByte.'));
    } catch (error) {
      console.error('[kite] session failed', error.message);
      res.status(502).send(page('Kite login failed. Try again from My Trading.'));
    }
  });

  // Public on purpose: Render's health check (render.yaml healthCheckPath)
  // sends no API key, so a protected route answers 401 and every deploy
  // times out. It reveals only whether the server and database are up.
  app.get('/api/health', (req, res) => {
    res.json({ ok: true, db: mongoose.connection.readyState === 1 ? 'up' : 'down' });
  });

  // Watch pairing answers before the API-key check: the watch gets the key here.
  app.set('trust proxy', 1); // Render sits behind a proxy; needed for per-IP limits
  mountWatchPublic(app, { issueToken });

  // Simple shared-secret auth for this personal app
  const apiKey = process.env.API_KEY;
  if (apiKey) {
    app.use('/api', (req, res, next) => {
      if (req.get('x-api-key') !== apiKey) {
        return res.status(401).json({ error: 'Invalid API key' });
      }
      next();
    });
  } else {
    console.warn('[auth] API_KEY not set — endpoints are unprotected');
  }

  // Owner sign-in: /api/auth/*, and a token check on every private route.
  mountAuth(app);
  mountWatch(app, { engineService });

  // Live digital gold, silver and platinum rates (₹/gram) from OroPocket's public feed, cached for
  // a few minutes to stay well inside its 10-requests-a-minute limit. Must be
  // registered before /api/:collection.
  let goldCache = null;
  const missingLogged = new Set();
  app.get('/api/gold-rate', async (req, res) => {
    if (goldCache && Date.now() - goldCache.at < GOLD_CACHE_MS) {
      return res.json(goldCache.rate);
    }
    try {
      const response = await fetch(OROPOCKET_URL, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error(`OroPocket responded ${response.status}`);
      const body = await response.json();
      const data = body.data || body;
      const gold = data.gold || {};
      const rate = {
        buy: parseFloat(gold.buy),
        sell: parseFloat(gold.sell),
        gst: parseFloat(gold.gst) || null,
        timestamp: data.timestamp || null,
        source: 'OroPocket',
      };
      if (!(rate.buy > 0) || !(rate.sell > 0)) throw new Error('No gold rate in response');
      for (const metal of OTHER_METALS) {
        rate[metal.key] = feedMetal(data, metal);
        if (rate[metal.key]) continue;
        if (!missingLogged.has(metal.key)) {
          console.warn(`[api] OroPocket has no ${metal.key} rate; feed keys:`, Object.keys(data).join(', '));
          missingLogged.add(metal.key);
        }
        rate[metal.key] = await estimatedMetal(metal).catch(() => null);
      }
      goldCache = { at: Date.now(), rate };
      res.json(rate);
    } catch (error) {
      console.error('[api] GET /api/gold-rate failed', error.message);
      // A slightly old rate beats none.
      if (goldCache) return res.json({ ...goldCache.rate, stale: true });
      res.status(502).json({ error: 'Gold rate unavailable' });
    }
  });

  // Stock prices (Indian and US) and today's USD→INR rate.
  // GET /api/quotes?symbols=TCS.NS,AAPL
  // Stock splits / bonus issues per symbol. GET /api/splits?symbols=TCS.NS,AAPL
  app.get('/api/splits', async (req, res) => {
    try {
      res.json(await require('./quotes').getSplits(String(req.query.symbols || '').split(',').map((s) => s.trim()).filter(Boolean)));
    } catch (error) {
      console.error('[api] GET /api/splits failed', error.message);
      res.status(502).json({ error: 'Split history unavailable' });
    }
  });

  app.get('/api/quotes', async (req, res) => {
    const symbols = String(req.query.symbols || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      res.json(await getQuotes(symbols));
    } catch (error) {
      console.error('[api] GET /api/quotes failed', error.message);
      res.status(502).json({ error: 'Stock prices unavailable' });
    }
  });

  // AI assistants (Claude): StockByte AI (stocks) and InvestByte AI (portfolio).
  // GET /api/ai/status → { configured, model }
  app.get('/api/ai/status', (req, res) => res.json({ configured: ai.configured(), model: ai.MODEL, effort: ai.EFFORT }));
  // Read a ticket (shared message and/or screenshot) with Claude. Before /api/ai/:kind.
  // POST /api/ai/ticket { text?, image? (data URI), today? } → { found, fields }
  app.post('/api/ai/ticket', async (req, res) => {
    try {
      res.json(await ticketAi.readTicket({ text: req.body?.text, image: req.body?.image, today: req.body?.today }));
    } catch (error) {
      aiError(res, error, 'ticket');
    }
  });

  // Read a share from an OTT app with Claude (only when the user asks). Before /api/ai/:kind.
  // POST /api/ai/ott { text?, metaTitle? } → { found, title, year, type, platform }
  app.post('/api/ai/ott', async (req, res) => {
    try {
      res.json(await ottAi.readOttShare({ text: req.body?.text, metaTitle: req.body?.metaTitle }));
    } catch (error) {
      aiError(res, error, 'ott');
    }
  });
  // POST /api/ai/stock | /api/ai/invest  { question, history: [{ role, content }] } → { reply, tools, model }
  app.post('/api/ai/:kind', async (req, res) => {
    const kind = req.params.kind;
    if (!ai.AGENTS[kind]) return res.status(404).json({ error: 'Unknown assistant' });
    try {
      const out = await ai.ask(kind, req.body?.question, req.body?.history);
      res.json({ reply: out.reply, tools: out.tools, model: out.model });
    } catch (error) {
      aiError(res, error, kind);
    }
  });

  // IPO Watch (AI web research + free news headlines). Before /api/:collection.
  // GET /api/ipos?refresh=1 (free re-read) | ?ai=1 (AI web search, credits) → { ipos, fetchedAt, source, free, cached, refreshing }
  app.get('/api/ipos', async (req, res) => {
    try {
      res.json(await ipo.listIpos({ refresh: req.query.refresh === '1', ai: req.query.ai === '1' }));
    } catch (error) {
      aiError(res, error, 'ipo list');
    }
  });
  // GET /api/ipos/review?name=…&refresh=1 → { review, sources, fetchedAt, cached }
  app.get('/api/ipos/review', async (req, res) => {
    try {
      res.json(await ipo.reviewIpo(req.query.name, { refresh: req.query.refresh === '1', cachedOnly: req.query.cached === '1' }));
    } catch (error) {
      aiError(res, error, 'ipo review');
    }
  });
  // GET /api/stockinfo?refresh=1 → { actions, news, stocks, sources, fetchedAt, newsAt, refreshing }
  // Upcoming buybacks / corporate actions and news for your stocks (free sources).
  app.get('/api/stockinfo', async (req, res) => {
    try {
      res.json(await require('./stockInfo').stockInfo({ refresh: req.query.refresh === '1' }));
    } catch (error) {
      console.error('[api] stockinfo failed', error.message);
      res.status(500).json({ error: "Couldn't load stock info" });
    }
  });

  // GET /api/screener?refresh=1 → { rows, universe, scanned, failed, fundamentals, fetchedAt, refreshing }
  // Screener figures for ~100–200 NSE stocks; the app runs the screens on them.
  app.get('/api/screener', async (req, res) => {
    try {
      res.json(await require('./screener').screenerData({ refresh: req.query.refresh === '1' }));
    } catch (error) {
      console.error('[api] screener failed', error.message);
      res.status(500).json({ error: "Couldn't load the screener" });
    }
  });

  // GET /api/ipos/news?name=… → { items: [{ title, url, source, publishedAt }] }
  app.get('/api/ipos/news', async (req, res) => {
    try {
      res.json({ items: await ipo.ipoNews(req.query.name) });
    } catch (error) {
      console.error('[ipo] news failed', error.message);
      res.status(502).json({ error: 'News is unavailable right now.' });
    }
  });

  // Crypto (CoinGecko): coin search and live ₹/$ prices.
  // GET /api/crypto/search?q=bitcoin → { results: [{ id, symbol, name, thumb, rank }] }
  app.get('/api/crypto/search', async (req, res) => {
    try {
      res.json({ results: await searchCoins(String(req.query.q || '')) });
    } catch (error) {
      console.error('[api] GET /api/crypto/search failed', error.message);
      res.status(502).json({ error: 'Crypto search unavailable' });
    }
  });
  // GET /api/crypto/prices?ids=bitcoin,ethereum → { prices: { id: { inr, usd, change24h, updatedAt } }, fetchedAt }
  app.get('/api/crypto/prices', async (req, res) => {
    const ids = String(req.query.ids || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    try {
      res.json(await getCryptoPrices(ids));
    } catch (error) {
      console.error('[api] GET /api/crypto/prices failed', error.message);
      res.status(502).json({ error: 'Crypto prices unavailable' });
    }
  });

  // ₹ per $ on a past date (closing rate, or the last trading day's before it).
  // GET /api/usdinr?date=2025-03-12 → { date, rate, rateDate }
  app.get('/api/usdinr', async (req, res) => {
    try {
      res.json(await getUsdInrOn(String(req.query.date || '')));
    } catch (error) {
      const bad = /Bad date/.test(error.message);
      if (!bad) console.error('[api] GET /api/usdinr failed', error.message);
      res.status(bad ? 400 : 502).json({ error: bad ? 'Give a past date as YYYY-MM-DD' : 'Dollar rate unavailable' });
    }
  });

  // ------- intraday signal engine (decision support, paper trading only) -------

  // Every engine route takes ?market=US (or { market: 'US' }) for NASDAQ; NSE otherwise.
  app.get('/api/engine/status', async (req, res) => {
    try {
      res.json(await engineService.status(req.query.market));
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Live evaluation of one symbol. GET /api/engine/evaluate?symbol=DLF.NS
  app.get('/api/engine/evaluate', async (req, res) => {
    const symbol = String(req.query.symbol || '').toUpperCase();
    if (!isSymbol(symbol)) return res.status(400).json({ error: 'Bad symbol' });
    try {
      res.json(await engineService.evaluate(symbol, { market: req.query.market }));
    } catch (error) {
      console.error('[api] engine evaluate failed', error.message);
      res.status(502).json({ error: `Could not evaluate ${symbol}: ${error.message}` });
    }
  });

  // Run the watchlist scan now (it also runs every 5 minutes in session).
  app.post('/api/engine/scan', async (req, res) => {
    try {
      res.json(await engineService.scan(req.body?.market || req.query.market));
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Demo trade: simulate taking the current signal now. POST { symbol, side? }
  app.post('/api/engine/demo', async (req, res) => {
    const symbol = String(req.body?.symbol || '').toUpperCase();
    if (!isSymbol(symbol)) return res.status(400).json({ error: 'Bad symbol' });
    try {
      res.json({ trade: await engineService.startDemo(symbol, req.body?.side, req.body?.market) });
    } catch (error) {
      res.status(error.status || 502).json({ error: error.message });
    }
  });

  // Phone alerts: send a test notification. POST { topic? }
  app.post('/api/engine/test-alert', async (req, res) => {
    try {
      res.json(await engineService.testAlert(req.body?.topic));
    } catch (error) {
      res.status(error.status || 502).json({ error: error.message });
    }
  });

  // Signal history and the paper trades behind it.
  // GET /api/engine/history?symbol=DLF.NS&state=WAIT&days=7&timeframe=5m
  app.get('/api/engine/history', async (req, res) => {
    const symbol = req.query.symbol ? String(req.query.symbol).toUpperCase() : undefined;
    if (symbol && !isSymbol(symbol)) return res.status(400).json({ error: 'Bad symbol' });
    try {
      res.json(
        await engineService.history({
          symbol,
          state: req.query.state ? String(req.query.state) : undefined,
          timeframe: req.query.timeframe ? String(req.query.timeframe) : undefined,
          days: Number(req.query.days) || 0,
          limit: Number(req.query.limit) || 500,
          market: req.query.market,
        })
      );
    } catch (error) {
      console.error('[api] engine history failed', error.message);
      res.status(500).json({ error: 'Could not load signal history' });
    }
  });

  // Backtest: replay ~60 days of 5-minute candles through the engine.
  // GET ?market= → { running, summary }; POST { market } starts a run.
  app.get('/api/engine/backtest', async (req, res) => {
    try {
      res.json(await backtest.backtestStatus(req.query.market));
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app.post('/api/engine/backtest', (req, res) => {
    try {
      res.json(backtest.startBacktest(req.body?.market || req.query.market));
    } catch (error) {
      res.status(error.status || 500).json({ error: error.message });
    }
  });

  // Import holdings from a demat / broker statement (Excel, CSV or pasted text).
  // POST /api/demat/parse { fileBase64?, fileName?, text? } → { holdings, count, unmatched }
  app.post('/api/demat/parse', async (req, res) => {
    try {
      res.json(await require('./dematImport').parseStatement(req.body || {}));
    } catch (error) {
      res.status(400).json({ error: error.message });
    }
  });
  // Zerodha holdings through Kite Connect: { holdings } or { error, code: 'not_configured' | 'login', loginUrl }.
  app.get('/api/kite/holdings', async (req, res) => {
    try {
      const { kiteHoldings } = require('./engine/providers');
      res.json({ holdings: require('./dematImport').fromKiteHoldings(await kiteHoldings()) });
    } catch (error) {
      res.status(error.code ? 409 : 502).json({ error: error.message, code: error.code || null, loginUrl: error.code === 'login' ? kiteLoginUrl() : null });
    }
  });

  app.get('/api/kite/login-url', (req, res) => {
    if (!kiteConfigured()) return res.status(400).json({ error: 'KITE_API_KEY and KITE_API_SECRET are not set on the server' });
    res.json({ url: kiteLoginUrl() });
  });

  // Daily price history for the Setup Check. GET /api/candles?symbol=TCS.NS
  app.get('/api/candles', async (req, res) => {
    try {
      // ?interval=5 → 5-minute candles (as a broker's intraday chart); otherwise daily.
      const symbol = String(req.query.symbol || '');
      res.json(req.query.interval === '5' ? await getIntradayBundle(symbol, 5) : await getCandles(symbol));
    } catch (error) {
      console.error('[api] GET /api/candles failed', error.message);
      res.status(502).json({ error: 'Price history unavailable' });
    }
  });

  // Find a stock by name or symbol. GET /api/stock-search?q=infosys&market=IN|US
  app.get('/api/stock-search', async (req, res) => {
    const market = req.query.market === 'US' ? 'US' : 'IN';
    try {
      res.json({ results: await searchSymbols(req.query.q, market) });
    } catch (error) {
      console.error('[api] GET /api/stock-search failed', error.message);
      res.status(502).json({ error: 'Stock search unavailable' });
    }
  });

  app.get('/api/:collection', async (req, res) => {
    const { collection } = req.params;
    if (!getCollectionNames().includes(collection)) {
      return res.status(404).json({ error: 'Unknown collection' });
    }
    try {
      const Model = getModel(collection);
      const docs = await Model.find().sort({ _id: -1 }).lean();
      res.json({ items: docs.map(toItem) });
    } catch (error) {
      console.error(`[api] GET /api/${collection} failed`, error);
      res.status(500).json({ error: `Failed to load ${collection}` });
    }
  });

  // Save a collection: add or update every item sent, and delete only the
  // ids listed in `deleted`. Items the app didn't send are left alone, so a
  // device that is missing data (or an older app version that sends no
  // `deleted` list) can never wipe anything. Deleted items go to the trash.
  const SERVER_WRITTEN = new Set(['trades']);
  app.put('/api/:collection', async (req, res) => {
    const { collection } = req.params;
    if (!getCollectionNames().includes(collection)) {
      return res.status(404).json({ error: 'Unknown collection' });
    }
    try {
      const incoming = Array.isArray(req.body && req.body.items) ? req.body.items : null;
      if (!incoming) {
        return res.status(400).json({ error: 'Body must be { items: [...] }' });
      }
      const cleaned = incoming
        .map((item) => sanitize(collection, item))
        .filter((item) => typeof item.id === 'string' && item.id);
      const sent = new Set(cleaned.map((item) => item.id));
      const deleted = (Array.isArray(req.body.deleted) ? req.body.deleted : []).filter(
        (id) => typeof id === 'string' && !sent.has(id)
      );
      const Model = getModel(collection);

      // Collections the server also writes (paper trades it auto-closes):
      // never let an older copy from an app overwrite a newer one.
      let toWrite = cleaned;
      if (SERVER_WRITTEN.has(collection) && cleaned.length) {
        const stored = await Model.find({ id: { $in: cleaned.map((i) => i.id) } }, { id: 1, updatedAt: 1 }).lean();
        const newer = new Map(stored.map((d) => [d.id, String(d.updatedAt || '')]));
        toWrite = cleaned.filter((item) => !(newer.get(item.id) > String(item.updatedAt || '')));
      }

      if (toWrite.length > 0) {
        await Model.bulkWrite(
          toWrite.map((item) => ({
            replaceOne: { filter: { id: item.id }, replacement: item, upsert: true },
          })),
          { ordered: false }
        );
      }
      if (deleted.length > 0) {
        const docs = await Model.find({ id: { $in: deleted } }).lean();
        if (docs.length > 0) {
          await getTrashModel().insertMany(
            docs.map((doc) => ({ section: collection, itemId: doc.id, item: toItem(doc) }))
          );
          await Model.deleteMany({ id: { $in: docs.map((doc) => doc.id) } });
        }
      }
      res.json({ ok: true, count: await Model.countDocuments() });
    } catch (error) {
      console.error(`[api] PUT /api/${collection} failed`, error);
      res.status(500).json({ error: `Failed to save ${collection}` });
    }
  });

  // Recently deleted items for one collection, newest first.
  app.get('/api/trash/:collection', async (req, res) => {
    const { collection } = req.params;
    if (!getCollectionNames().includes(collection)) {
      return res.status(404).json({ error: 'Unknown collection' });
    }
    try {
      const docs = await getTrashModel()
        .find({ section: collection })
        .sort({ deletedAt: -1 })
        .limit(500)
        .lean();
      res.json({
        days: TRASH_DAYS,
        items: docs.map((doc) => ({
          trashId: String(doc._id),
          deletedAt: doc.deletedAt,
          item: doc.item,
        })),
      });
    } catch (error) {
      console.error(`[api] GET /api/trash/${collection} failed`, error);
      res.status(500).json({ error: 'Failed to load recently deleted items' });
    }
  });

  // Put trashed items back. An item that already exists again is left as is.
  app.post('/api/trash/:collection/restore', async (req, res) => {
    const { collection } = req.params;
    if (!getCollectionNames().includes(collection)) {
      return res.status(404).json({ error: 'Unknown collection' });
    }
    try {
      const trashIds = (Array.isArray(req.body && req.body.trashIds) ? req.body.trashIds : []).filter(
        (id) => mongoose.isValidObjectId(id)
      );
      const Trash = getTrashModel();
      const docs = await Trash.find({ _id: { $in: trashIds }, section: collection }).lean();
      if (docs.length > 0) {
        await getModel(collection).bulkWrite(
          docs.map((doc) => ({
            updateOne: {
              filter: { id: doc.itemId },
              update: { $setOnInsert: sanitize(collection, doc.item) },
              upsert: true,
            },
          })),
          { ordered: false }
        );
        await Trash.deleteMany({ _id: { $in: docs.map((doc) => doc._id) } });
      }
      res.json({ ok: true, restored: docs.length });
    } catch (error) {
      console.error(`[api] POST /api/trash/${collection}/restore failed`, error);
      res.status(500).json({ error: 'Failed to restore items' });
    }
  });

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    console.error('[api] Unhandled error', error);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

const PORT = process.env.PORT || 3000;

// Start listening straight away, so Render's health check gets an answer
// while the database connects (requests made meanwhile wait for it; the
// health check reports db: 'down' until then). The trading scanner starts a
// little later, once the deploy has settled.
const SCANNER_START_DELAY_MS = 2 * 60 * 1000;

if (require.main === module) {
  const app = createApp();
  const server = app.listen(PORT, () => {
    console.log(`[api] DiaryByte API listening on port ${PORT}`);
  });
  connectDatabase()
    .then(() => {
      setTimeout(() => engineService.startScanner(), SCANNER_START_DELAY_MS).unref();
      // Free Render instances sleep after 15 idle minutes, and the scanner with them.
      require('./keepAwake').startKeepAwake();
      // Buybacks and corporate actions: re-read every 3 hours, alert on new ones.
      require('./stockInfo').startStockInfoWatch();
      // Stock screener: hourly in market hours, once after the close.
      require('./screener').startScreenerWatch();
    })
    .catch((error) => {
      console.error('[api] Failed to start', error);
      process.exit(1);
    });
  // Render stops the old instance with SIGTERM on each deploy: finish
  // requests in flight, then exit.
  process.on('SIGTERM', () => {
    console.log('[api] SIGTERM: shutting down');
    server.close(() => mongoose.disconnect().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10000).unref();
  });
}

module.exports = { createApp };
