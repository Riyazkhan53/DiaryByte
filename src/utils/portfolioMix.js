// Portfolio mix: how the current value splits across categories (all
// holdings) or across the holdings of one category. Pure, shared by the
// chart and tests.

// Fixed categorical order (colour-blind checked). A slice keeps its colour by
// its place in the list; anything past the 7th folds into "Other" (grey).
export const MIX_COLORS = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'],
};
export const OTHER_COLOR = { light: '#9a9a9a', dark: '#7a7a7a' };
export const MAX_SLICES = 7;

const value = (i) => {
  const c = Number(i?.current);
  if (Number.isFinite(c) && c > 0) return c;
  const v = Number(i?.invested);
  return Number.isFinite(v) && v > 0 ? v : 0;
};

/**
 * Slices for a pie: [{ key, label, value, pct, color, count }], biggest first.
 * `by`: 'category' (categoryOrder fixes each category's colour) or 'holding'.
 */
export function mixSlices(items, by, { categoryOrder = [], dark = false } = {}) {
  const palette = MIX_COLORS[dark ? 'dark' : 'light'];
  const groups = new Map();
  (items || []).forEach((i) => {
    const v = value(i);
    if (v <= 0) return;
    const key = by === 'category' ? i.category || 'Other' : i.id || i.name;
    const g = groups.get(key) || { key, label: by === 'category' ? key : i.name || 'Unnamed', value: 0, count: 0 };
    g.value += v;
    g.count += 1;
    groups.set(key, g);
  });
  const total = [...groups.values()].reduce((s, g) => s + g.value, 0);
  if (!total) return [];
  let list = [...groups.values()].sort((a, b) => b.value - a.value);
  if (by === 'category') {
    // Colour follows the category, not its size.
    list = list.map((g) => {
      const idx = categoryOrder.indexOf(g.key);
      return { ...g, color: idx >= 0 && idx < palette.length ? palette[idx] : OTHER_COLOR[dark ? 'dark' : 'light'] };
    });
  } else {
    if (list.length > MAX_SLICES + 1) {
      const rest = list.slice(MAX_SLICES);
      list = [
        ...list.slice(0, MAX_SLICES),
        { key: '__other', label: `Other (${rest.length})`, value: rest.reduce((s, g) => s + g.value, 0), count: rest.length, other: true },
      ];
    }
    list = list.map((g, idx) => ({ ...g, color: g.other || idx >= palette.length ? OTHER_COLOR[dark ? 'dark' : 'light'] : palette[idx] }));
  }
  return list.map((g) => ({ ...g, pct: (g.value / total) * 100 }));
}

/** Pie segments in degrees (clockwise from 12 o'clock), each no wider than 180°. */
export function pieSegments(slices) {
  const out = [];
  let start = 0;
  slices.forEach((s, idx) => {
    let sweep = (s.pct / 100) * 360;
    while (sweep > 0.01) {
      const part = Math.min(sweep, 180);
      out.push({ idx, start, sweep: part, color: s.color });
      start += part;
      sweep -= part;
    }
  });
  return out;
}
