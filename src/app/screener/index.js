import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, SafeAreaView, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Header from '../../components/Header';
import HScroll from '../../components/HScroll';
import { useTheme } from '../../hooks/useTheme';
import { useSyncedCollection } from '../../hooks/useSyncedCollection';
import { evaluateSymbol, fetchScreener } from '../../services/api';
import { SCREENS, SCREEN_GROUPS, runScreens, screenCounts } from '../../engine/screener';
import { marketConfig, withMarketChanges } from '../../utils/engineMarket';
import { MAX_WATCHLIST } from '../../utils/watchlistPackages';

const SAVED_KEY = '@diarybyte_screener';
const GREEN = '#2DA44E';
const RED = '#E5383B';
const BLUE = '#0A84FF';

// How each figure reads next to a result.
const FIELD = {
  chg1d: { label: 'Today', fmt: (v) => `${v > 0 ? '+' : ''}${v}%`, signed: true },
  chg5d: { label: '1 week', fmt: (v) => `${v > 0 ? '+' : ''}${v}%`, signed: true },
  chg1m: { label: '1 month', fmt: (v) => `${v > 0 ? '+' : ''}${v}%`, signed: true },
  chg3m: { label: '3 months', fmt: (v) => `${v > 0 ? '+' : ''}${v}%`, signed: true },
  chg1y: { label: '1 year', fmt: (v) => `${v > 0 ? '+' : ''}${v}%`, signed: true },
  fromHigh: { label: 'From 52W high', fmt: (v) => `${v}%`, signed: true },
  fromLow: { label: 'Above 52W low', fmt: (v) => `+${v}%` },
  volRatio: { label: 'Volume', fmt: (v) => `${v}× avg` },
  rsi: { label: 'RSI', fmt: (v) => String(v) },
  gapPct: { label: 'Gap', fmt: (v) => `${v > 0 ? '+' : ''}${v}%`, signed: true },
  atrPct: { label: 'Daily range', fmt: (v) => `${v}%` },
  pe: { label: 'P/E', fmt: (v) => String(v) },
  pb: { label: 'P/B', fmt: (v) => String(v) },
  roe: { label: 'ROE', fmt: (v) => `${v}%` },
  earningsGrowth: { label: 'Profit growth', fmt: (v) => `${v > 0 ? '+' : ''}${v}%`, signed: true },
  revenueGrowth: { label: 'Sales growth', fmt: (v) => `${v > 0 ? '+' : ''}${v}%`, signed: true },
  debtToEquity: { label: 'Debt / equity', fmt: (v) => `${v}%` },
  dividendYield: { label: 'Dividend yield', fmt: (v) => `${v}%` },
  marketCapCr: { label: 'Market cap', fmt: (v) => `₹${Math.round(v).toLocaleString('en-IN')} Cr` },
};
const DETAIL_PRICE = ['chg1d', 'chg5d', 'chg1m', 'chg3m', 'chg1y', 'fromHigh', 'fromLow', 'volRatio', 'rsi', 'atrPct'];
const DETAIL_FUND = ['pe', 'pb', 'roe', 'earningsGrowth', 'revenueGrowth', 'debtToEquity', 'dividendYield', 'marketCapCr'];

