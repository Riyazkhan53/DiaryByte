import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Header from '../../components/Header';
import HScroll from '../../components/HScroll';
import { useTheme } from '../../hooks/useTheme';
import { todayKey } from '../../utils/autopay';
import { actionHeadline, actionsFor, buyWindow, shortDate, typeCounts, typeMeta } from '../../utils/stockInfo';
import { loadStockInfo, readSavedStockInfo } from '../../services/stockInfo';

const GREEN = '#2DA44E';
const RED = '#E5383B';

const TABS = [
  { key: 'buybacks', label: 'Buybacks', icon: 'repeat' },
  { key: 'mine', label: 'My stocks', icon: 'briefcase-outline' },
  { key: 'all', label: 'All actions', icon: 'list' },
  { key: 'news', label: 'News', icon: 'newspaper-outline' },
];

const SOURCE_LINKS = [
  { label: 'NSE corporate actions', url: 'https://www.nseindia.com/companies-listing/corporate-filings-actions' },
  { label: 'BSE corporate actions', url: 'https://www.bseindia.com/corporates/corporate_act.aspx' },
  { label: 'Chittorgarh buybacks', url: 'https://www.chittorgarh.com/report/latest-buyback-issues-in-india/80/' },
  { label: 'SEBI filings (buyback offers)', url: 'https://www.sebi.gov.in/filings/buybacks.html' },
];

