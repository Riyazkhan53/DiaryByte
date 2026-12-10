// Stock splits and bonus issues: when a share splits (or a bonus is given),
// the price drops and you hold more shares. Linked stocks are adjusted
// automatically: every split dated after you bought multiplies the quantity
// (and each purchase lot bought before it) by the ratio; the amount invested
// stays the same. Each split is applied once (`splitsApplied`).
// Pure functions, shared by the app and tests.

const round4 = (n) => Math.round(n * 10000) / 10000;
const round2 = (n) => Math.round(n * 100) / 100;
const dayOf = (iso) => (typeof iso === 'string' ? iso.slice(0, 10) : null);

/** "2-for-1" etc. (Yahoo lists a 1:1 bonus as 2-for-1). */
export const splitLabel = (s) => `${s.numerator}-for-${s.denominator}`;

/** When you first held the stock: the earliest purchase lot, else when it was bought or added. */
export function heldSince(item) {
  const lotDates = (item.lots || []).map((l) => l.date).filter(Boolean).sort();
  return lotDates[0] || item.boughtOn || dayOf(item.createdAt) || null;
}

/**
 * Apply the splits that happened after each linked stock was bought and
 * haven't been applied yet. `splits`: { SYMBOL: [{ date, numerator, denominator }] }.
 * Returns { items (same array when nothing changed), applied: [{ id, name,
 * symbol, date, label, before, after }] }.
 */
export function applySplits(items, splits, today) {
  const applied = [];
  const next = (items || []).map((item) => {
    if (item.category !== 'Stocks' || !item.symbol || !(item.quantity > 0)) return item;
    const list = splits?.[item.symbol] || splits?.[String(item.symbol).toUpperCase()];
    if (!list?.length) return item;
    const since = heldSince(item);
    const done = new Set((item.splitsApplied || []).map((s) => s.date));
    const due = list.filter((s) => s.date && (!since || s.date > since) && s.date <= today && !done.has(s.date));
    if (!due.length) return item;
    let updated = { ...item };
    due.forEach((s) => {
      const factor = s.numerator / s.denominator;
      const before = updated.quantity;
      let lots = updated.lots;
      let quantity;
      if (lots?.length) {
        lots = lots.map((l) => (!l.date || l.date < s.date ? { ...l, quantity: round4((Number(l.quantity) || 0) * factor) } : l));
        quantity = round4(lots.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0));
      } else {
        quantity = round4(before * factor);
      }
      // A price saved before the split is the old, higher price: scale it down too.
      const price = updated.price > 0 && (!updated.priceDate || updated.priceDate < s.date) ? round2(updated.price / factor) : updated.price;
      const detail = /^\d+(\.\d+)?\s*shares?$/i.test(updated.detail || '') ? `${quantity} shares` : updated.detail;
      updated = {
        ...updated,
        quantity,
        lots,
        price,
        detail,
        splitsApplied: [...(updated.splitsApplied || []), { date: s.date, numerator: s.numerator, denominator: s.denominator, before, after: quantity }],
        updatedAt: new Date().toISOString(),
      };
      applied.push({ id: item.id, name: item.name, symbol: item.symbol, date: s.date, label: splitLabel(s), before, after: quantity });
    });
    // Value at the (adjusted) price: Indian in ₹, US converted at its ₹/$ rate.
    if (updated.price > 0) {
      const us = updated.market === 'US';
      const value = us ? (updated.usdInr > 0 ? updated.quantity * updated.price * updated.usdInr : null) : updated.quantity * updated.price;
      if (value != null) updated.current = round2(value);
    }
    return updated;
  });
  return { items: applied.length ? next : items, applied };
}

/** Undo one applied split on a holding (by its date): quantity, lots and price back. */
export function undoSplit(item, date) {
  const rec = (item.splitsApplied || []).find((s) => s.date === date);
  if (!rec) return item;
  const factor = rec.numerator / rec.denominator;
  const lots = item.lots?.length ? item.lots.map((l) => (!l.date || l.date < date ? { ...l, quantity: round4((Number(l.quantity) || 0) / factor) } : l)) : item.lots;
  const quantity = lots?.length ? round4(lots.reduce((s, l) => s + (Number(l.quantity) || 0), 0)) : rec.before;
  const price = item.price > 0 ? round2(item.price * factor) : item.price;
  return {
    ...item,
    quantity,
    lots,
    price,
    current: item.price > 0 && item.market !== 'US' ? round2(quantity * price) : item.current,
    detail: /^\d+(\.\d+)?\s*shares?$/i.test(item.detail || '') ? `${quantity} shares` : item.detail,
    // Remembered as declined, so it isn't applied again.
    splitsApplied: (item.splitsApplied || []).map((s) => (s.date === date ? { ...s, undone: true, after: quantity } : s)),
    updatedAt: new Date().toISOString(),
  };
}
