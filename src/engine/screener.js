// Stock screener: figures from about a year of daily candles (oldest first)
// plus optional fundamentals, and the ready-made screens that filter on them.
// Shared by the server (which works the figures out) and the app (which
// filters and sorts).

import { emaSeries, rsi } from './indicators.js';

const round = (n, d = 2) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
const pct = (a, b) => (a > 0 && b > 0 ? ((a - b) / b) * 100 : null);
const avg = (list) => (list.length ? list.reduce((s, v) => s + v, 0) / list.length : null);

/** Did series `a` cross above `b` within the last `within` bars? */
function crossedAbove(a, b, within) {
  const n = Math.min(a.length, b.length);
  for (let i = n - within; i < n; i += 1) {
    if (i < 1 || a[i] == null || b[i] == null || a[i - 1] == null || b[i - 1] == null) continue;
    if (a[i - 1] <= b[i - 1] && a[i] > b[i]) return true;
  }
  return false;
}

/**
 * Screener figures for one stock from daily candles, or null with too little
 * history: { price, chg1d, chg5d, chg1m, chg3m, chg1y, high52, low52,
 * fromHigh, fromLow, volume, avgVol20, volRatio, volRising, rsi, ema20, ema50,
 * ema200, aboveEma20, aboveEma50, aboveEma200, emaCross, goldenCross,
 * deathCross, macdCross, breakout20, breakdown20, newHigh52, gapPct, atrPct,
 * rangeTight }. Percentages are plain numbers (5 = 5%).
 */
export function screenerMetrics(candles) {
  const c = (candles || []).filter((x) => x && x.close > 0);
  if (c.length < 30) return null;
  const closes = c.map((x) => x.close);
  const last = c[c.length - 1];
  const prev = c[c.length - 2];
  const back = (n) => (c.length > n ? c[c.length - 1 - n].close : null);
  const year = c.slice(-250);
  const high52 = Math.max(...year.map((x) => x.high || x.close));
  const low52 = Math.min(...year.map((x) => x.low || x.close));
  const prior20 = c.slice(-21, -1);
  const vols = c.map((x) => x.volume || 0);
  const avgVol20 = avg(vols.slice(-21, -1));
  const e20 = emaSeries(closes, 20);
  const e50 = emaSeries(closes, 50);
  const e200 = emaSeries(closes, 200);
  const at = (s) => (s.length ? s[s.length - 1] : null);
  // MACD line and signal series, for a fresh cross.
  const f12 = emaSeries(closes, 12);
  const s26 = emaSeries(closes, 26);
  const line = closes.map((_, i) => (f12[i] != null && s26[i] != null ? f12[i] - s26[i] : null));
  const firstLine = line.findIndex((v) => v != null);
  const sig = firstLine >= 0 ? emaSeries(line.slice(firstLine), 9) : [];
  const signalFull = [...new Array(Math.max(0, firstLine)).fill(null), ...sig];
  // True range, last 14 days.
  const trs = c.slice(-15).map((x, i, arr) => (i === 0 ? null : Math.max(x.high - x.low, Math.abs(x.high - arr[i - 1].close), Math.abs(x.low - arr[i - 1].close)))).filter((v) => v != null);
  const last7 = c.slice(-7).map((x) => x.high - x.low);
  return {
    price: round(last.close),
    chg1d: round(pct(last.close, prev.close)),
    chg5d: round(pct(last.close, back(5))),
    chg1m: round(pct(last.close, back(21))),
    chg3m: round(pct(last.close, back(63))),
    chg1y: round(pct(last.close, back(249))),
    high52: round(high52),
    low52: round(low52),
    fromHigh: round(pct(last.close, high52)),
    fromLow: round(pct(last.close, low52)),
    volume: last.volume || 0,
    avgVol20: avgVol20 ? Math.round(avgVol20) : null,
    volRatio: avgVol20 ? round((last.volume || 0) / avgVol20) : null,
    volRising: vols.length > 3 && vols[vols.length - 1] > vols[vols.length - 2] && vols[vols.length - 2] > vols[vols.length - 3] && closes[closes.length - 1] > closes[closes.length - 3],
    rsi: round(rsi(closes, 14), 1),
    ema20: round(at(e20)),
    ema50: round(at(e50)),
    ema200: round(at(e200)),
    aboveEma20: at(e20) != null && last.close > at(e20),
    aboveEma50: at(e50) != null && last.close > at(e50),
    aboveEma200: at(e200) != null && last.close > at(e200),
    emaCross: crossedAbove(e20, e50, 5),
    goldenCross: crossedAbove(e50, e200, 10),
    deathCross: crossedAbove(e200, e50, 10),
    macdCross: crossedAbove(line, signalFull, 3),
    breakout20: prior20.length === 20 && last.close > Math.max(...prior20.map((x) => x.high || x.close)),
    breakdown20: prior20.length === 20 && last.close < Math.min(...prior20.map((x) => x.low || x.close)),
    // Made a new 52-week high today, or closed within 1% of it.
    newHigh52: (last.high || last.close) >= Math.max(...year.slice(0, -1).map((x) => x.high || x.close)) || last.close >= high52 * 0.99,
    gapPct: round(pct(last.open, prev.close)),
    atrPct: trs.length ? round((avg(trs) / last.close) * 100) : null,
    // Narrowest daily range of the last 7 (NR7): a squeeze before a move.
    rangeTight: last7.length === 7 && last7[6] <= Math.min(...last7.slice(0, 6)),
  };
}

