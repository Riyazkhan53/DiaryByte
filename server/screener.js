// Stock screener: works out breakout / volume / price / technical figures
// for a universe of NSE stocks from a year of daily candles (Yahoo), plus
// fundamentals (Yahoo quoteSummary, once a day, best effort). Runs on a
// schedule (hourly in market hours, once after the close) and on demand;
// the app filters the saved rows with the shared screens (src/engine/screener.js).

const { getModel } = require('./models');
const { getDailyHistory } = require('./quotes');
const { shared } = require('./ipoFeed');

const { UA, nseJson } = shared;
const engine = () => import('../src/engine/screener.js');
const CONCURRENCY = 4;
const PRICES_TTL_MS = 60 * 60 * 1000;
const FUND_TTL_MS = 20 * 3600 * 1000;
const MAX_UNIVERSE = 220;

// Nifty 100 (fallback when the NSE index list can't be read).
const NIFTY100 = [
  'ADANIENT', 'ADANIPORTS', 'APOLLOHOSP', 'ASIANPAINT', 'AXISBANK', 'BAJAJ-AUTO', 'BAJFINANCE', 'BAJAJFINSV', 'BEL', 'BHARTIARTL',
  'BPCL', 'BRITANNIA', 'CIPLA', 'COALINDIA', 'DRREDDY', 'EICHERMOT', 'GRASIM', 'HCLTECH', 'HDFCBANK', 'HDFCLIFE',
  'HEROMOTOCO', 'HINDALCO', 'HINDUNILVR', 'ICICIBANK', 'INDUSINDBK', 'INFY', 'ITC', 'JSWSTEEL', 'KOTAKBANK', 'LT',
  'M&M', 'MARUTI', 'NESTLEIND', 'NTPC', 'ONGC', 'POWERGRID', 'RELIANCE', 'SBILIFE', 'SBIN', 'SHRIRAMFIN',
  'SUNPHARMA', 'TATACONSUM', 'TATAMOTORS', 'TATASTEEL', 'TCS', 'TECHM', 'TITAN', 'TRENT', 'ULTRACEMCO', 'WIPRO',
  'ABB', 'ADANIGREEN', 'ADANIPOWER', 'AMBUJACEM', 'BANKBARODA', 'BOSCHLTD', 'CANBK', 'CHOLAFIN', 'DABUR', 'DIVISLAB',
  'DLF', 'DMART', 'GAIL', 'GODREJCP', 'HAVELLS', 'HAL', 'ICICIGI', 'ICICIPRULI', 'INDIGO', 'IOC',
  'IRFC', 'JINDALSTEL', 'JIOFIN', 'LICI', 'LODHA', 'LTIM', 'NAUKRI', 'PIDILITIND', 'PFC', 'PNB',
  'RECLTD', 'SIEMENS', 'SHREECEM', 'TATAPOWER', 'TORNTPHARM', 'TVSMOTOR', 'UNITDSPR', 'VBL', 'VEDL', 'ZYDUSLIFE',
  'BAJAJHLDNG', 'CGPOWER', 'HYUNDAI', 'IRCTC', 'MOTHERSON', 'NHPC', 'POLYCAB', 'SWIGGY', 'ZOMATO', 'COLPAL',
];

const istParts = (now = Date.now()) => {
  const d = new Date(now + 330 * 60000);
  return { date: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes(), weekday: d.getUTCDay() };
};
const marketOpenAt = (now) => {
  const p = istParts(now);
  return p.weekday > 0 && p.weekday < 6 && p.minutes >= 9 * 60 + 15 && p.minutes <= 15 * 60 + 45;
};

const cacheGet = (id) => getModel('ipocache').findOne({ id }).lean().catch(() => null);
const cacheSet = (id, data) => getModel('ipocache').updateOne({ id }, { $set: { id, data, fetchedAt: new Date().toISOString(), loggedAt: new Date() } }, { upsert: true }).catch(() => {});

