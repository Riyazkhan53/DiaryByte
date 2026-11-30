import { useRef, useState } from 'react';
import { Modal, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../hooks/useTheme';
import { pieSegments, sliceAt } from '../utils/portfolioMix';

const GAP = 2;
const GAIN = '#1F8A3B';
const LOSS = '#D93636';
const VIEWS = [
  { key: 'donut', label: 'Donut', icon: 'pie-chart-outline' },
  { key: 'bars', label: 'Bars', icon: 'bar-chart-outline' },
  { key: 'returns', label: 'Returns', icon: 'trending-up-outline' },
  { key: 'compare', label: 'Compare', a11y: 'Invested vs now', icon: 'git-compare-outline' },
];
// The last chart type picked, kept while the app is open (the card remounts per filter).
let lastView = 'donut';

const inr = (n) => {
  const a = Math.abs(n || 0);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(2)}L`;
  return `${sign}₹${Math.round(a).toLocaleString('en-IN')}`;
};
const pctText = (p) => (p == null ? '—' : `${p > 0 ? '+' : ''}${p.toFixed(1)}%`);

/** One wedge (≤ 180°) drawn with plain views: a half-disc rotated inside a clip of the right half. */
function Wedge({ start, sweep, color, faded, size }) {
  return (
    <View style={[styles.abs, { width: size, height: size, transform: [{ rotate: `${start}deg` }] }]} pointerEvents="none">
      <View style={[styles.abs, { left: size / 2, width: size / 2, height: size, overflow: 'hidden' }]}>
        <View style={[styles.abs, { left: -size / 2, width: size, height: size, transform: [{ rotate: `${sweep}deg` }] }]}>
          <View style={[styles.abs, { width: size / 2, height: size, backgroundColor: color, opacity: faded ? 0.25 : 1 }]} />
        </View>
      </View>
    </View>
  );
}

function Donut({ slices, picked, onPick, size, surface, theme }) {
  const hole = Math.round(size * 0.62);
  const total = slices.reduce((s, x) => s + x.value, 0);
  const sel = slices.find((s) => s.key === picked);
  const ref = useRef(null);
  // Where the tap landed on the ring, from page coordinates (the same on phones and the web).
  const tap = (e) => {
    const { pageX, pageY } = e.nativeEvent;
    const pick = (x, y) => {
      const hit = sliceAt(slices, x, y, size, hole);
      onPick(hit && hit.key !== picked ? hit.key : null);
    };
    if (ref.current?.measure) ref.current.measure((_x, _y, _w, _h, px, py) => pick(pageX - px, pageY - py));
    else pick(e.nativeEvent.locationX, e.nativeEvent.locationY);
  };
  let a = 0;
  const cuts = slices.length > 1 ? slices.map((s) => ((a += (s.pct / 100) * 360), a - (s.pct / 100) * 360)) : [];
  return (
    <View style={styles.center}>
      <Pressable
        ref={ref}
        onPress={tap}
        style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }}
        accessibilityLabel={`Donut chart: ${slices.map((s) => `${s.label} ${s.pct.toFixed(1)}%`).join(', ')}. Tap a colour for its details.`}
      >
        {pieSegments(slices).map((g, i) => (
          <Wedge key={i} start={g.start} sweep={g.sweep} color={g.color} faded={!!sel && slices[g.idx].key !== sel.key} size={size} />
        ))}
        {cuts.map((deg, i) => (
          <View key={`c${i}`} pointerEvents="none" style={[styles.abs, { width: size, height: size, transform: [{ rotate: `${deg}deg` }] }]}>
            <View style={[styles.abs, { left: size / 2 - GAP / 2, width: GAP, height: size / 2, backgroundColor: surface }]} />
          </View>
        ))}
        <View
          pointerEvents="none"
          style={[styles.abs, styles.hole, { left: (size - hole) / 2, top: (size - hole) / 2, width: hole, height: hole, borderRadius: hole / 2, backgroundColor: surface }]}
        >
          <Text style={[styles.holeValue, { color: theme.text, fontSize: size > 200 ? 22 : 17 }]} numberOfLines={1} adjustsFontSizeToFit>
            {sel ? `${sel.pct.toFixed(1)}%` : inr(total)}
          </Text>
          <Text style={[styles.holeLabel, { color: theme.textMuted }]} numberOfLines={2}>
            {sel ? sel.label : 'Current value'}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}

/** Horizontal bars, biggest first, each with its name, value and share. */
function Bars({ slices, picked, onPick, theme }) {
  const max = Math.max(...slices.map((s) => s.value), 1);
  return (
    <View style={styles.rows}>
      {slices.map((s) => {
        const faded = picked && picked !== s.key;
        return (
          <TouchableOpacity key={s.key} onPress={() => onPick(picked === s.key ? null : s.key)} style={[styles.barRow, { opacity: faded ? 0.35 : 1 }]} accessibilityLabel={`${s.label}: ${inr(s.value)}, ${s.pct.toFixed(1)} percent`}>
            <View style={styles.barHead}>
              <Text style={[styles.barName, { color: theme.text }]} numberOfLines={1}>
                {s.label}
              </Text>
              <Text style={[styles.barVal, { color: theme.textSecondary }]}>
                {inr(s.value)} · <Text style={{ color: theme.text, fontWeight: '800' }}>{s.pct.toFixed(1)}%</Text>
              </Text>
            </View>
            <View style={[styles.track, { backgroundColor: theme.surfaceAlt }]}>
              <View style={[styles.fill, { width: `${Math.max(1, (s.value / max) * 100)}%`, backgroundColor: s.color }]} />
            </View>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

/** Gain or loss % per slice: bars right of the zero line for gains, left for losses. */
function Returns({ slices, picked, onPick, theme }) {
  const known = slices.filter((s) => s.gainPct != null);
  const max = Math.max(...known.map((s) => Math.abs(s.gainPct)), 1);
  if (!known.length) return <Text style={[styles.empty, { color: theme.textMuted }]}>No invested amounts to work out returns from.</Text>;
  return (
    <View style={styles.rows}>
      {known
        .slice()
        .sort((x, y) => y.gainPct - x.gainPct)
        .map((s) => {
          const up = s.gainPct >= 0;
          const w = `${Math.max(1, (Math.abs(s.gainPct) / max) * 100)}%`;
          const faded = picked && picked !== s.key;
          return (
            <TouchableOpacity key={s.key} onPress={() => onPick(picked === s.key ? null : s.key)} style={[styles.barRow, { opacity: faded ? 0.35 : 1 }]} accessibilityLabel={`${s.label}: ${pctText(s.gainPct)}, ${inr(s.gain)}`}>
              <View style={styles.barHead}>
                <View style={styles.nameWithDot}>
                  <View style={[styles.dot, { backgroundColor: s.color }]} />
                  <Text style={[styles.barName, { color: theme.text }]} numberOfLines={1}>
                    {s.label}
                  </Text>
                </View>
                <Text style={[styles.barVal, { color: theme.text }]}>
                  {up ? '▲' : '▼'} {pctText(s.gainPct)} · {inr(s.gain)}
                </Text>
              </View>
              <View style={styles.diverge}>
                <View style={styles.half}>
                  {!up ? <View style={[styles.fill, styles.fillLeft, { width: w, backgroundColor: LOSS }]} /> : null}
                </View>
                <View style={[styles.zero, { backgroundColor: theme.textMuted }]} />
                <View style={styles.half}>{up ? <View style={[styles.fill, { width: w, backgroundColor: GAIN }]} /> : null}</View>
              </View>
            </TouchableOpacity>
          );
        })}
    </View>
  );
}

/** Invested (grey) and current value (its colour) side by side for each slice. */
function Compare({ slices, picked, onPick, theme }) {
  const max = Math.max(...slices.map((s) => Math.max(s.value, s.invested || 0)), 1);
  return (
    <View style={styles.rows}>
      <View style={styles.keyRow}>
        <View style={[styles.keySwatch, { backgroundColor: theme.textMuted }]} />
        <Text style={[styles.keyText, { color: theme.textSecondary }]}>Invested</Text>
        <View style={[styles.keySwatch, { backgroundColor: theme.text, marginLeft: 12 }]} />
        <Text style={[styles.keyText, { color: theme.textSecondary }]}>Now (its colour)</Text>
      </View>
      {slices.map((s) => {
        const faded = picked && picked !== s.key;
        return (
          <TouchableOpacity key={s.key} onPress={() => onPick(picked === s.key ? null : s.key)} style={[styles.barRow, { opacity: faded ? 0.35 : 1 }]} accessibilityLabel={`${s.label}: invested ${inr(s.invested)}, now ${inr(s.value)}`}>
            <View style={styles.barHead}>
              <Text style={[styles.barName, { color: theme.text }]} numberOfLines={1}>
                {s.label}
              </Text>
              <Text style={[styles.barVal, { color: theme.textSecondary }]}>
                {inr(s.invested)} → <Text style={{ color: theme.text, fontWeight: '800' }}>{inr(s.value)}</Text>
              </Text>
            </View>
            <View style={[styles.thinTrack, { backgroundColor: theme.surfaceAlt }]}>
              <View style={[styles.fill, { width: `${Math.max(1, ((s.invested || 0) / max) * 100)}%`, backgroundColor: theme.textMuted }]} />
            </View>
            <View style={[styles.thinTrack, { backgroundColor: theme.surfaceAlt, marginTop: 3 }]}>
              <View style={[styles.fill, { width: `${Math.max(1, (s.value / max) * 100)}%`, backgroundColor: s.color }]} />
            </View>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

/** The picked colour's details: share, value, invested, gain, holdings. */
function Details({ slice, onPickSlice, onClose, theme }) {
  if (!slice) return null;
  const up = (slice.gain ?? 0) >= 0;
  return (
    <View style={[styles.details, { borderColor: slice.color, backgroundColor: theme.surfaceAlt }]}>
      <View style={styles.detailsHead}>
        <View style={[styles.swatchBig, { backgroundColor: slice.color }]} />
        <Text style={[styles.detailsTitle, { color: theme.text }]} numberOfLines={2}>
          {slice.label}
        </Text>
        <TouchableOpacity onPress={onClose} accessibilityLabel="Close details">
          <Ionicons name="close" size={18} color={theme.textMuted} />
        </TouchableOpacity>
      </View>
      <View style={styles.grid}>
        <View style={styles.cell}>
          <Text style={[styles.cellVal, { color: theme.text }]}>{slice.pct.toFixed(1)}%</Text>
          <Text style={[styles.cellLabel, { color: theme.textMuted }]}>of portfolio</Text>
        </View>
        <View style={styles.cell}>
          <Text style={[styles.cellVal, { color: theme.text }]}>{inr(slice.value)}</Text>
          <Text style={[styles.cellLabel, { color: theme.textMuted }]}>Current value</Text>
        </View>
        <View style={styles.cell}>
          <Text style={[styles.cellVal, { color: theme.text }]}>{slice.invested ? inr(slice.invested) : '—'}</Text>
          <Text style={[styles.cellLabel, { color: theme.textMuted }]}>Invested</Text>
        </View>
        <View style={styles.cell}>
          <Text style={[styles.cellVal, { color: slice.gain == null ? theme.text : up ? GAIN : LOSS }]}>
            {slice.gain == null ? '—' : `${up ? '▲' : '▼'} ${inr(slice.gain)}`}
          </Text>
          <Text style={[styles.cellLabel, { color: theme.textMuted }]}>Gain / loss {slice.gainPct != null ? `(${pctText(slice.gainPct)})` : ''}</Text>
        </View>
      </View>
      <Text style={[styles.cellLabel, { color: theme.textMuted }]}>
        {slice.count} holding{slice.count === 1 ? '' : 's'}
      </Text>
      {onPickSlice && !slice.other ? (
        <TouchableOpacity onPress={() => onPickSlice(slice)} style={[styles.openBtn, { borderColor: slice.color }]} accessibilityLabel={`Show ${slice.label} holdings`}>
          <Text style={[styles.openText, { color: theme.text }]}>Show {slice.label} holdings</Text>
          <Ionicons name="chevron-forward" size={15} color={theme.textMuted} />
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

/** The chart type tabs, the chart, the details of the picked colour, and (donut) the legend. */
function ChartBody({ slices, view, setView, picked, setPicked, size, surface, onPickSlice, theme }) {
  const sel = slices.find((s) => s.key === picked) || null;
  const props = { slices, picked, onPick: setPicked, theme };
  return (
    <>
      <View style={[styles.tabs, { backgroundColor: theme.surfaceAlt }]}>
        {VIEWS.map((v) => {
          const on = v.key === view;
          return (
            <TouchableOpacity
              key={v.key}
              onPress={() => setView(v.key)}
              style={[styles.tab, on && { backgroundColor: surface }]}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${v.a11y || v.label} chart`}
            >
              <Ionicons name={v.icon} size={14} color={on ? theme.text : theme.textMuted} />
              <Text style={[styles.tabText, { color: on ? theme.text : theme.textMuted }]} numberOfLines={1}>
                {v.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {view === 'bars' ? <Bars {...props} /> : view === 'returns' ? <Returns {...props} /> : view === 'compare' ? <Compare {...props} /> : <Donut {...props} size={size} surface={surface} />}
      {sel ? (
        <Details slice={sel} onPickSlice={onPickSlice} onClose={() => setPicked(null)} theme={theme} />
      ) : (
        <View style={styles.hintRow}>
          <Ionicons name="hand-left-outline" size={12} color={theme.textMuted} />
          <Text style={[styles.hint, { color: theme.textMuted }]}>Tap a colour to see its details</Text>
        </View>
      )}
      {view === 'donut' ? (
        <View style={styles.legend}>
          {slices.map((s) => {
            const on = picked === s.key;
            return (
              <TouchableOpacity
                key={s.key}
                onPress={() => setPicked(on ? null : s.key)}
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
      ) : null}
    </>
  );
}

/**
 * My Investments chart card: donut, bars, returns or invested vs now, with
 * the details of a tapped colour, and a full-screen view.
 */
export default function PortfolioChart({ slices, title, onPickSlice }) {
  const { theme, isDark } = useTheme();
  const [view, setViewState] = useState(lastView);
  const [picked, setPicked] = useState(null);
  const [full, setFull] = useState(false);
  const surface = isDark ? '#232328' : '#FFFFFF';
  const setView = (v) => {
    lastView = v;
    setViewState(v);
  };
  const body = { slices, view, setView, picked, setPicked, surface, theme };
  const pickAndClose = onPickSlice
    ? (s) => {
        setFull(false);
        onPickSlice(s);
      }
    : undefined;

  return (
    <View style={[styles.card, { backgroundColor: surface, borderColor: theme.border }]}>
      <View style={styles.head}>
        <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
          {title}
        </Text>
        <TouchableOpacity onPress={() => setFull(true)} style={styles.iconBtn} accessibilityLabel="Open the chart full screen">
          <Ionicons name="expand-outline" size={20} color={theme.textSecondary} />
        </TouchableOpacity>
      </View>
      <ChartBody {...body} size={176} onPickSlice={onPickSlice} />

      <Modal visible={full} animationType="slide" onRequestClose={() => setFull(false)} presentationStyle="fullScreen">
        <SafeAreaView style={[styles.fullWrap, { backgroundColor: surface }]}>
          <View style={[styles.head, styles.fullHead]}>
            <Text style={[styles.fullTitle, { color: theme.text }]} numberOfLines={2}>
              {title}
            </Text>
            <TouchableOpacity onPress={() => setFull(false)} style={styles.iconBtn} accessibilityLabel="Close full screen">
              <Ionicons name="contract-outline" size={22} color={theme.text} />
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={styles.fullBody}>
            <ChartBody {...body} size={270} onPickSlice={pickAndClose} />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: 1, padding: 14, marginBottom: 12, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontSize: 15, fontWeight: '800' },
  iconBtn: { padding: 4 },
  tabs: { flexDirection: 'row', borderRadius: 12, padding: 3, gap: 2 },
  tab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, borderRadius: 10, paddingVertical: 7, paddingHorizontal: 4 },
  tabText: { fontSize: 11, fontWeight: '700', flexShrink: 1 },
  center: { alignItems: 'center' },
  abs: { position: 'absolute', left: 0, top: 0 },
  hole: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  holeValue: { fontWeight: '800' },
  holeLabel: { fontSize: 10, textAlign: 'center', marginTop: 2 },
  rows: { gap: 10 },
  barRow: { gap: 4 },
  barHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barName: { flex: 1, fontSize: 13, fontWeight: '700' },
  barVal: { fontSize: 12 },
  track: { height: 12, borderRadius: 4, overflow: 'hidden' },
  thinTrack: { height: 7, borderRadius: 4, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 4 },
  fillLeft: { alignSelf: 'flex-end' },
  diverge: { flexDirection: 'row', alignItems: 'center', height: 12 },
  half: { flex: 1, height: 12 },
  zero: { width: 1, height: 16 },
  nameWithDot: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  keyRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  keySwatch: { width: 10, height: 10, borderRadius: 3 },
  keyText: { fontSize: 11 },
  empty: { fontSize: 13, textAlign: 'center', paddingVertical: 16 },
  details: { borderWidth: 1.5, borderRadius: 14, padding: 12, gap: 8 },
  detailsHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  swatchBig: { width: 14, height: 14, borderRadius: 4 },
  detailsTitle: { flex: 1, fontSize: 15, fontWeight: '800' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 },
  cell: { width: '50%' },
  cellVal: { fontSize: 15, fontWeight: '800' },
  cellLabel: { fontSize: 11, marginTop: 1 },
  openBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, borderWidth: 1, borderRadius: 10, paddingVertical: 8 },
  openText: { fontSize: 13, fontWeight: '700' },
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: 4, justifyContent: 'center' },
  hint: { fontSize: 11 },
  legend: { gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, paddingHorizontal: 6, borderRadius: 8 },
  swatch: { width: 12, height: 12, borderRadius: 3 },
  label: { flex: 1, fontSize: 13, fontWeight: '600' },
  val: { fontSize: 12 },
  pct: { width: 50, textAlign: 'right', fontSize: 13, fontWeight: '800' },
  fullWrap: { flex: 1 },
  fullHead: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
  fullTitle: { flex: 1, fontSize: 20, fontWeight: '800' },
  fullBody: { paddingHorizontal: 20, paddingBottom: 40, gap: 14 },
});
