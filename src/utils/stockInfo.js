// Stock Info & News: upcoming buybacks and corporate actions (from the
// server's free feed: NSE, BSE, Chittorgarh) and news for your stocks.
// Pure functions, shared by the app and tests.
//
// An action: { id, company, symbol, type, subject, amount (₹ per share:
// buyback price / dividend), ratio ('1:1'), sizeCr, method, openDate,
// closeDate, exDate, recordDate, lastBuyDay, price, premiumPct, mine, sources }

export const STOCKINFO_KEY = '@diarybyte_stockinfo';
export const STOCKINFO_DISMISSED_KEY = '@diarybyte_stockinfo_dismissed';
// Buybacks and actions in your stocks show on the home screen this many days before the last day to buy.
export const HOME_DAYS = 10;

export const TYPE_META = {
  buyback: { label: 'Buyback', emoji: '🔁', color: '#2DA44E' },
  dividend: { label: 'Dividend', emoji: '💰', color: '#F59E0B' },
  bonus: { label: 'Bonus', emoji: '🎁', color: '#AF52DE' },
  split: { label: 'Split', emoji: '✂️', color: '#5C6BC0' },
  rights: { label: 'Rights issue', emoji: '📝', color: '#0FB9B1' },
  restructure: { label: 'Merger / demerger', emoji: '🧩', color: '#E5383B' },
  openoffer: { label: 'Open offer', emoji: '🤝', color: '#0A84FF' },
  delisting: { label: 'Delisting', emoji: '🚪', color: '#C0392B' },
  consolidation: { label: 'Consolidation', emoji: '🧱', color: '#6D5BD0' },
  reduction: { label: 'Capital reduction', emoji: '📉', color: '#B7791F' },
  fundraise: { label: 'Fund raising', emoji: '🏦', color: '#2B6CB0' },
  results: { label: 'Results', emoji: '📊', color: '#5C6BC0' },
  meeting: { label: 'AGM / EGM', emoji: '🗳️', color: '#718096' },
  other: { label: 'Other', emoji: '📣', color: '#8E8E93' },
};
// Type filter chips on "All actions", in this order (only types present are shown).
export const TYPE_ORDER = ['buyback', 'dividend', 'bonus', 'split', 'rights', 'openoffer', 'delisting', 'restructure', 'consolidation', 'reduction', 'fundraise', 'results', 'meeting', 'other'];
export const typeMeta = (t) => TYPE_META[t] || TYPE_META.other;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const isKey = (k) => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k);

/** Whole days from `today` to `key` (negative when past), or null. */
export function daysUntil(key, today) {
  if (!isKey(key) || !isKey(today)) return null;
  return Math.round((Date.parse(`${key}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

/** "Fri, 4 Dec" (with the year when it isn't this year's). */
export function shortDate(key, today) {
  if (!isKey(key)) return 'Not fixed yet';
  const d = new Date(`${key}T00:00:00Z`);
  const year = isKey(today) && key.slice(0, 4) !== today.slice(0, 4) ? ` ${key.slice(0, 4)}` : '';
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year}`;
}

/**
 * Where you stand on the last day to buy: { days, label, urgent, missed }.
 * "Buy by today", "Buy by tomorrow", "Buy by Fri, 4 Dec · 6 days", "Record date not fixed yet".
 */
export function buyWindow(action, today) {
  const last = action?.lastBuyDay;
  if (action?.stage === 'board') {
    const d = daysUntil(action.meetingDate, today);
    const when = d === 0 ? 'today' : d === 1 ? 'tomorrow' : shortDate(action.meetingDate, today);
    return { days: null, label: `Board meets ${when} · record date comes later`, urgent: false, missed: false, board: true };
  }
  if (!isKey(last)) return { days: null, label: 'Record date not fixed yet', urgent: false, missed: false };
  const days = daysUntil(last, today);
  if (days < 0) return { days, label: 'Last day to buy has passed', urgent: false, missed: true };
  if (days === 0) return { days, label: 'Buy by today (last day)', urgent: true, missed: false };
  if (days === 1) return { days, label: 'Buy by tomorrow', urgent: true, missed: false };
  return { days, label: `Buy by ${shortDate(last, today)} · ${days} days`, urgent: days <= 3, missed: false };
}

/** "₹1,500 per share", "1:1", "₹12.5 per share" — the headline number of an action. */
export function actionHeadline(a) {
  if (!a) return '';
  if (a.ratio && (a.type === 'bonus' || a.type === 'split' || a.type === 'rights')) return a.ratio;
  if (a.amount) return `₹${Number(a.amount).toLocaleString('en-IN')} per share`;
  return '';
}

/** Buybacks and actions in your stocks whose last day to buy is within `days`, minus dismissed ones. */
export function homeActions(actions, today, dismissed = [], days = HOME_DAYS) {
  return (actions || [])
    .filter((a) => (a.type === 'buyback' || a.mine) && !dismissed.includes(a.id))
    .filter((a) => {
      const d = daysUntil(a.lastBuyDay, today);
      return d != null && d >= 0 && d <= days;
    })
    .sort((a, b) => String(a.lastBuyDay).localeCompare(String(b.lastBuyDay)));
}

/**
 * Phone reminders: 6 PM the evening before and 9:15 AM on the last day to buy,
 * for buybacks and actions in your stocks. [{ key, date, hour, minute, title, body }]
 */
export function stockInfoReminders(actions, today) {
  const out = [];
  (actions || [])
    .filter((a) => (a.type === 'buyback' || a.mine) && isKey(a.lastBuyDay) && a.lastBuyDay >= today)
    .forEach((a) => {
      const what = a.type === 'buyback' ? 'buyback' : typeMeta(a.type).label.toLowerCase();
      const head = actionHeadline(a);
      const rec = `Record date ${shortDate(a.recordDate, today)}`;
      const prev = new Date(`${a.lastBuyDay}T00:00:00Z`);
      prev.setUTCDate(prev.getUTCDate() - 1);
      out.push({
        key: `corp-eve:${a.id}`,
        date: prev.toISOString().slice(0, 10),
        hour: 18,
        minute: 0,
        title: `Tomorrow is the last day to buy: ${a.company}`,
        body: `${what}${head ? ` ${head}` : ''} · ${rec}. Buy by tomorrow to be eligible (T+1).`,
      });
      out.push({
        key: `corp-day:${a.id}`,
        date: a.lastBuyDay,
        hour: 9,
        minute: 15,
        title: `Last day to buy: ${a.company} ${what}`,
        body: `${head ? `${head} · ` : ''}${rec}. Shares bought after today won't be on the register.`,
      });
    });
  return out.filter((r) => r.date >= today);
}

/** Types present in a list, in TYPE_ORDER: [{ type, count }]. */
export function typeCounts(actions) {
  const counts = {};
  (actions || []).forEach((a) => {
    const t = TYPE_META[a.type] ? a.type : 'other';
    counts[t] = (counts[t] || 0) + 1;
  });
  return TYPE_ORDER.filter((t) => counts[t]).map((t) => ({ type: t, count: counts[t] }));
}

/** Actions for a tab: 'buybacks' | 'mine' | 'all', optionally one type. */
export function actionsFor(actions, tab, type = null) {
  const list = (actions || []).filter((a) => !type || (TYPE_META[a.type] ? a.type : 'other') === type);
  if (tab === 'buybacks') return list.filter((a) => a.type === 'buyback');
  if (tab === 'mine') return list.filter((a) => a.mine);
  return list;
}
