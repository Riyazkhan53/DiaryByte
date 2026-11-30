// Trading training: paper trade with the signal engine for a set number of
// trading days, a set number of trades a day and a set capital, then get a
// verdict: ready for real money, or what to improve. Pure functions, shared
// by the app and tests.
//
// A training run (collection "training"):
// { id, status: 'active' | 'completed' | 'stopped', market: 'NSE', startDate,
//   targetDays, tradesPerDay, capital, riskPct, result?, completedAt? }
// A training day counts only when you trade on it: 20 target days are 20
// days with at least one training trade, however long that takes.
// Its trades are paper trades in "trades" with training: <run id>, plus what
// the engine said at entry: engineState, engineSide, engineScore, engineAgreed.

import { sizeForStop } from '../engine/risk.js';
import { tradeCosts, tradePnl, rMultiple } from './trades';

export const TRAINING_KEY = '@diarybyte_training';
export const DAY_CHOICES = [5, 10, 15, 20, 30];
export const TRADES_PER_DAY_CHOICES = [1, 2, 3, 5];
// Limits for a custom number.
export const MAX_DAYS = 250;
export const MAX_TRADES_PER_DAY = 20;
export const DEFAULT_RISK_PCT = 1;
// Intraday (MIS) margin, as broker apps give it: 5× means ₹20,000 can buy ₹1,00,000 of shares.
export const DEFAULT_LEVERAGE = 5;
export const LEVERAGE_CHOICES = [1, 2, 3, 4, 5];
export const leverageOf = (run) => (run?.leverage > 0 ? run.leverage : DEFAULT_LEVERAGE);
/** How much stock the capital can buy with the margin. */
export const buyingPower = (run) => Math.round((run?.capital || 0) * leverageOf(run));
export const BLOCKED_MESSAGE = 'Please complete the training and come. Your training is running: take practice trades in Trading Training. Signals and the engine keep running and learning.';

const round2 = (n) => Math.round(n * 100) / 100;
const isKey = (k) => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k);
const weekday = (key) => new Date(`${key}T00:00:00Z`).getUTCDay();
const isTradingDay = (key) => weekday(key) !== 0 && weekday(key) !== 6;
const addDays = (key, n) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The first trading day on or after `key`. */
export function nextTradingDay(key) {
  let d = key;
  while (!isTradingDay(d)) d = addDays(d, 1);
  return d;
}

/** The last day of a run that starts on `start` and lasts `days` trading days (weekends skipped). */
export function endDateFor(start, days) {
  let d = nextTradingDay(start);
  for (let left = days - 1; left > 0; ) {
    d = addDays(d, 1);
    if (isTradingDay(d)) left -= 1;
  }
  return d;
}

/** Trading days from `a` to `b`, both included (0 when b is before a). */
export function tradingDaysBetween(a, b) {
  if (!isKey(a) || !isKey(b) || b < a) return 0;
  let n = 0;
  for (let d = a; d <= b; d = addDays(d, 1)) if (isTradingDay(d)) n += 1;
  return n;
}

/** A new training run. */
export function newTraining({ targetDays, tradesPerDay, capital, riskPct = DEFAULT_RISK_PCT, leverage = DEFAULT_LEVERAGE }, today, now = new Date().toISOString()) {
  return {
    id: `training-${Date.now().toString(36)}`,
    status: 'active',
    market: 'NSE',
    startDate: today,
    targetDays,
    tradesPerDay,
    capital,
    riskPct,
    leverage,
    createdAt: now,
    updatedAt: now,
  };
}

export const activeTraining = (runs) => (runs || []).find((r) => r.status === 'active') || null;
export const trainingTrades = (trades, run) => (trades || []).filter((t) => run && t.training === run.id);
const tradeDay = (t) => t.entryDate || String(t.createdAt || '').slice(0, 10);