const fmtField = (key, v) => (v == null || !Number.isFinite(v) ? '—' : FIELD[key].fmt(v));
const fieldColor = (key, v, theme) => (FIELD[key]?.signed && Number.isFinite(v) ? (v >= 0 ? GREEN : RED) : theme.text);
const ago = (iso, now) => {
  if (!iso || !now) return '';
  const mins = Math.round((now - Date.parse(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} days ago`;
};
const errorText = (e) =>
  e?.status === 'guest' ? 'Sign in to use the screener. It runs on your server.' : e?.status === 404 ? 'The server needs updating first (redeploy it on Render).' : e?.serverMessage || "Couldn't reach the server. Try again.";
const STATE_TEXT = { 'BUY CANDIDATE': 'BUY entry now', 'SELL CANDIDATE': 'SELL entry now', WAIT: 'WAIT', 'NO TRADE': 'NO TRADE' };

function Flag({ on, label, theme }) {
  return (
    <View style={[styles.flag, { backgroundColor: on ? `${GREEN}1F` : theme.surfaceAlt }]}>
      <Ionicons name={on ? 'checkmark' : 'close'} size={11} color={on ? GREEN : theme.textMuted} />
      <Text style={[styles.flagText, { color: on ? GREEN : theme.textMuted }]}>{label}</Text>
    </View>
  );
}

function ResultRow({ r, show, open, onToggle, onWatch, inWatch, theme }) {
  const [engine, setEngine] = useState(null);
  const check = () => {
    setEngine({ loading: true });
    evaluateSymbol(`${r.symbol}.NS`, 'NSE')
      .then((ev) => setEngine({ ev }))
      .catch((e) => setEngine({ error: errorText(e) }));
  };
  return (
    <View style={[styles.row, { backgroundColor: theme.surface, borderColor: open ? BLUE : theme.border }]}>
      <TouchableOpacity onPress={onToggle} style={styles.rowTop} accessibilityLabel={`${r.symbol}: show details`}>
        <View style={styles.flex}>
          <Text style={[styles.sym, { color: theme.text }]}>
            {r.symbol}
            {r.mine ? <Text style={{ color: GREEN }}> · held</Text> : r.watch ? <Text style={{ color: BLUE }}> · watchlist</Text> : null}
          </Text>
          <Text style={[styles.tiny, { color: theme.textMuted }]} numberOfLines={1}>
            {r.name}
          </Text>
        </View>
        <View style={styles.right}>
          <Text style={[styles.price, { color: theme.text }]}>₹{Number(r.price).toLocaleString('en-IN')}</Text>
          <Text style={[styles.tiny, { color: fieldColor('chg1d', r.chg1d, theme), fontWeight: '700' }]}>{fmtField('chg1d', r.chg1d)}</Text>
        </View>
        {show && show !== 'chg1d' ? (
          <View style={[styles.metric, { backgroundColor: theme.surfaceAlt }]}>
            <Text style={[styles.metricVal, { color: fieldColor(show, r[show], theme) }]}>{fmtField(show, r[show])}</Text>
            <Text style={[styles.metricLabel, { color: theme.textMuted }]}>{FIELD[show].label}</Text>
          </View>
        ) : null}
      </TouchableOpacity>
      {open ? (
        <View style={styles.detail}>
          <View style={styles.grid}>
            {DETAIL_PRICE.map((k) => (
              <View key={k} style={styles.cell}>
                <Text style={[styles.cellVal, { color: fieldColor(k, r[k], theme) }]}>{fmtField(k, r[k])}</Text>
                <Text style={[styles.cellLabel, { color: theme.textMuted }]}>{FIELD[k].label}</Text>
              </View>
            ))}
          </View>
          <View style={styles.flags}>
            <Flag on={r.aboveEma20} label="Above 20 EMA" theme={theme} />
            <Flag on={r.aboveEma50} label="Above 50 EMA" theme={theme} />
            <Flag on={r.aboveEma200} label="Above 200 EMA" theme={theme} />
            <Flag on={r.breakout20} label="20-day breakout" theme={theme} />
          </View>
          {DETAIL_FUND.some((k) => r[k] != null) ? (
            <View style={styles.grid}>
              {DETAIL_FUND.map((k) => (
                <View key={k} style={styles.cell}>
                  <Text style={[styles.cellVal, { color: fieldColor(k, r[k], theme) }]}>{fmtField(k, r[k])}</Text>
                  <Text style={[styles.cellLabel, { color: theme.textMuted }]}>{FIELD[k].label}</Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={[styles.tiny, { color: theme.textMuted }]}>Fundamentals not available for this stock yet.</Text>
          )}
          <Text style={[styles.tiny, { color: theme.textMuted }]}>
            52W range ₹{r.low52} – ₹{r.high52}
          </Text>
          {engine?.ev ? (
            <Text style={[styles.engine, { color: /CANDIDATE/.test(engine.ev.state) ? GREEN : theme.text }]}>
              Engine (5-min): {STATE_TEXT[engine.ev.state] || engine.ev.state} · score long {engine.ev.score?.long} / short {engine.ev.score?.short}
            </Text>
          ) : engine?.error ? (
            <Text style={[styles.tiny, { color: RED }]}>{engine.error}</Text>
          ) : null}
          <View style={styles.actions}>
            <TouchableOpacity onPress={check} disabled={engine?.loading} style={[styles.action, { borderColor: theme.border }]} accessibilityLabel={`Check ${r.symbol} with the engine`}>
              {engine?.loading ? <ActivityIndicator size="small" color={BLUE} /> : <Ionicons name="pulse-outline" size={15} color={BLUE} />}
              <Text style={[styles.actionText, { color: BLUE }]}>Check with engine</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={onWatch} disabled={inWatch} style={[styles.action, { borderColor: theme.border, opacity: inWatch ? 0.5 : 1 }]} accessibilityLabel={`Add ${r.symbol} to the watchlist`}>
              <Ionicons name={inWatch ? 'checkmark' : 'add'} size={15} color={GREEN} />
              <Text style={[styles.actionText, { color: GREEN }]}>{inWatch ? 'On watchlist' : 'Add to watchlist'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/**
 * Stock Screener: ready-made screens (breakouts, volume, price moves,
 * technicals, financials) over ~100–200 NSE stocks the server scans. Pick
 * one or more (all must match), then research or add to the watchlist.
 */
export default function ScreenerScreen() {
  const { theme } = useTheme();
  const { items: configDocs, persist: persistConfig } = useSyncedCollection('tradingconfig', '@diarybyte_tradingconfig');
  const { watchlist } = marketConfig(configDocs, 'NSE');
  const [data, setData] = useState(null);
  const [state, setState] = useState({ loading: true, error: null });
  const [group, setGroup] = useState('breakouts');
  const [picked, setPicked] = useState(['breakout']);
  const [mineOnly, setMineOnly] = useState(false);
  const [openSym, setOpenSym] = useState(null);
  const [now, setNow] = useState(0);
  const [note, setNote] = useState(null);

  const load = useCallback(async (refresh) => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const d = await fetchScreener(refresh);
      setData(d);
      AsyncStorage.setItem(SAVED_KEY, JSON.stringify(d)).catch(() => {});
      setState({ loading: false, error: null });
    } catch (e) {
      setState({ loading: false, error: errorText(e) });
    }
    setNow(Date.now());
  }, []);

  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(SAVED_KEY)
      .then((raw) => live && raw && setData(JSON.parse(raw)))
      .catch(() => {})
      .finally(() => live && load(false));
    return () => {
      live = false;
    };
  }, [load]);

  // While the server scans, check back every 20 seconds.
  useEffect(() => {
    if (!data?.refreshing) return undefined;
    const t = setTimeout(() => load(false), 20000);
    return () => clearTimeout(t);
  }, [data, load]);

  const rows = (data?.rows || []).filter((r) => !mineOnly || r.mine || r.watch);
  const counts = screenCounts(rows);
  const results = runScreens(rows, picked);
  const first = SCREENS.find((s) => s.key === picked[0]);
  const groupScreens = SCREENS.filter((s) => s.group === group);
  const fundOk = (data?.rows || []).some((r) => r.pe != null || r.roe != null);

  const toggle = (key) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key]));
  const pickGroup = (g) => {
    setGroup(g);
    if (!picked.length) setPicked([SCREENS.find((s) => s.group === g).key]);
  };
  const addToWatch = (sym) => {
    const s = `${sym}.NS`;
    if (watchlist.includes(s)) return;
    if (watchlist.length >= MAX_WATCHLIST) {
      setNote(`Your watchlist is full (${MAX_WATCHLIST}). Remove one in My Trading first.`);
      return;
    }
    persistConfig(withMarketChanges(configDocs, 'NSE', { watchlist: [...watchlist, s], activePackage: null }));
    setNote(`${sym} added to your watchlist: the engine scans it every 5 minutes.`);
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
      <Header title="Stock Screener" subtitle="Find stocks to research, not random picks" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <HScroll contentContainerStyle={styles.chips}>
          {SCREEN_GROUPS.map((g) => {
            const on = g.key === group;
            return (
              <TouchableOpacity
                key={g.key}
                onPress={() => pickGroup(g.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={[styles.groupChip, { backgroundColor: on ? BLUE : theme.surface, borderColor: on ? BLUE : theme.border }]}
              >
                <Ionicons name={g.icon} size={14} color={on ? '#FFF' : theme.text} />
                <Text style={[styles.groupText, { color: on ? '#FFF' : theme.text }]}>{g.label}</Text>
              </TouchableOpacity>
            );
          })}
        </HScroll>

        <View style={styles.screens}>
          {groupScreens.map((s) => {
            const on = picked.includes(s.key);
            return (
              <TouchableOpacity
                key={s.key}
                onPress={() => toggle(s.key)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                style={[styles.screen, { backgroundColor: on ? `${BLUE}18` : theme.surface, borderColor: on ? BLUE : theme.border }]}
              >
                <View style={styles.flex}>
                  <Text style={[styles.screenLabel, { color: theme.text }]}>{s.label}</Text>
                  <Text style={[styles.tiny, { color: theme.textMuted }]}>{s.desc}</Text>
                </View>
                <Text style={[styles.count, { color: on ? BLUE : theme.textSecondary }]}>{data ? counts[s.key] : '–'}</Text>
                <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? BLUE : theme.textMuted} />
              </TouchableOpacity>
            );
          })}
        </View>
        {group === 'financial' && data && !fundOk ? (
          <Text style={[styles.tiny, { color: theme.textMuted }]}>
            Fundamentals aren’t in yet{data.fundamentals?.error ? ` (${data.fundamentals.error})` : ''}. They’re read once a day; financial screens fill in after that.
          </Text>
        ) : null}

        <View style={styles.bar}>
          <Text style={[styles.barText, { color: theme.text }]}>
            {picked.length ? `${results.length} match${picked.length > 1 ? ` all ${picked.length}` : ''}` : 'Pick a screen'}
          </Text>
          {picked.length > 1 ? (
            <TouchableOpacity onPress={() => setPicked([])} accessibilityLabel="Clear screens">
              <Text style={[styles.link, { color: BLUE }]}>Clear</Text>
            </TouchableOpacity>
          ) : null}
          <View style={styles.flex} />
          <Text style={[styles.tiny, { color: theme.textMuted }]}>Mine only</Text>
          <Switch value={mineOnly} onValueChange={setMineOnly} accessibilityLabel="Only my holdings and watchlist" />
        </View>
        {picked.length > 1 ? (
          <Text style={[styles.tiny, { color: theme.textMuted, marginBottom: 6 }]}>
            {SCREENS.filter((s) => picked.includes(s.key))
              .map((s) => s.label)
              .join('  +  ')}
          </Text>
        ) : null}
        {note ? <Text style={[styles.note, { color: theme.textSecondary }]}>{note}</Text> : null}

        {results.map((r) => (
          <ResultRow
            key={r.symbol}
            r={r}
            show={first?.show}
            open={openSym === r.symbol}
            onToggle={() => setOpenSym((s) => (s === r.symbol ? null : r.symbol))}
            onWatch={() => addToWatch(r.symbol)}
            inWatch={watchlist.includes(`${r.symbol}.NS`)}
            theme={theme}
          />
        ))}
        {data && picked.length && !results.length ? (
          <Text style={[styles.empty, { color: theme.textMuted }]}>No stocks match right now. Try another screen, or fewer at once.</Text>
        ) : null}
        {!data && state.loading ? <ActivityIndicator color={BLUE} style={styles.spin} /> : null}

        <View style={[styles.status, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <View style={styles.statusRow}>
            {state.loading || data?.refreshing ? <ActivityIndicator size="small" color={BLUE} /> : <Ionicons name="time-outline" size={15} color={theme.textMuted} />}
            <Text style={[styles.tiny, styles.flex, { color: state.error ? RED : theme.textMuted }]}>
              {state.error ||
                (data?.refreshing
                  ? 'Scanning the market… takes a few minutes; results update by themselves.'
                  : data?.fetchedAt
                    ? `${data.rows.length} stocks (${data.universe}) · updated ${ago(data.fetchedAt, now)}`
                    : 'First scan starting on the server…')}
            </Text>
            <TouchableOpacity onPress={() => load(true)} disabled={state.loading || data?.refreshing} accessibilityLabel="Scan again">
              <Text style={[styles.link, { color: BLUE, opacity: state.loading || data?.refreshing ? 0.4 : 1 }]}>Scan now</Text>
            </TouchableOpacity>
          </View>
          <Text style={[styles.tiny, { color: theme.textMuted }]}>
            Daily candles; updated hourly in market hours and after the close. Your watchlist and linked holdings are always included. A screen finds stocks to research; it
            isn’t a buy or sell call.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 20, paddingBottom: 40 },
  flex: { flex: 1 },
  chips: { gap: 8, paddingBottom: 10 },
  groupChip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
  groupText: { fontSize: 13, fontWeight: '700' },
  screens: { gap: 6, marginBottom: 8 },
  screen: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 9 },
  screenLabel: { fontSize: 14, fontWeight: '700' },
  count: { fontSize: 15, fontWeight: '800', minWidth: 24, textAlign: 'right' },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 8 },
  barText: { fontSize: 15, fontWeight: '800' },
  link: { fontSize: 13, fontWeight: '800' },
  note: { fontSize: 12, marginBottom: 8 },
  row: { borderWidth: 1, borderRadius: 16, marginBottom: 8, overflow: 'hidden' },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  sym: { fontSize: 15, fontWeight: '800' },
  right: { alignItems: 'flex-end' },
  price: { fontSize: 14, fontWeight: '700' },
  metric: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4, alignItems: 'center', minWidth: 70 },
  metricVal: { fontSize: 13, fontWeight: '800' },
  metricLabel: { fontSize: 10 },
  detail: { paddingHorizontal: 12, paddingBottom: 12, gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 },
  cell: { width: '33.33%' },
  cellVal: { fontSize: 13, fontWeight: '800' },
  cellLabel: { fontSize: 10, marginTop: 1 },
  flags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  flag: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 },
  flagText: { fontSize: 11, fontWeight: '700' },
  engine: { fontSize: 13, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderWidth: 1, borderRadius: 12, paddingVertical: 9 },
  actionText: { fontSize: 13, fontWeight: '700' },
  tiny: { fontSize: 11, lineHeight: 15 },
  empty: { fontSize: 14, textAlign: 'center', marginVertical: 20 },
  spin: { marginVertical: 20 },
  status: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 6, marginTop: 8 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
