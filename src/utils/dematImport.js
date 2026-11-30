// Import stock holdings from a demat / broker statement into My Investments.
// The server reads the file (Excel, CSV, pasted text or Zerodha Kite) into
// holdings: { nseSymbol ('TCS.NS' | null), name, isin, quantity, avgPrice, ltp }.
// Pure functions, shared by the app and tests.

const round2 = (n) => Math.round(n * 100) / 100;
const norm = (s) => String(s || '').trim().toLowerCase();

/** The My Investments stock a holding matches (same symbol, or same name if unlinked), or null. */
export function matchHolding(items, h) {
  const stocks = (items || []).filter((i) => i.category === 'Stocks' && (i.market || 'IN') === 'IN');
  if (h.nseSymbol) {
    const bare = h.nseSymbol.replace(/\.(NS|BO)$/i, '').toUpperCase();
    const bySym = stocks.find((i) => i.symbol && i.symbol.replace(/\.(NS|BO)$/i, '').toUpperCase() === bare);
    if (bySym) return bySym;
  }
  return stocks.find((i) => !i.symbol && norm(i.name) === norm(h.name)) || null;
}

/**
 * What importing each holding would do: [{ key, h, existing, action:
 * 'new' | 'update' | 'same', changes: text }]. 'update' when the quantity or
 * average price differ from what you have.
 */
export function importPlan(holdings, items) {
  return (holdings || []).map((h, idx) => {
    const existing = matchHolding(items, h);
    const key = h.nseSymbol || h.isin || `${norm(h.name)}:${idx}`;
    if (!existing) return { key, h, existing: null, action: 'new', changes: 'New holding' };
    const avgNow = existing.quantity > 0 ? existing.invested / existing.quantity : null;
    const qtyDiff = Number(existing.quantity) !== Number(h.quantity);
    const avgDiff = h.avgPrice > 0 && avgNow > 0 && Math.abs(avgNow - h.avgPrice) / h.avgPrice > 0.005;
    if (!qtyDiff && !avgDiff) return { key, h, existing, action: 'same', changes: 'Already up to date' };
    const parts = [];
    if (qtyDiff) parts.push(`${existing.quantity ?? '?'} → ${h.quantity} shares`);
    if (avgDiff) parts.push(`avg ₹${round2(avgNow)} → ₹${h.avgPrice}`);
    return { key, h, existing, action: 'update', changes: parts.join(' · ') };
  });
}

/** A My Investments entry for a holding (new, or `existing` brought in line with the demat). */
export function entryFor(h, existing, { today, now = new Date().toISOString(), makeId }) {
  const price = h.ltp > 0 ? h.ltp : existing?.price > 0 ? existing.price : h.avgPrice;
  const invested = h.avgPrice > 0 ? round2(h.avgPrice * h.quantity) : existing?.invested ?? round2((price || 0) * h.quantity);
  const linked = !!h.nseSymbol;
  const base = existing || { id: makeId(), category: 'Stocks', createdAt: now, note: '' };
  return {
    ...base,
    name: existing?.name || h.name,
    market: 'IN',
    symbol: linked ? h.nseSymbol : existing?.symbol,
    exchange: linked ? (h.nseSymbol.endsWith('.BO') ? 'BSE' : 'NSE') : existing?.exchange,
    quantity: h.quantity,
    invested,
    current: round2((price || 0) * h.quantity),
    price: price || undefined,
    priceCurrency: 'INR',
    priceDate: h.ltp > 0 ? today : existing?.priceDate || today,
    detail: `${h.quantity} shares`,
    isin: h.isin || existing?.isin,
    // The demat is the record now: one position, not separate buys.
    lots: undefined,
    importedFrom: 'demat',
    importedAt: now,
    updatedAt: now,
  };
}

/** My Investments with the picked plan rows applied (new ones first). */
export function applyImport(items, plan, picked, opts) {
  const rows = plan.filter((p) => picked.includes(p.key) && p.action !== 'same');
  const updates = new Map(rows.filter((p) => p.existing).map((p) => [p.existing.id, entryFor(p.h, p.existing, opts)]));
  const added = rows.filter((p) => !p.existing).map((p) => entryFor(p.h, null, opts));
  return [...added, ...(items || []).map((i) => updates.get(i.id) || i)];
}
