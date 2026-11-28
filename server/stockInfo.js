// Stock info & news: upcoming corporate actions (buybacks above all, plus
// dividends, bonus, splits, rights, demergers) and news for your stocks, so
// a record date doesn't slip by. All free sources, read in parallel, each
// failing softly:
//   NSE corporate actions (the JSON its page loads),
//   BSE corporate actions (its public API),
//   a buyback table (Chittorgarh: price, size, tender dates; STOCKINFO_BUYBACK_URLS),
//   Google News search feeds (your stocks, and "buyback" announcements that
//   come before a record date is even fixed).
// Results are cached in "ipocache" (stockinfo:*). New buybacks and new
// actions in your stocks can be sent to your phone (ntfy).

const { getModel } = require('./models');
const { shared } = require('./ipoFeed');
const { _test: ipoTest } = require('./ai/ipo');

const { UA, nseJson, parseDate, pick, rowsOf, num, htmlText } = shared;
const parseRss = ipoTest.parseRss;
const TIMEOUT_MS = 12000;
const AHEAD_DAYS = 90;
const ACTIONS_TTL_MS = 2 * 3600 * 1000;
const NEWS_TTL_MS = 45 * 60 * 1000;
const DEFAULT_BUYBACK_URLS = ['https://www.chittorgarh.com/report/latest-buyback-issues-in-india/80/'];

const istDate = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const addDays = (key, n) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const ddmmyyyy = (key) => `${key.slice(8)}-${key.slice(5, 7)}-${key.slice(0, 4)}`;
const yyyymmdd = (key) => key.replace(/-/g, '');

/** What kind of action a subject / purpose line is, and the amount or ratio in it. */
function classify(subject) {
  const s = String(subject || '');
  const amount = num((s.match(/(?:rs\.?|inr|₹)[\s-]*([\d,.]+)/i) || [])[1]);
  const ratio = (s.match(/(\d+)\s*:\s*(\d+)/) || [])[0] || null;
  let type = 'other';
  if (/buy\s*-?\s*back/i.test(s)) type = 'buyback';
  else if (/open offer|takeover/i.test(s)) type = 'openoffer';
  else if (/delist/i.test(s)) type = 'delisting';
  else if (/dividend/i.test(s)) type = 'dividend';
  else if (/bonus/i.test(s)) type = 'bonus';
  else if (/consolidat|reverse split/i.test(s)) type = 'consolidation';
  else if (/split|sub-?division/i.test(s)) type = 'split';
  else if (/rights/i.test(s)) type = 'rights';
  else if (/demerger|amalgamation|merger|scheme of arrangement|spin-?off/i.test(s)) type = 'restructure';
  else if (/reduction of (?:share )?capital|capital reduction/i.test(s)) type = 'reduction';
  else if (/\b(?:agm|egm)\b|general meeting|postal ballot/i.test(s)) type = 'meeting';
  else if (/financial results|quarterly results|\bresults\b/i.test(s)) type = 'results';
  else if (/fund ?rais|qip|preferential|warrants|ncd|debentures/i.test(s)) type = 'fundraise';
  return { type, amount: amount > 0 ? amount : null, ratio };
}

/**
 * The last day to buy and still be on the record date's register: with T+1
 * settlement, the trading day before the record date (weekends skipped;
 * exchange holidays aren't known).
 */
function lastBuyDay(recordDate) {
  if (!recordDate) return null;
  let d = addDays(recordDate, -1);
  for (let i = 0; i < 5; i += 1) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) return d;
    d = addDays(d, -1);
  }
  return d;
}