/** NSE symbols to scan: the Nifty 200 (or the built-in Nifty 100), your watchlist and holdings. [{ symbol, mine }] */
async function universe(fetchImpl = globalThis.fetch) {
  const out = new Map();
  let source = 'Nifty 100 (built in)';
  try {
    const body = await nseJson(`/api/equity-stockIndices?index=${encodeURIComponent('NIFTY 200')}`, fetchImpl);
    const list = (body?.data || []).map((r) => String(r.symbol || '').trim()).filter((s) => s && !/^NIFTY/.test(s));
    if (list.length > 100) {
      list.forEach((s) => out.set(s, { symbol: s, mine: false }));
      source = 'Nifty 200 (NSE)';
    }
  } catch (_e) {
    // the built-in list below
  }
  if (!out.size) NIFTY100.forEach((s) => out.set(s, { symbol: s, mine: false }));
  const bare = (s) => String(s || '').replace(/\.(NS|BO)$/i, '').toUpperCase();
  const inv = await getModel('investments').find({}).lean().catch(() => []);
  inv.filter((i) => i.category === 'Stocks' && i.symbol && i.market !== 'US' && /\.NS$/i.test(i.symbol)).forEach((i) => out.set(bare(i.symbol), { symbol: bare(i.symbol), mine: true }));
  const cfgs = await getModel('tradingconfig').find({}).lean().catch(() => []);
  cfgs.filter((d) => d.market !== 'US').forEach((d) => (d.watchlist || []).forEach((s) => /\.NS$/i.test(s) && out.set(bare(s), { ...(out.get(bare(s)) || {}), symbol: bare(s), mine: out.get(bare(s))?.mine || false, watch: true })));
  return { list: [...out.values()].slice(0, MAX_UNIVERSE), source };
}

// ---------------- fundamentals (Yahoo, best effort) ----------------