/** The days you traded in a run (each counts as one training day), oldest first. */
export function tradedDays(run, trades) {
  return [...new Set(trainingTrades(trades, run).map(tradeDay).filter(Boolean))].sort();
}

/**
 * Where a run stands on `today`: { day (days traded so far), of, started,
 * finished, todayCount, left (trades left today), canTrade, why, open, closed }.
 * Only days with a trade count. `finished`: all target days traded, nothing
 * open, and the last of them is over (a later day, after 3:30 PM, or its
 * trades all used).
 */
export function trainingProgress(run, trades, today, minutesNow = 0) {
  const list = trainingTrades(trades, run);
  const days = tradedDays(run, trades);
  const started = true;
  const day = Math.min(run.targetDays, days.length);
  const todayCount = list.filter((t) => tradeDay(t) === today).length;
  const left = Math.max(0, run.tradesPerDay - todayCount);
  const open = list.filter((t) => t.status !== 'closed');
  const allDays = days.length >= run.targetDays;
  const lastDay = days[days.length - 1];
  const finished = allDays && !open.length && (lastDay < today || minutesNow >= 15 * 60 + 30 || !left);
  let why = null;
  if (finished) why = 'All your training days are done: get your result';
  else if (allDays && lastDay !== today) why = `All ${run.targetDays} training days are traded. Close the open trades to get your result.`;
  else if (!isTradingDay(today)) why = 'Markets are closed today';
  else if (!left) why = `Today's ${run.tradesPerDay} trade${run.tradesPerDay > 1 ? 's are' : ' is'} done. Stopping at your limit is part of the training.`;
  return { day, of: run.targetDays, started, finished, todayCount, left, canTrade: !why, why, open, closed: list.filter((t) => t.status === 'closed') };
}

/**
 * Quantity for a training trade: the engine's own sizing (risk % of the
 * training capital, charges and slippage counted, never more than the cash).
 */
export function trainingSize(run, engineConfig, { side, entry, stop }) {
  // Risk is 1% of the capital; the margin lets the position be up to capital × leverage.
  return sizeForStop({ side, entry, stop, cash: buyingPower(run), config: { ...engineConfig, capital: run.capital, riskPct: run.riskPct || DEFAULT_RISK_PCT, maxQuantity: 0 } });
}

/** Did the trade follow the engine (an entry signal on the same side)? */
export function engineAgrees(evaluation, side) {
  const st = evaluation?.state;
  if (st === 'BUY CANDIDATE') return side === 'long';
  if (st === 'SELL CANDIDATE') return side === 'short';
  return false;
}

/**
 * The verdict at the end of a run, from its closed trades (net of charges):
 * { level: 'ready' | 'almost' | 'not_ready' | 'too_few', label, summary,
 *   score (0–100), checks: [{ id, label, value, pass, weight, tip }],
 *   stats: { trades, planned, wins, losses, winRate, net, returnPct,
 *   profitFactor, avgR, avgLossR, maxDrawdownPct, activeDays, agreedPct } }
 */