const ago = (iso, now) => {
  if (!iso || !now) return '';
  const mins = Math.round((now - Date.parse(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} days ago`;
};
const errorText = (e) =>
  e?.status === 'guest'
    ? 'Sign in to use Stock Info. It needs the server.'
    : e?.status === 404
      ? 'The server needs updating first (redeploy it on Render).'
      : e?.serverMessage || "Couldn't reach the server. Try again.";

function Row({ label, value, theme, strong, color }) {
  if (value == null || value === '') return null;
  return (
    <View style={styles.row}>
      <Text style={[styles.rowLabel, { color: theme.textMuted }]}>{label}</Text>
      <Text style={[styles.rowValue, { color: color || theme.text }, strong && styles.strong]}>{value}</Text>
    </View>
  );
}

function ActionCard({ a, today, theme }) {
  const meta = typeMeta(a.type);
  const win = buyWindow(a, today);
  const head = actionHeadline(a);
  const winColor = win.missed ? theme.textMuted : win.urgent ? RED : win.board ? '#5C6BC0' : GREEN;
  const tender = a.openDate || a.closeDate ? `${shortDate(a.openDate, today)} – ${shortDate(a.closeDate, today)}` : null;
  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: a.mine ? meta.color : theme.border, shadowColor: theme.shadow }]}>
      <View style={styles.cardTop}>
        <Text style={styles.emoji}>{meta.emoji}</Text>
        <View style={styles.flex}>
          <Text style={[styles.name, { color: theme.text }]} numberOfLines={2}>
            {a.company}
          </Text>
          <Text style={[styles.tiny, { color: theme.textMuted }]} numberOfLines={2}>
            {[a.symbol ? a.symbol.replace(/\.(NS|BO)$/i, '') : null, a.subject].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <View style={styles.badges}>
          <View style={[styles.badge, { backgroundColor: `${meta.color}22` }]}>
            <Text style={[styles.badgeText, { color: meta.color }]}>{meta.label}</Text>
          </View>
          {a.mine ? (
            <View style={[styles.badge, { backgroundColor: `${GREEN}22` }]}>
              <Text style={[styles.badgeText, { color: GREEN }]}>Yours</Text>
            </View>
          ) : null}
        </View>
      </View>
      <View style={[styles.window, { backgroundColor: `${winColor}14` }]}>
        <Ionicons name={win.missed ? 'time-outline' : win.board ? 'people-outline' : 'alarm-outline'} size={16} color={winColor} />
        <Text style={[styles.windowText, { color: winColor }]}>{win.label}</Text>
      </View>
      {head ? <Row label={a.type === 'buyback' ? 'Buyback price' : a.type === 'dividend' ? 'Dividend' : 'Ratio'} value={head} theme={theme} strong /> : null}
      {a.price ? <Row label="Market price" value={`₹${Number(a.price).toLocaleString('en-IN')}`} theme={theme} /> : null}
      {a.premiumPct != null ? (
        <Row label="Premium" value={`${a.premiumPct > 0 ? '+' : ''}${a.premiumPct}% over market`} theme={theme} strong color={a.premiumPct > 0 ? GREEN : RED} />
      ) : null}
      {a.sizeCr ? <Row label="Issue size" value={`₹${Number(a.sizeCr).toLocaleString('en-IN')} Cr`} theme={theme} /> : null}
      {a.method ? <Row label="Route" value={a.method} theme={theme} /> : null}
      {a.meetingDate ? <Row label="Board meeting" value={shortDate(a.meetingDate, today)} theme={theme} strong /> : null}
      {a.stage === 'board' ? null : <Row label="Record date" value={shortDate(a.recordDate, today)} theme={theme} strong />}
      {a.exDate && a.exDate !== a.recordDate ? <Row label="Ex-date" value={shortDate(a.exDate, today)} theme={theme} /> : null}
      {tender ? <Row label="Tender window" value={tender} theme={theme} /> : null}
      <Text style={[styles.tiny, { color: theme.textMuted, marginTop: 4 }]}>From {(a.sources || [a.source]).filter(Boolean).join(', ')}</Text>
    </View>
  );
}

function NewsItem({ n, now, theme }) {
  return (
    <TouchableOpacity onPress={() => Linking.openURL(n.url).catch(() => {})} style={[styles.news, { borderColor: theme.border }]} accessibilityLabel={n.title}>
      <Text style={[styles.newsTitle, { color: theme.text }]} numberOfLines={3}>
        {n.title}
      </Text>
      <View style={styles.newsMeta}>
        {(n.tags || []).map((t) => (
          <View key={t} style={[styles.tag, { backgroundColor: t === 'buyback' ? `${GREEN}22` : theme.surfaceAlt }]}>
            <Text style={[styles.tagText, { color: t === 'buyback' ? GREEN : theme.textSecondary }]}>{t}</Text>
          </View>
        ))}
        <Text style={[styles.tiny, { color: theme.textMuted, flexShrink: 1 }]} numberOfLines={1}>
          {[n.source, ago(n.publishedAt, now)].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

export default function StockInfoScreen() {
  const { theme } = useTheme();
  const [data, setData] = useState(null);
  const [state, setState] = useState({ loading: true, error: null });
  const [tab, setTab] = useState('buybacks');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState(null);
  const [now, setNow] = useState(0);
  const today = todayKey();

  const load = useCallback(async (refresh) => {
    setState({ loading: true, error: null });
    try {
      const fresh = await loadStockInfo(refresh);
      setData(fresh);
      setState({ loading: false, error: null });
    } catch (error) {
      setState({ loading: false, error: errorText(error) });
    }
    setNow(Date.now());
  }, []);

  useEffect(() => {
    let live = true;
    readSavedStockInfo().then((saved) => {
      if (!live) return;
      if (saved) setData(saved);
      setNow(Date.now());
      load(false);
    });
    return () => {
      live = false;
    };
  }, [load]);

  const actions = useMemo(() => data?.actions || [], [data]);
  const counts = useMemo(
    () => ({ buybacks: actionsFor(actions, 'buybacks').length, mine: actionsFor(actions, 'mine').length, all: actions.length, news: (data?.news || []).length }),
    [actions, data]
  );
  const q = query.trim().toLowerCase();
  const match = (s) => !q || String(s || '').toLowerCase().includes(q);
  const types = tab === 'all' || tab === 'mine' ? typeCounts(actionsFor(actions, tab)) : [];
  const shown = actionsFor(actions, tab, types.some((t) => t.type === typeFilter) ? typeFilter : null).filter((a) => match(a.company) || match(a.symbol) || match(a.subject));
  const news = (data?.news || []).filter((n) => match(n.title) || match(n.topic));
  const newsGroups = news.reduce((acc, n) => {
    const g = acc.find((x) => x.topic === n.topic);
    if (g) g.items.push(n);
    else acc.push({ topic: n.topic, items: [n] });
    return acc;
  }, []);
  const sources = Object.entries(data?.sources || {});
  const stocks = data?.stocks || [];

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
      <Header title="Stock Info & News" subtitle="Buybacks, record dates & news for your stocks" />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.searchRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Ionicons name="search" size={18} color={theme.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search company or symbol"
            placeholderTextColor={theme.textMuted}
            style={[styles.searchInput, { color: theme.text }]}
            accessibilityLabel="Search company or symbol"
          />
        </View>
        <HScroll contentContainerStyle={styles.chips}>
          {TABS.map((t) => {
            const on = t.key === tab;
            return (
              <TouchableOpacity
                key={t.key}
                onPress={() => setTab(t.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={[styles.chip, { backgroundColor: on ? GREEN : theme.surface, borderColor: on ? GREEN : theme.border }]}
              >
                <Ionicons name={t.icon} size={14} color={on ? '#FFF' : theme.text} />
                <Text style={[styles.chipText, { color: on ? '#FFF' : theme.text }]}>
                  {t.label} · {counts[t.key]}
                </Text>
              </TouchableOpacity>
            );
          })}
        </HScroll>

        {types.length > 1 ? (
          <HScroll contentContainerStyle={styles.chips}>
            {[{ type: null, count: actionsFor(actions, tab).length }, ...types].map((t) => {
              const on = (typeFilter || null) === t.type || (!types.some((x) => x.type === typeFilter) && t.type === null);
              const meta = t.type ? typeMeta(t.type) : null;
              return (
                <TouchableOpacity
                  key={t.type || 'all'}
                  onPress={() => setTypeFilter(t.type)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  style={[styles.typeChip, { backgroundColor: on ? theme.text : theme.surface, borderColor: on ? theme.text : theme.border }]}
                >
                  <Text style={[styles.typeChipText, { color: on ? theme.background || '#FFF' : theme.text }]}>
                    {meta ? `${meta.emoji} ${meta.label}` : 'Every type'} · {t.count}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </HScroll>
        ) : null}

        <View style={styles.statusRow}>
          {state.loading ? <ActivityIndicator size="small" color={GREEN} /> : null}
          <Text style={[styles.tiny, styles.flex, { color: state.error ? RED : theme.textMuted }]}>
            {state.error || (state.loading ? 'Checking NSE, BSE, Chittorgarh & news…' : data?.fetchedAt ? `Checked ${ago(data.fetchedAt, now)}${data.refreshing ? ' · updating in the background' : ''}` : '')}
          </Text>
          <TouchableOpacity onPress={() => load(true)} disabled={state.loading} accessibilityLabel="Check all sources now">
            <Text style={[styles.refresh, { color: GREEN, opacity: state.loading ? 0.5 : 1 }]}>Check now</Text>
          </TouchableOpacity>
        </View>

        {tab === 'news' ? (
          newsGroups.length ? (
            newsGroups.map((g) => (
              <View key={g.topic} style={styles.group}>
                <Text style={[styles.groupTitle, { color: theme.text }]}>{g.topic}</Text>
                {g.items.map((n) => (
                  <NewsItem key={n.url} n={n} now={now} theme={theme} />
                ))}
              </View>
            ))
          ) : (
            <Text style={[styles.empty, { color: theme.textMuted }]}>
              {state.loading ? '' : stocks.length ? 'No news found yet.' : 'Add stocks (with a symbol) in My Investments, or a watchlist in My Trading, to get news about them here.'}
            </Text>
          )
        ) : shown.length ? (
          shown.map((a) => <ActionCard key={a.id} a={a} today={today} theme={theme} />)
        ) : (
          <Text style={[styles.empty, { color: theme.textMuted }]}>
            {state.loading
              ? ''
              : tab === 'mine'
                ? stocks.length
                  ? `No upcoming corporate actions in your ${stocks.length} stocks.`
                  : 'Link your stocks in My Investments (or set a watchlist in My Trading) to see their dividends, bonus, splits and buybacks here.'
                : tab === 'buybacks'
                  ? 'No upcoming buybacks found right now. New ones are checked every 3 hours and sent to your phone.'
                  : 'Nothing upcoming found.'}
          </Text>
        )}

        <View style={[styles.info, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.infoTitle, { color: theme.text }]}>How not to miss one</Text>
          <Text style={[styles.line, { color: theme.textSecondary }]}>
            • Buy at least one trading day before the record date (T+1 settlement). Exchange holidays aren&apos;t counted here, so give yourself an extra day.
          </Text>
          <Text style={[styles.line, { color: theme.textSecondary }]}>
            • You get a phone reminder the evening before and on the morning of the last day to buy, for buybacks and actions in your stocks.
          </Text>
          <Text style={[styles.line, { color: theme.textSecondary }]}>
            • New buybacks are also pushed through ntfy (Settings → Trading alerts), even with DiaryByte closed.
          </Text>
          <Text style={[styles.line, { color: theme.textSecondary }]}>• Tender the shares in your broker app when the buyback window opens.</Text>
          {sources.length ? (
            <Text style={[styles.tiny, { color: theme.textMuted, marginTop: 6 }]}>
              Sources: {sources.map(([name, s]) => `${name} ${s.ok ? `✓ ${s.count}` : '✕'}`).join(' · ')}
            </Text>
          ) : null}
          <View style={styles.links}>
            {SOURCE_LINKS.map((l) => (
              <Text key={l.url} style={[styles.link, { color: '#0A84FF' }]} onPress={() => Linking.openURL(l.url).catch(() => {})} numberOfLines={1}>
                {l.label} ↗
              </Text>
            ))}
          </View>
          <Text style={[styles.tiny, { color: theme.textMuted, marginTop: 6 }]}>
            Collected from public exchange pages; check the exchange filing before you trade. Not investment advice.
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
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 10 },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 2 },
  chips: { gap: 8, paddingBottom: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  chipText: { fontSize: 13, fontWeight: '700' },
  typeChip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
  typeChipText: { fontSize: 12, fontWeight: '700' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  refresh: { fontSize: 13, fontWeight: '800' },
  card: { borderRadius: 18, borderWidth: 1, padding: 14, marginBottom: 12, gap: 4, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 4, elevation: 2 },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  emoji: { fontSize: 22 },
  name: { fontSize: 16, fontWeight: '800' },
  badges: { alignItems: 'flex-end', gap: 4 },
  badge: { borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 },
  badgeText: { fontSize: 10, fontWeight: '800' },
  window: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7, marginVertical: 6 },
  windowText: { fontSize: 13, fontWeight: '800' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 2 },
  rowLabel: { fontSize: 13 },
  rowValue: { fontSize: 13, flexShrink: 1, textAlign: 'right' },
  strong: { fontWeight: '800' },
  tiny: { fontSize: 11, lineHeight: 15 },
  line: { fontSize: 13, lineHeight: 19 },
  empty: { fontSize: 14, lineHeight: 20, textAlign: 'center', marginVertical: 24 },
  group: { marginBottom: 12 },
  groupTitle: { fontSize: 15, fontWeight: '800', marginBottom: 4 },
  news: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 9, gap: 4 },
  newsTitle: { fontSize: 14, lineHeight: 19, fontWeight: '600' },
  newsMeta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tag: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  tagText: { fontSize: 10, fontWeight: '800' },
  info: { borderRadius: 18, borderWidth: 1, padding: 14, marginTop: 8, gap: 4 },
  infoTitle: { fontSize: 15, fontWeight: '800', marginBottom: 2 },
  links: { marginTop: 6, gap: 4 },
  link: { fontSize: 13, fontWeight: '600' },
});