async function yahooSession(fetchImpl) {
  const r1 = await fetchImpl('https://fc.yahoo.com/', { headers: { 'User-Agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(10000) }).catch(() => null);
  const cookie = (r1?.headers?.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  const r2 = await fetchImpl('https://query1.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': UA, Cookie: cookie }, signal: AbortSignal.timeout(10000) });
  const crumb = (await r2.text()).trim();
  if (!r2.ok || !crumb || crumb.length > 40 || /[<{ ]/.test(crumb)) throw new Error(`Yahoo crumb refused (${r2.status})`);
  return { cookie, crumb };
}

const raw = (o) => (o && typeof o === 'object' ? o.raw ?? null : Number.isFinite(o) ? o : null);
const r1 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);

/** Fundamentals from a quoteSummary result: pe, pb, roe %, growth %, debtToEquity, margin %, dividend yield %, market cap (₹ Cr). */
function parseFundamentals(result) {
  const f = result?.financialData || {};
  const k = result?.defaultKeyStatistics || {};
  const s = result?.summaryDetail || {};
  const pc = (v) => (raw(v) == null ? null : r1(raw(v) * 100));
  return {
    pe: r1(raw(s.trailingPE)),
    pb: r1(raw(k.priceToBook)),
    roe: pc(f.returnOnEquity),
    revenueGrowth: pc(f.revenueGrowth),
    earningsGrowth: pc(f.earningsGrowth),
    debtToEquity: r1(raw(f.debtToEquity)),
    profitMargin: pc(f.profitMargins),
    dividendYield: pc(s.dividendYield),
    marketCapCr: raw(s.marketCap) ? Math.round(raw(s.marketCap) / 1e7) : null,
  };
}

async function fetchFundamentals(symbols, fetchImpl = globalThis.fetch) {
  const { cookie, crumb } = await yahooSession(fetchImpl);
  const out = {};
  await pool(symbols, async (sym) => {
    const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(`${sym}.NS`)}?modules=financialData,defaultKeyStatistics,summaryDetail&crumb=${encodeURIComponent(crumb)}`;
    const res = await fetchImpl(url, { headers: { 'User-Agent': UA, Cookie: cookie, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return;
    const result = (await res.json())?.quoteSummary?.result?.[0];
    if (result) out[sym] = parseFundamentals(result);
  });
  return out;
}

/** Run `fn` over `items`, a few at a time; failures are skipped. */
async function pool(items, fn, n = CONCURRENCY) {
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const item = items[i];
      i += 1;
      await fn(item).catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

// ---------------- scan ----------------

let running = null;

/** Re-read every stock in the universe and save the rows. */
function refreshScreener({ fetchImpl = globalThis.fetch, historyFn = getDailyHistory } = {}) {
  if (running) return running;
  running = (async () => {
    const { screenerMetrics } = await engine();
    const { list, source } = await universe(fetchImpl);
    const rows = [];
    let failed = 0;
    await pool(list, async (u) => {
      try {
        const h = await historyFn(`${u.symbol}.NS`, '1y');
        const m = screenerMetrics(h.candles);
        if (m) rows.push({ symbol: u.symbol, name: h.name || u.symbol, mine: !!u.mine, watch: !!u.watch, ...m });
        else failed += 1;
      } catch (_e) {
        failed += 1;
      }
    });
    // Fundamentals: kept a day.
    const prevFund = await cacheGet('screener:fund');
    let fund = prevFund?.data?.bySymbol || {};
    let fundStatus = prevFund ? { ok: true, at: prevFund.fetchedAt, count: Object.keys(fund).length } : { ok: false, error: 'Not read yet' };
    if (!prevFund || Date.now() - Date.parse(prevFund.fetchedAt) > FUND_TTL_MS) {
      try {
        const fresh = await fetchFundamentals(rows.map((r) => r.symbol), fetchImpl);
        if (Object.keys(fresh).length) {
          fund = { ...fund, ...fresh };
          await cacheSet('screener:fund', { bySymbol: fund });
          fundStatus = { ok: true, at: new Date().toISOString(), count: Object.keys(fresh).length };
        } else fundStatus = { ok: false, error: 'No fundamentals returned', count: Object.keys(fund).length };
      } catch (e) {
        fundStatus = { ok: false, error: e.message, count: Object.keys(fund).length };
      }
    }
    const merged = rows.map((r) => ({ ...r, ...(fund[r.symbol] || {}) })).sort((a, b) => a.symbol.localeCompare(b.symbol));
    if (merged.length) await cacheSet('screener:data', { rows: merged, universe: source, scanned: list.length, failed, fundamentals: fundStatus });
    console.log(`[screener] ${merged.length}/${list.length} stocks scanned (${source}); fundamentals ${fundStatus.ok ? 'ok' : fundStatus.error}`);
    return merged.length;
  })().finally(() => {
    running = null;
  });
  return running;
}

/** { rows, universe, scanned, failed, fundamentals, fetchedAt, refreshing }. A stale or `refresh` read starts a scan in the background. */
async function screenerData({ refresh = false } = {}) {
  const saved = await cacheGet('screener:data');
  const stale = !saved || Date.now() - Date.parse(saved.fetchedAt) > (marketOpenAt(Date.now()) ? PRICES_TTL_MS : 6 * PRICES_TTL_MS);
  if ((refresh || stale) && !running) refreshScreener().catch((e) => console.error('[screener] scan failed', e.message));
  return { ...(saved?.data || { rows: [] }), fetchedAt: saved?.fetchedAt || null, refreshing: !!running };
}

/** Scan hourly in market hours and once after the close (3:40 PM IST). */
function startScreenerWatch() {
  const tick = async () => {
    const saved = await cacheGet('screener:data');
    const age = saved ? Date.now() - Date.parse(saved.fetchedAt) : Infinity;
    const p = istParts();
    const afterClose = p.weekday > 0 && p.weekday < 6 && p.minutes >= 15 * 60 + 40 && (!saved || istParts(Date.parse(saved.fetchedAt)).date !== p.date || istParts(Date.parse(saved.fetchedAt)).minutes < 15 * 60 + 35);
    if (!saved || (marketOpenAt(Date.now()) && age > PRICES_TTL_MS) || afterClose) refreshScreener().catch((e) => console.error('[screener] scheduled scan failed', e.message));
  };
  setTimeout(tick, 4 * 60 * 1000).unref();
  setInterval(tick, 15 * 60 * 1000).unref();
}

module.exports = { screenerData, refreshScreener, startScreenerWatch, _test: { parseFundamentals, universe, NIFTY100, marketOpenAt } };