const normName = (n) =>
  String(n || '')
    .toLowerCase()
    .replace(/\b(limited|ltd|the|india|co|company|corporation|corp|inc)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function fromNseRow(r) {
  const company = String(pick(r, ['comp', 'companyName', 'company', /comp/i]) || '').trim();
  const subject = String(pick(r, ['subject', 'purpose', /subject|purpose/i]) || '').trim();
  if (!company || !subject) return null;
  const c = classify(subject);
  return {
    symbol: String(pick(r, ['symbol']) || '').trim() || null,
    company,
    subject,
    ...c,
    exDate: parseDate(pick(r, ['exDate', /ex.?date/i])),
    recordDate: parseDate(pick(r, ['recDate', 'recordDate', /rec.*date|record/i])),
    source: 'NSE',
  };
}

/** NSE board meetings: "to consider buyback / bonus / dividend / results" comes days before a record date. */
function fromNseMeeting(r) {
  const company = String(pick(r, ['sm_name', 'companyName', 'comp', /name/i]) || '').trim();
  const purpose = String(pick(r, ['bm_purpose', 'purpose', /purpose/i]) || '').trim();
  const desc = String(pick(r, ['bm_desc', /desc/i]) || '').trim();
  if (!company || !purpose) return null;
  const c = classify(`${purpose} ${desc}`);
  return {
    symbol: String(pick(r, ['bm_symbol', 'symbol', /symbol/i]) || '').trim() || null,
    company,
    subject: `Board meeting: ${purpose}`,
    ...c,
    amount: null,
    stage: 'board',
    meetingDate: parseDate(pick(r, ['bm_date', /date/i])),
    exDate: null,
    recordDate: null,
    source: 'NSE meetings',
  };
}

function fromBseRow(r) {
  const company = String(pick(r, ['long_name', 'LONG_NAME', 'scrip_name', 'short_name', /long_?name|scrip_?name/i]) || '').trim();
  const subject = String(pick(r, ['Purpose', 'purpose', /purpose/i]) || '').trim();
  if (!company || !subject) return null;
  const c = classify(subject);
  return {
    symbol: null,
    bseCode: String(pick(r, ['scrip_code', 'SCRIP_CODE', /scrip_?code/i]) || '') || null,
    shortName: String(pick(r, ['short_name', 'SHORT_NAME']) || '') || null,
    company,
    subject,
    ...c,
    exDate: parseDate(pick(r, ['Ex_date', 'ex_date', 'exdate', /ex_?date/i])),
    recordDate: parseDate(pick(r, ['RD_Date', 'Record_Date', 'rd_date', /rd_?date|record/i])),
    source: 'BSE',
  };
}

/** Buyback rows from an HTML table found by its headings (company, record date, price, size, method, dates). */
function parseBuybackTables(html) {
  const out = [];
  const tables = String(html || '').match(/<table[\s\S]*?<\/table>/gi) || [];
  tables.forEach((table) => {
    const rows = (table.match(/<tr[\s\S]*?<\/tr>/gi) || []).map((tr) => (tr.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) || []).map(htmlText));
    const hi = rows.findIndex((cells) => cells.some((c) => /record/i.test(c)) || cells.some((c) => /buy\s*-?back/i.test(c) && /price/i.test(c)));
    if (hi < 0) return;
    const head = rows[hi].map((c) => c.toLowerCase());
    const col = (re, not) => head.findIndex((c) => re.test(c) && !(not && not.test(c)));
    let ci = col(/company|issuer|name/);
    if (ci < 0) ci = 0;
    const rec = col(/record/);
    const price = col(/price/);
    const size = col(/size|amount/);
    const method = col(/type|method|route/);
    const open = col(/open|start/);
    const close = col(/close|end/);
    rows.slice(hi + 1).forEach((cells) => {
      const company = String(cells[ci] || '').replace(/\bbuy\s*-?back\b.*$/i, '').trim();
      if (!company || company.length < 2) return;
      out.push({
        symbol: null,
        company,
        subject: 'Buyback',
        type: 'buyback',
        amount: price >= 0 ? num(cells[price]) : null,
        ratio: null,
        sizeCr: size >= 0 ? num(cells[size]) : null,
        method: method >= 0 ? cells[method] || null : null,
        openDate: open >= 0 ? parseDate(cells[open]) : null,
        closeDate: close >= 0 ? parseDate(cells[close]) : null,
        exDate: null,
        recordDate: rec >= 0 ? parseDate(cells[rec]) : null,
        source: 'Chittorgarh',
      });
    });
  });
  return out;
}