export function trainingResult(run, trades, charges) {
  const closed = trainingTrades(trades, run)
    .filter((t) => t.status === 'closed' && t.exitPrice > 0)
    .sort((a, b) => String(a.updatedAt || a.exitDate).localeCompare(String(b.updatedAt || b.exitDate)));
  const rows = closed.map((t) => {
    const gross = tradePnl(t, t.exitPrice) || 0;
    const costs = tradeCosts(t, t.exitPrice, charges) || 0;
    return { t, net: round2(gross - costs), costs, r: rMultiple(t, t.exitPrice) };
  });
  const planned = run.targetDays * run.tradesPerDay;
  const n = rows.length;
  const wins = rows.filter((x) => x.net > 0);
  const losses = rows.filter((x) => x.net <= 0);
  const net = round2(rows.reduce((s, x) => s + x.net, 0));
  const grossWin = wins.reduce((s, x) => s + x.net, 0);
  const grossLoss = -losses.reduce((s, x) => s + x.net, 0);
  const profitFactor = grossLoss > 0 ? round2(grossWin / grossLoss) : wins.length ? null : 0;
  const withR = rows.filter((x) => x.r != null);
  const avgR = withR.length ? round2(withR.reduce((s, x) => s + x.r, 0) / withR.length) : null;
  const lossR = withR.filter((x) => x.net <= 0);
  const avgLossR = lossR.length ? round2(lossR.reduce((s, x) => s + x.r, 0) / lossR.length) : null;
  // Equity curve from the capital: deepest fall from a peak, as % of capital.
  let equity = run.capital;
  let peak = equity;
  let maxDd = 0;
  rows.forEach((x) => {
    equity += x.net;
    peak = Math.max(peak, equity);
    maxDd = Math.max(maxDd, peak - equity);
  });
  const maxDrawdownPct = round2((maxDd / run.capital) * 100);
  const activeDays = new Set(rows.map((x) => tradeDay(x.t))).size;
  const byDay = {};
  rows.forEach((x) => {
    byDay[tradeDay(x.t)] = (byDay[tradeDay(x.t)] || 0) + x.net;
  });
  const worstDayPct = round2((Math.min(0, ...Object.values(byDay)) / run.capital) * 100);
  const agreed = rows.filter((x) => x.t.engineAgreed === true).length;
  const agreedPct = n ? Math.round((agreed / n) * 100) : 0;
  const winRate = n ? Math.round((wins.length / n) * 100) : 0;
  const returnPct = round2((net / run.capital) * 100);
  const cutEarly = wins.filter((x) => x.t.exitReason === 'manual' && x.r != null && x.r < 1).length;
  const stats = { trades: n, planned, wins: wins.length, losses: losses.length, winRate, net, returnPct, profitFactor, avgR, avgLossR, maxDrawdownPct, activeDays, agreedPct, cutEarly, worstDayPct, charges: round2(rows.reduce((s, x) => s + x.costs, 0)) };

  const minTrades = Math.max(5, Math.ceil(planned * 0.5));
  const pct = (x) => `${x}%`;
  const checks = [
    { id: 'sample', weight: 10, label: 'Enough trades to judge', value: `${n} of ${planned} planned`, pass: n >= minTrades, tip: `Take at least ${minTrades} trades (half your plan). A few trades can't show whether you have an edge.` },
    { id: 'profit', weight: 20, label: 'Profitable after charges', value: `${net >= 0 ? '+' : '−'}₹${Math.abs(net).toLocaleString('en-IN')} (${returnPct}%)`, pass: net > 0, tip: 'You lost money after brokerage and taxes. Wait for the engine’s BUY / SELL entries instead of trading every move.' },
    { id: 'pf', weight: 15, label: 'Profit factor 1.3 or more', value: profitFactor == null ? 'No losses' : String(profitFactor), pass: profitFactor == null || profitFactor >= 1.3, tip: 'Wins don’t cover losses by enough. Let winners run to the target and keep the stop-loss where the plan put it.' },
    { id: 'winrate', weight: 10, label: 'Win rate 40% or more', value: pct(winRate), pass: winRate >= 40, tip: 'Too many losing trades. Skip WAIT / NO TRADE setups; take only entries where the score clears the threshold.' },
    { id: 'drawdown', weight: 15, label: 'Biggest fall under 10% of capital', value: `${maxDrawdownPct}%`, pass: maxDrawdownPct < 10, tip: 'A losing streak took too much. Keep risk at 1% a trade and stop for the day after two losses.' },
    { id: 'losses', weight: 10, label: 'Losses kept to the stop-loss', value: avgLossR == null ? 'No losses' : `avg ${avgLossR}R`, pass: avgLossR == null || avgLossR >= -1.2, tip: 'Losing trades lost more than planned. Never move a stop further away; exit when it is hit.' },
    { id: 'engine', weight: 10, label: 'Followed the engine (70% or more)', value: pct(agreedPct), pass: agreedPct >= 70, tip: 'Most trades went against the engine’s signal. The training is to learn the setup: take its BUY / SELL entries and skip the rest.' },
    { id: 'consistency', weight: 10, label: 'Steady every day (no day lost over 3%)', value: `worst day ${worstDayPct}%`, pass: worstDayPct > -3, tip: 'One bad day wiped out a lot. Stop for the day after two losses, and never add trades to win it back.' },
  ];
  const score = checks.reduce((s, c) => s + (c.pass ? c.weight : 0), 0);
  const must = ['sample', 'profit', 'pf', 'drawdown'];
  const mustPass = checks.filter((c) => must.includes(c.id)).every((c) => c.pass);
  let level;
  let label;
  let summary;
  if (n < minTrades) {
    level = 'too_few';
    label = 'Not enough trades';
    summary = `Only ${n} closed trade${n === 1 ? '' : 's'}: too few to say. Run the training again and take at least ${minTrades}.`;
  } else if (mustPass && score >= 75) {
    level = 'ready';
    label = 'Good to go';
    summary = `You made money with discipline. Start real trading small: about a quarter of ₹${run.capital.toLocaleString('en-IN')}, the same rules and the same ${run.tradesPerDay}-trades-a-day limit.`;
  } else if (score >= 55 && net > -run.capital * 0.03) {
    level = 'almost';
    label = 'Almost there';
    summary = 'Close, but not yet. Fix the points below, then run a shorter training to confirm before using real money.';
  } else {
    level = 'not_ready';
    label = 'Not ready yet';
    summary = 'Real money would likely be lost with this approach. Work on the points below and train again.';
  }
  return { level, label, summary, score, checks, stats, improve: checks.filter((c) => !c.pass).map((c) => c.tip) };
}