// Fundamentals (when the server found them): pe, pb, roe (%), revenueGrowth (%),
// earningsGrowth (%), debtToEquity, profitMargin (%), dividendYield (%), marketCapCr.
const has = (v) => v != null && Number.isFinite(v);

/**
 * Ready-made screens: { key, group, label, desc, test(row), sort: [field,
 * 'asc'|'desc'], show: field shown next to each result }.
 */
export const SCREENS = [
  // Breakouts
  { key: 'breakout', group: 'breakouts', label: '20-day breakout + volume', desc: 'Closed above the last 20 days’ high on 1.5× normal volume', test: (r) => r.breakout20 && r.volRatio >= 1.5, sort: ['volRatio', 'desc'], show: 'volRatio' },
  { key: 'high52', group: 'breakouts', label: 'At 52-week high', desc: 'New 52-week high today, or within 1% of it', test: (r) => r.newHigh52, sort: ['chg1m', 'desc'], show: 'chg1m' },
  { key: 'nearHigh', group: 'breakouts', label: 'Near 52-week high', desc: 'Within 5% of the year’s high, in an uptrend', test: (r) => r.fromHigh >= -5 && r.aboveEma50, sort: ['fromHigh', 'desc'], show: 'fromHigh' },
  { key: 'squeeze', group: 'breakouts', label: 'Tight range (NR7)', desc: 'Narrowest day in a week above the 20-day average: often before a move', test: (r) => r.rangeTight && r.aboveEma20, sort: ['atrPct', 'asc'], show: 'atrPct' },
  { key: 'breakdown', group: 'breakouts', label: '20-day breakdown', desc: 'Closed below the last 20 days’ low', test: (r) => r.breakdown20, sort: ['chg1d', 'asc'], show: 'chg1d' },
  // Volume
  { key: 'volSpike', group: 'volume', label: 'Volume spike (2×)', desc: 'Today’s volume at least twice the 20-day average', test: (r) => r.volRatio >= 2, sort: ['volRatio', 'desc'], show: 'volRatio' },
  { key: 'volUp', group: 'volume', label: 'Price up on high volume', desc: 'Up 2%+ today on 1.5× volume: buyers stepping in', test: (r) => r.chg1d >= 2 && r.volRatio >= 1.5, sort: ['chg1d', 'desc'], show: 'chg1d' },
  { key: 'volDown', group: 'volume', label: 'Price down on high volume', desc: 'Down 2%+ today on 1.5× volume: sellers in control', test: (r) => r.chg1d <= -2 && r.volRatio >= 1.5, sort: ['chg1d', 'asc'], show: 'chg1d' },
  { key: 'volRising', group: 'volume', label: 'Volume rising 3 days', desc: 'Volume up three days running with the price', test: (r) => r.volRising, sort: ['volRatio', 'desc'], show: 'volRatio' },
  // Price movement
  { key: 'gainers', group: 'price', label: 'Top gainers today', desc: 'Up 3% or more today', test: (r) => r.chg1d >= 3, sort: ['chg1d', 'desc'], show: 'chg1d' },
  { key: 'losers', group: 'price', label: 'Top losers today', desc: 'Down 3% or more today', test: (r) => r.chg1d <= -3, sort: ['chg1d', 'asc'], show: 'chg1d' },
  { key: 'gapUp', group: 'price', label: 'Gap up', desc: 'Opened 2%+ above yesterday’s close', test: (r) => r.gapPct >= 2, sort: ['gapPct', 'desc'], show: 'gapPct' },
  { key: 'gapDown', group: 'price', label: 'Gap down', desc: 'Opened 2%+ below yesterday’s close', test: (r) => r.gapPct <= -2, sort: ['gapPct', 'asc'], show: 'gapPct' },
  { key: 'month10', group: 'price', label: 'Up 10%+ in a month', desc: 'Strong one-month momentum', test: (r) => r.chg1m >= 10, sort: ['chg1m', 'desc'], show: 'chg1m' },
  { key: 'fallen', group: 'price', label: 'Down 25%+ from high', desc: 'Far below the 52-week high: research why before buying the dip', test: (r) => r.fromHigh <= -25, sort: ['fromHigh', 'asc'], show: 'fromHigh' },
  // Technical
  { key: 'oversold', group: 'technical', label: 'RSI oversold (< 30)', desc: 'Sold off hard; may bounce, may keep falling', test: (r) => has(r.rsi) && r.rsi < 30, sort: ['rsi', 'asc'], show: 'rsi' },
  { key: 'overbought', group: 'technical', label: 'RSI overbought (> 70)', desc: 'Run up fast; momentum or due a pause', test: (r) => has(r.rsi) && r.rsi > 70, sort: ['rsi', 'desc'], show: 'rsi' },
  { key: 'uptrend', group: 'technical', label: 'Strong uptrend', desc: 'Above the 20, 50 and 200-day averages', test: (r) => r.aboveEma20 && r.aboveEma50 && r.aboveEma200, sort: ['chg3m', 'desc'], show: 'chg3m' },
  { key: 'goldenCross', group: 'technical', label: 'Golden cross', desc: '50-day average crossed above the 200-day in the last 2 weeks', test: (r) => r.goldenCross, sort: ['chg1m', 'desc'], show: 'chg1m' },
  { key: 'emaCross', group: 'technical', label: '20 / 50 EMA cross', desc: '20-day average crossed above the 50-day this week', test: (r) => r.emaCross, sort: ['chg5d', 'desc'], show: 'chg5d' },
  { key: 'macdCross', group: 'technical', label: 'MACD bullish cross', desc: 'MACD crossed above its signal in the last 3 days', test: (r) => r.macdCross, sort: ['chg5d', 'desc'], show: 'chg5d' },
  { key: 'deathCross', group: 'technical', label: 'Death cross', desc: '200-day average crossed above the 50-day: a downtrend warning', test: (r) => r.deathCross, sort: ['chg1m', 'asc'], show: 'chg1m' },
  // Financial performance (needs fundamentals)
  { key: 'valuePe', group: 'financial', label: 'Low P/E (< 15)', desc: 'Cheap on earnings (check why)', test: (r) => has(r.pe) && r.pe > 0 && r.pe < 15, sort: ['pe', 'asc'], show: 'pe' },
  { key: 'roe', group: 'financial', label: 'High ROE (> 20%)', desc: 'Earns a lot on shareholders’ money', test: (r) => has(r.roe) && r.roe > 20, sort: ['roe', 'desc'], show: 'roe' },
  { key: 'growth', group: 'financial', label: 'Profit growing (> 20%)', desc: 'Earnings up 20%+ on a year ago', test: (r) => has(r.earningsGrowth) && r.earningsGrowth > 20, sort: ['earningsGrowth', 'desc'], show: 'earningsGrowth' },
  { key: 'sales', group: 'financial', label: 'Sales growing (> 15%)', desc: 'Revenue up 15%+ on a year ago', test: (r) => has(r.revenueGrowth) && r.revenueGrowth > 15, sort: ['revenueGrowth', 'desc'], show: 'revenueGrowth' },
  { key: 'lowDebt', group: 'financial', label: 'Low debt', desc: 'Debt under half of equity', test: (r) => has(r.debtToEquity) && r.debtToEquity < 50, sort: ['debtToEquity', 'asc'], show: 'debtToEquity' },
  { key: 'dividend', group: 'financial', label: 'Dividend yield > 2%', desc: 'Pays a good dividend for its price', test: (r) => has(r.dividendYield) && r.dividendYield > 2, sort: ['dividendYield', 'desc'], show: 'dividendYield' },
  { key: 'quality', group: 'financial', label: 'Quality at fair price', desc: 'ROE > 15%, profit growing, P/E under 30', test: (r) => r.roe > 15 && r.earningsGrowth > 0 && r.pe > 0 && r.pe < 30, sort: ['roe', 'desc'], show: 'roe' },
];