async function getText(url, fetchImpl, headers = {}) {
  const res = await fetchImpl(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
  return res.text();
}

/** Merge rows describing the same action (same company / symbol, type and record date). */
function mergeActions(rows) {
  const byKey = new Map();
  rows.forEach((r) => {
    if (!r) return;
    const who = r.symbol ? r.symbol.toUpperCase() : normName(r.company);
    const key = `${who}|${r.type}|${r.stage || ''}|${r.recordDate || r.exDate || r.meetingDate || ''}`;
    const old =
      byKey.get(key) ||
      [...byKey.values()].find((x) => x.type === r.type && (x.stage || '') === (r.stage || '') && normName(x.company) === normName(r.company) && (x.recordDate || '') === (r.recordDate || ''));
    if (!old) {
      byKey.set(key, { ...r, sources: [r.source] });
      return;
    }
    Object.entries(r).forEach(([k, v]) => {
      if (v != null && v !== '' && (old[k] == null || old[k] === '')) old[k] = v;
    });
    // "Tata Consultancy Services Ltd" reads better than BSE's "TATA CONSULTANCY SERVICES LTD.".
    if (old.company === old.company.toUpperCase() && r.company !== r.company.toUpperCase()) old.company = r.company;
    if (!old.sources.includes(r.source)) old.sources.push(r.source);
  });
  return [...byKey.values()].map((a) => ({
    ...a,
    id: `${a.symbol || normName(a.company).replace(/ /g, '-')}:${a.type}${a.stage ? `:${a.stage}` : ''}:${a.recordDate || a.exDate || a.meetingDate || 'tbd'}`,
    lastBuyDay: lastBuyDay(a.recordDate || a.exDate),
  }));
}

/** Upcoming corporate actions from every source: { actions, sources: { NSE, BSE, Chittorgarh } }. */
async function fetchActions({ fetchImpl = globalThis.fetch, today = istDate(), buybackUrls } = {}) {
  const until = addDays(today, AHEAD_DAYS);
  const status = {};
  const tryIt = async (name, fn) => {
    try {
      const rows = await fn();
      status[name] = { ok: true, count: rows.length };
      return rows;
    } catch (e) {
      status[name] = { ok: false, error: e.message };
      return [];
    }
  };
  const urls = buybackUrls || (process.env.STOCKINFO_BUYBACK_URLS ? process.env.STOCKINFO_BUYBACK_URLS.split(',').map((u) => u.trim()).filter(Boolean) : DEFAULT_BUYBACK_URLS);
  const [nse, bse, table, meetings] = await Promise.all([
    tryIt('NSE', async () => rowsOf(await nseJson(`/api/corporates-corporateActions?index=equities&from_date=${ddmmyyyy(today)}&to_date=${ddmmyyyy(until)}`, fetchImpl)).map(fromNseRow).filter(Boolean)),
    tryIt('BSE', async () => {
      const url = `https://api.bseindia.com/BseIndiaAPI/api/DefaultData/w?Fdate=${yyyymmdd(today)}&Purposecode=&TDate=${yyyymmdd(until)}&ddlcategorys=E&ddlindustrys=&scripcode=&segment=0&strSearch=S`;
      const body = JSON.parse(await getText(url, fetchImpl, { Accept: 'application/json', Referer: 'https://www.bseindia.com/', Origin: 'https://www.bseindia.com' }));
      return rowsOf(body).map(fromBseRow).filter(Boolean);
    }),
    tryIt('Chittorgarh', async () => {
      for (const url of urls) {
        const rows = parseBuybackTables(await getText(url, fetchImpl, { Accept: 'text/html' }));
        if (rows.length) return rows;
      }
      return [];
    }),
    tryIt('NSE meetings', async () =>
      rowsOf(await nseJson(`/api/corporate-board-meetings?index=equities&from_date=${ddmmyyyy(today)}&to_date=${ddmmyyyy(addDays(today, 30))}`, fetchImpl))
        .map(fromNseMeeting)
        .filter(Boolean)
    ),
  ]);
  const actions = mergeActions([...nse, ...bse, ...table, ...meetings])
    // Upcoming only (record / ex date today or later, or not fixed yet for buybacks).
    .filter((a) => {
      const d = a.recordDate || a.exDate || a.closeDate || a.meetingDate;
      return d ? d >= today : a.type === 'buyback';
    })
    .sort((a, b) => String(a.recordDate || a.exDate || a.meetingDate || '9').localeCompare(String(b.recordDate || b.exDate || b.meetingDate || '9')));
  return { actions, sources: status };
}

// ---------------- news ----------------

const TAGS = [
  ['buyback', /buy\s*-?\s*back/i],
  ['dividend', /dividend/i],
  ['bonus', /bonus/i],
  ['split', /\bsplit\b|sub-?division/i],
  ['results', /\bq[1-4]\b|results|profit|revenue|earnings/i],
  ['order', /order (?:win|worth|from)|bags|wins .* order|contract/i],
  ['rating', /upgrade|downgrade|target price|rating/i],
];
const tagsOf = (title) => TAGS.filter(([, re]) => re.test(title)).map(([t]) => t);

async function googleNews(query, fetchImpl, max = 4) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-IN&gl=IN&ceid=IN:en`;
  const xml = await getText(url, fetchImpl, { Accept: 'application/rss+xml' });
  return parseRss(xml)
    .sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')))
    .slice(0, max)
    .map((n) => ({ ...n, tags: tagsOf(n.title) }));
}

/** Your stocks: linked stocks in My Investments and the NSE watchlist. [{ symbol, name }] */
async function myStocks() {
  const out = new Map();
  const inv = await getModel('investments').find({}).lean().catch(() => []);
  inv
    .filter((i) => i.category === 'Stocks' && i.market !== 'US' && (i.symbol || i.name))
    .forEach((i) => {
      const symbol = i.symbol ? i.symbol.toUpperCase() : null;
      out.set(symbol || `name:${normName(i.name)}`, { symbol, name: i.name || symbol, held: true });
    });
  const cfgs = await getModel('tradingconfig').find({}).lean().catch(() => []);
  cfgs
    .filter((d) => d.market !== 'US')
    .forEach((d) => (d.watchlist || []).forEach((s) => !out.has(String(s).toUpperCase()) && out.set(String(s).toUpperCase(), { symbol: String(s).toUpperCase(), name: String(s).replace(/\.(NS|BO)$/i, ''), held: false })));
  return [...out.values()].slice(0, 25);
}

const bare = (s) => String(s || '').replace(/\.(NS|BO)$/i, '').toUpperCase();

/** Does an action belong to one of your stocks (by symbol, or by name)? */
function mineFor(action, stocks) {
  return stocks.find((s) => (action.symbol && bare(action.symbol) === bare(s.symbol)) || (action.shortName && bare(action.shortName) === bare(s.symbol)) || normName(action.company) === normName(s.name)) || null;
}

async function fetchNews(stocks, { fetchImpl = globalThis.fetch } = {}) {
  const items = [];
  // Buyback announcements, market-wide: often days before a record date.
  try {
    (await googleNews('buyback record date India shares', fetchImpl, 8)).forEach((n) => items.push({ ...n, symbol: null, topic: 'Buyback announcements' }));
  } catch (_e) {
    // the rest still comes
  }
  for (const s of stocks.slice(0, 15)) {
    try {
      (await googleNews(`"${s.name}" share`, fetchImpl, 3)).forEach((n) => items.push({ ...n, symbol: s.symbol, topic: s.name }));
    } catch (_e) {
      // skip this stock
    }
  }
  const seen = new Set();
  return items.filter((n) => !seen.has(n.url) && seen.add(n.url));
}

// ---------------- cache, alerts ----------------

const cacheGet = (id) => getModel('ipocache').findOne({ id }).lean().catch(() => null);
const cacheSet = (id, data) => getModel('ipocache').updateOne({ id }, { $set: { id, data, fetchedAt: new Date().toISOString(), loggedAt: new Date() } }, { upsert: true }).catch(() => {});

const inflight = new Map();
const once = (key, fn) => {
  if (!inflight.has(key)) inflight.set(key, fn().finally(() => inflight.delete(key)));
  return inflight.get(key);
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (k) => (k ? `${Number(k.slice(8))} ${MONTHS[Number(k.slice(5, 7)) - 1]}` : 'not fixed yet');

/** Phone alerts (ntfy) for buybacks and for actions in your stocks that weren't seen before. */
async function alertNew(actions, stocks, seenBefore) {
  if (!seenBefore) return; // the first run only records what exists
  // Buybacks (proposed or fixed) always; your stocks for anything but routine results / AGMs.
  const fresh = actions.filter((a) => !seenBefore.includes(a.id) && (a.type === 'buyback' || a.type === 'openoffer' || (a.mine && !['results', 'meeting', 'other'].includes(a.type))));
  if (!fresh.length) return;
  try {
    const { getConfig } = require('./engine/service');
    const { sendAlert } = require('./engine/alerts');
    const cfg = await getConfig('NSE');
    if (!cfg.alertsOn || !cfg.alertCorp) return;
    for (const a of fresh.slice(0, 5)) {
      await sendAlert(cfg.alertTopic, {
        title: `${a.type === 'buyback' ? (a.stage === 'board' ? '🔁 Buyback proposed' : '🔁 Buyback') : '📣 Corporate action'}: ${a.company}${a.mine ? ' (yours)' : ''}`,
        body: [
          a.subject,
          a.amount && a.type === 'buyback' ? `Price ₹${a.amount}` : null,
          a.stage === 'board'
            ? `Board meets ${short(a.meetingDate)}; record date comes later`
            : `Record date ${short(a.recordDate)}${a.lastBuyDay ? ` · buy by ${short(a.lastBuyDay)}` : ''}`,
        ]
          .filter(Boolean)
          .join('\n'),
        tags: ['bell'],
        priority: a.type === 'buyback' ? 4 : 3,
        click: 'diarybyte://stock-info',
      });
    }
  } catch (e) {
    console.warn('[stockinfo] alert failed', e.message);
  }
}

/** Re-read every source and store the result. */
function refreshAll() {
  return once('refresh', async () => {
    const stocks = await myStocks();
    const before = await cacheGet('stockinfo:actions');
    const { actions, sources } = await fetchActions();
    actions.forEach((a) => {
      const m = mineFor(a, stocks);
      a.mine = !!m;
      if (m && !a.symbol) a.symbol = m.symbol;
    });
    // Market price for buybacks with a known NSE symbol: is the buyback price a premium?
    try {
      const syms = [...new Set(actions.filter((a) => a.type === 'buyback' && a.symbol).map((a) => `${bare(a.symbol)}.NS`))].slice(0, 15);
      if (syms.length) {
        const { quotes } = await require('./quotes').getQuotes(syms);
        actions.forEach((a) => {
          const q = a.symbol && quotes[`${bare(a.symbol)}.NS`];
          if (a.type === 'buyback' && q?.price) {
            a.price = q.price;
            if (a.amount) a.premiumPct = Math.round(((a.amount - q.price) / q.price) * 1000) / 10;
          }
        });
      }
    } catch (e) {
      console.warn('[stockinfo] prices failed', e.message);
    }
    // Keep what a source gave last time if it failed now (an empty answer isn't news).
    const kept = actions.length || !before?.data?.actions ? actions : before.data.actions;
    await cacheSet('stockinfo:actions', { actions: kept, sources, seen: [...new Set([...(before?.data?.seen || []), ...kept.map((a) => a.id)])].slice(-1000) });
    await alertNew(kept, stocks, before?.data?.seen || null);
    const news = await fetchNews(stocks);
    if (news.length) await cacheSet('stockinfo:news', { news });
    return { actions: kept, sources, news };
  });
}

/**
 * { actions, news, stocks, sources, fetchedAt, newsAt, refreshing }. Saved
 * results come back at once; a refresh starts in the background when they
 * are older than 2 hours (news 45 minutes). `refresh` waits for it.
 */
async function stockInfo({ refresh = false } = {}) {
  let [a, n] = await Promise.all([cacheGet('stockinfo:actions'), cacheGet('stockinfo:news')]);
  const stale = !a || Date.now() - Date.parse(a.fetchedAt) > ACTIONS_TTL_MS || !n || Date.now() - Date.parse(n.fetchedAt) > NEWS_TTL_MS;
  let refreshing = inflight.has('refresh');
  if (refresh || !a) {
    await refreshAll().catch((e) => console.error('[stockinfo] refresh failed', e.message));
    [a, n] = await Promise.all([cacheGet('stockinfo:actions'), cacheGet('stockinfo:news')]);
    refreshing = false;
  } else if (stale && !refreshing) {
    refreshing = true;
    refreshAll().catch((e) => console.error('[stockinfo] background refresh failed', e.message));
  }
  const stocks = await myStocks();
  return {
    actions: a?.data?.actions || [],
    sources: a?.data?.sources || {},
    news: n?.data?.news || [],
    stocks,
    fetchedAt: a?.fetchedAt || null,
    newsAt: n?.fetchedAt || null,
    refreshing,
  };
}

/** Background refresh every 3 hours (alerts for new buybacks even with the app closed). */
function startStockInfoWatch(every = 3 * 3600 * 1000) {
  const tick = () => refreshAll().catch((e) => console.error('[stockinfo] scheduled refresh failed', e.message));
  setTimeout(tick, 5 * 60 * 1000).unref();
  setInterval(tick, every).unref();
}

module.exports = { stockInfo, startStockInfoWatch, _test: { classify, lastBuyDay, fromNseRow, fromNseMeeting, fromBseRow, parseBuybackTables, mergeActions, mineFor, tagsOf, fetchActions } };