export const RESULT_COLOR = { ready: '#2DA44E', almost: '#F59E0B', not_ready: '#E5383B', too_few: '#8E8E93' };

const r2 = (n) => Math.round(n * 100) / 100;

/** Most whole shares the free buying power (capital × margin, less open trades) buys at `entry`. */
export function maxShares(run, entry, openAmount = 0) {
  if (!(entry > 0)) return 0;
  return Math.max(0, Math.floor((buyingPower(run) - (openAmount || 0)) / entry));
}

/**
 * A prefilled trade for the "Take a trade" form, on the side you pick:
 * entry at the engine's price, stop and target at the engine plan's
 * distances (mirrored for the other side; 1% / 2% when it has no plan),
 * quantity the most the free buying power buys (₹20,000 × 5 = ₹1,00,000).
 * Every field stays editable. { side, entry, stop, target, quantity }
 */
export function draftTrade(evaluation, side, run, engineConfig, entryOverride, openAmount = 0) {
  const plan = evaluation?.plan;
  const entry = r2(entryOverride > 0 ? entryOverride : plan?.entry || evaluation?.price || evaluation?.candle?.close || 0);
  if (!(entry > 0)) return { side, entry: 0, stop: 0, target: 0, quantity: 0 };
  const stopDist = plan?.entry && plan?.stop ? Math.abs(plan.entry - plan.stop) : entry * 0.01;
  const targetDist = plan?.entry && plan?.target ? Math.abs(plan.target - plan.entry) : stopDist * 2;
  const d = side === 'short' ? -1 : 1;
  const stop = r2(entry - d * stopDist);
  const target = r2(entry + d * targetDist);
  return { side, entry, stop, target, quantity: maxShares(run, entry, openAmount) };
}

/**
 * Is a trade you filled in valid for the training? { ok, reason, amount,
 * riskAmount, riskPct, rewardRisk }. The stop must be below the entry for a
 * buy (above for a sell), the target the other way, and it must fit the capital.
 */
