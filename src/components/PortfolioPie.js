import { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../hooks/useTheme';
import { pieSegments } from '../utils/portfolioMix';

const SIZE = 168;
const HOLE = 104;
const GAP = 2;

/**
 * One wedge (≤ 180°) drawn with plain views: a half-disc rotated inside a
 * clip of the right half, so no SVG / native module is needed.
 */
function Wedge({ start, sweep, color, faded }) {
  return (
    <View style={[styles.layer, { transform: [{ rotate: `${start}deg` }] }]} pointerEvents="none">
      <View style={styles.clip}>
        <View style={[styles.disc, { transform: [{ rotate: `${sweep}deg` }] }]}>
          <View style={[styles.half, { backgroundColor: color, opacity: faded ? 0.25 : 1 }]} />
        </View>
      </View>
    </View>
  );
}

const inr = (n) => {
  const a = Math.abs(n);
  if (a >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) return `₹${(n / 1e5).toFixed(2)}L`;
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
};

/**
 * Donut of `slices` ({ key, label, value, pct, color, count }) with a legend
 * that doubles as the table view (value and share per row). Tap a row or
 * the chart to pick a slice.
 */
export default function PortfolioPie({ slices, title, onPickSlice }) {
  const { theme, isDark } = useTheme();
  const [picked, setPicked] = useState(null);
  const surface = isDark ? '#232328' : '#FFFFFF';
  const total = slices.reduce((s, x) => s + x.value, 0);
  const sel = slices.find((s) => s.key === picked) || null;
  const segs = pieSegments(slices);
  // Boundaries between slices (the 2px surface gap), one per slice when there are 2+.
  const cuts = [];
  if (slices.length > 1) {
    let a = 0;
    slices.forEach((s) => {
      cuts.push(a);
      a += (s.pct / 100) * 360;
    });
  }
  const pick = (key) => setPicked((p) => (p === key ? null : key));

  return (
    <View style={[styles.card, { backgroundColor: surface, borderColor: theme.border }]}>
      <Text style={[styles.title, { color: theme.text }]}>{title}</Text>
      <View style={styles.body}>
        <TouchableOpacity activeOpacity={0.9} onPress={() => setPicked(null)} style={styles.chart} accessibilityLabel={`${title}: ${slices.map((s) => `${s.label} ${s.pct.toFixed(1)}%`).join(', ')}`}>
          {segs.map((g, i) => (
            <Wedge key={i} start={g.start} sweep={g.sweep} color={g.color} faded={!!sel && slices[g.idx].key !== sel.key} />
          ))}
          {cuts.map((a, i) => (
            <View key={`c${i}`} pointerEvents="none" style={[styles.layer, { transform: [{ rotate: `${a}deg` }] }]}>
              <View style={[styles.cut, { backgroundColor: surface }]} />
            </View>
          ))}
          <View style={[styles.hole, { backgroundColor: surface }]} pointerEvents="none">
            <Text style={[styles.holeValue, { color: theme.text }]} numberOfLines={1} adjustsFontSizeToFit>
              {sel ? `${sel.pct.toFixed(1)}%` : inr(total)}
            </Text>
            <Text style={[styles.holeLabel, { color: theme.textMuted }]} numberOfLines={2}>
              {sel ? sel.label : 'Current value'}
            </Text>
          </View>
        </TouchableOpacity>
      </View>
      <View style={styles.legend}>
        {slices.map((s) => {
          const on = picked === s.key;
          return (
            <TouchableOpacity
              key={s.key}
              onPress={() => pick(s.key)}
              onLongPress={onPickSlice ? () => onPickSlice(s) : undefined}
              style={[styles.row, on && { backgroundColor: theme.surfaceAlt }]}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${s.label}: ${inr(s.value)}, ${s.pct.toFixed(1)} percent`}
            >
              <View style={[styles.swatch, { backgroundColor: s.color }]} />
              <Text style={[styles.label, { color: theme.text }]} numberOfLines={1}>
                {s.label}
                {s.count > 1 && !s.other ? <Text style={{ color: theme.textMuted }}> · {s.count}</Text> : null}
              </Text>
              <Text style={[styles.val, { color: theme.textSecondary }]}>{inr(s.value)}</Text>
              <Text style={[styles.pct, { color: theme.text }]}>{s.pct.toFixed(1)}%</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {onPickSlice ? (
        <View style={styles.hintRow}>
          <Ionicons name="hand-left-outline" size={12} color={theme.textMuted} />
          <Text style={[styles.hint, { color: theme.textMuted }]}>Tap to highlight · long-press a category to see its holdings</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: 1, padding: 14, marginBottom: 12 },
  title: { fontSize: 15, fontWeight: '800', marginBottom: 10 },
  body: { alignItems: 'center' },
  chart: { width: SIZE, height: SIZE, borderRadius: SIZE / 2, overflow: 'hidden' },
  layer: { position: 'absolute', left: 0, top: 0, width: SIZE, height: SIZE },
  clip: { position: 'absolute', left: SIZE / 2, top: 0, width: SIZE / 2, height: SIZE, overflow: 'hidden' },
  disc: { position: 'absolute', left: -SIZE / 2, top: 0, width: SIZE, height: SIZE },
  half: { position: 'absolute', left: 0, top: 0, width: SIZE / 2, height: SIZE },
  cut: { position: 'absolute', left: SIZE / 2 - GAP / 2, top: 0, width: GAP, height: SIZE / 2 },
  hole: {
    position: 'absolute',
    left: (SIZE - HOLE) / 2,
    top: (SIZE - HOLE) / 2,
    width: HOLE,
    height: HOLE,
    borderRadius: HOLE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  holeValue: { fontSize: 17, fontWeight: '800' },
  holeLabel: { fontSize: 10, textAlign: 'center', marginTop: 2 },
  legend: { marginTop: 12, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, paddingHorizontal: 6, borderRadius: 8 },
  swatch: { width: 12, height: 12, borderRadius: 3 },
  label: { flex: 1, fontSize: 13, fontWeight: '600' },
  val: { fontSize: 12 },
  pct: { width: 50, textAlign: 'right', fontSize: 13, fontWeight: '800' },
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6 },
  hint: { fontSize: 11 },
});