export const SCREEN_GROUPS = [
  { key: 'breakouts', label: 'Breakouts', icon: 'rocket-outline' },
  { key: 'volume', label: 'Volume', icon: 'bar-chart-outline' },
  { key: 'price', label: 'Price moves', icon: 'swap-vertical-outline' },
  { key: 'technical', label: 'Technical', icon: 'analytics-outline' },
  { key: 'financial', label: 'Financials', icon: 'document-text-outline' },
];

/**
 * Stocks matching every picked screen, sorted by the first screen's sort.
 * `keys`: screen keys; `rows`: the server's rows.
 */
export function runScreens(rows, keys) {
  const picked = SCREENS.filter((s) => keys.includes(s.key));
  if (!picked.length) return [];
  const [field, dir] = picked[0].sort;
  const val = (r) => (has(r[field]) ? r[field] : dir === 'asc' ? Infinity : -Infinity);
  return (rows || []).filter((r) => picked.every((s) => s.test(r))).sort((a, b) => (dir === 'asc' ? val(a) - val(b) : val(b) - val(a)));
}

/** How many stocks each screen finds: { key: count }. */
export function screenCounts(rows) {
  return Object.fromEntries(SCREENS.map((s) => [s.key, (rows || []).filter((r) => s.test(r)).length]));
}