export function checkTrade(run, { side, entry, stop, target, quantity }, { openAmount = 0, charges } = {}) {
  const d = side === 'short' ? -1 : 1;
  const lev = leverageOf(run);
  const amount = r2((entry || 0) * (quantity || 0));
  const riskAmount = r2(Math.abs((entry || 0) - (stop || 0)) * (quantity || 0));
  // Margin this trade blocks, and what's free after the open trades' margin.
  const margin = r2(amount / lev);
  const freeMargin = r2(Math.max(0, run.capital - openAmount / lev));
  const t = { side, entryPrice: entry, quantity, market: 'IN' };
  const out = {
    amount,
    margin,
    freeMargin,
    leverage: lev,
    riskAmount,
    riskPct: run.capital ? r2((riskAmount / run.capital) * 100) : 0,
    rewardRisk: entry && stop && target ? r2(Math.abs(target - entry) / Math.abs(entry - stop)) : null,
    // Estimated brokerage + taxes for the round trip, at the target and at the stop.
    chargesAtTarget: entry > 0 && quantity > 0 && target > 0 ? tradeCosts(t, target, charges) : 0,
    chargesAtStop: entry > 0 && quantity > 0 && stop > 0 ? tradeCosts(t, stop, charges) : 0,
  };
  const buySell = side === 'short' ? 'sell' : 'buy';
  if (!(entry > 0)) return { ...out, ok: false, reason: 'Enter the entry price' };
  if (!(stop > 0)) return { ...out, ok: false, reason: 'A stop-loss is needed: it’s part of the training' };
  if ((entry - stop) * d <= 0) return { ...out, ok: false, reason: `For a ${buySell}, the stop-loss goes ${d > 0 ? 'below' : 'above'} the entry` };
  if (!(target > 0) || (target - entry) * d <= 0) return { ...out, ok: false, reason: `For a ${buySell}, the target goes ${d > 0 ? 'above' : 'below'} the entry` };
  if (!(quantity >= 1) || !Number.isInteger(quantity)) return { ...out, ok: false, reason: 'Quantity must be a whole number of shares' };
  if (margin > freeMargin + 0.005) {
    return {
      ...out,
      ok: false,
      reason: `Needs ₹${margin.toLocaleString('en-IN')} margin (₹${amount.toLocaleString('en-IN')} at ${lev}×), only ₹${freeMargin.toLocaleString('en-IN')} free${openAmount ? ' with your open trades' : ''}`,
    };
  }
  return { ...out, ok: true, reason: null };
}

/** Minutes past midnight in India (IST) at `ms`. */
export const istMinutesAt = (ms) => {
  const d = new Date(ms + 330 * 60000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
export const SQUARE_OFF_MINUTES = 15 * 60 + 20;

/**
 * Open training trades that should close now, the same rules as the server:
 * at the stop-loss or target once the live price reaches it, else squared off
 * at 3:20 PM IST (or later if left open from an earlier day).
 * [{ id, exitPrice, exitReason: 'stop' | 'target' | 'eod' }]
 */
export function trainingClosesDue(trades, prices, today, minutesIst) {
  return (trades || [])
    .filter((t) => t.training && t.status !== 'closed')
    .map((t) => {
      const price = prices?.[t.symbol];
      if (!(price > 0)) return null;
      const d = t.side === 'short' ? -1 : 1;
      if (t.stopLoss > 0 && (price - t.stopLoss) * d <= 0) return { id: t.id, exitPrice: t.stopLoss, exitReason: 'stop' };
      if (t.target > 0 && (price - t.target) * d >= 0) return { id: t.id, exitPrice: t.target, exitReason: 'target' };
      if (minutesIst >= SQUARE_OFF_MINUTES || (t.entryDate && t.entryDate < today)) return { id: t.id, exitPrice: price, exitReason: 'eod' };
      return null;
    })
    .filter(Boolean);
}
