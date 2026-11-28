import { useEffect, useState } from 'react';
import { ActivityIndicator, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Header from '../../components/Header';
import HScroll from '../../components/HScroll';
import TrainingSetupSheet from '../../components/TrainingSetupSheet';
import { useTheme } from '../../hooks/useTheme';
import { useSyncedCollection } from '../../hooks/useSyncedCollection';
import { evaluateSymbol, fetchStockQuotes } from '../../services/api';
import { todayKey } from '../../utils/autopay';
import { confirmAction } from '../../utils/confirm';
import { marketConfig, shortSymbol } from '../../utils/engineMarket';
import { exitReasonLabel, tradeCosts, tradePnl } from '../../utils/trades';
import {
  RESULT_COLOR,
  TRAINING_KEY,
  activeTraining,
  engineAgrees,
  trainingProgress,
  trainingResult,
  trainingSize,
  trainingTrades,
} from '../../utils/training';

const PURPLE = '#5B3FBF';
const GREEN = '#2DA44E';
const RED = '#E5383B';
const STATE_TEXT = {
  'BUY CANDIDATE': 'BUY entry',
  'SELL CANDIDATE': 'SELL entry',
  WAIT: 'WAIT',
  'NO TRADE': 'NO TRADE',
};

const inr = (n) => `${n < 0 ? '−' : ''}₹${Math.abs(Math.round(n * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const signed = (n) => `${n > 0 ? '+' : ''}${inr(n)}`;
// Whole rupees for the summary tiles, so they fit a phone's width.
const whole = (n) => `${n < 0 ? '−' : n > 0 ? '+' : ''}₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;
const netOf = (t, price) => {
  const g = tradePnl(t, price);
  return g == null ? null : g - (tradeCosts(t, price) || 0);
};
const istMinutes = (ms) => {
  const d = new Date(ms + 330 * 60000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const makeId = () => `${Date.now().toString()}-${Math.random().toString(36).slice(2, 8)}`;
const errorText = (e) => (e?.status === 'guest' ? 'Sign in: the engine runs on your server.' : e?.serverMessage || "Couldn't reach the engine. Try again.");

function Stat({ label, value, color, theme }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, { color: color || theme.text }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={[styles.statLabel, { color: theme.textMuted }]}>{label}</Text>
    </View>
  );
}

function ResultCard({ run, theme }) {
  const r = run.result;
  if (!r) return null;
  const color = RESULT_COLOR[r.level];
  const s = r.stats;
  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: color }]}>
      <View style={styles.resultHead}>
        <Ionicons name={r.level === 'ready' ? 'trophy' : r.level === 'almost' ? 'trending-up' : 'construct'} size={26} color={color} />
        <View style={styles.flex}>
          <Text style={[styles.resultLabel, { color }]}>{r.label}</Text>
          <Text style={[styles.tiny, { color: theme.textMuted }]}>
            {run.startDate} → {String(run.completedAt || '').slice(0, 10)} · {run.targetDays} days · ₹{run.capital.toLocaleString('en-IN')}
          </Text>
        </View>
        <View style={[styles.scoreBubble, { borderColor: color }]}>
          <Text style={[styles.score, { color }]}>{r.score}</Text>
          <Text style={[styles.tiny, { color: theme.textMuted }]}>/100</Text>
        </View>
      </View>
      <Text style={[styles.line, { color: theme.text }]}>{r.summary}</Text>
      <View style={styles.stats}>
        <Stat label="Net P/L" value={whole(s.net)} color={s.net >= 0 ? GREEN : RED} theme={theme} />
        <Stat label="Return" value={`${s.returnPct}%`} color={s.returnPct >= 0 ? GREEN : RED} theme={theme} />
        <Stat label="Win rate" value={`${s.winRate}%`} theme={theme} />
        <Stat label="Trades" value={`${s.trades}/${s.planned}`} theme={theme} />
      </View>
      {r.checks.map((c) => (
        <View key={c.id} style={styles.check}>
          <Ionicons name={c.pass ? 'checkmark-circle' : 'close-circle'} size={18} color={c.pass ? GREEN : RED} />
          <Text style={[styles.checkLabel, { color: theme.text }]}>{c.label}</Text>
          <Text style={[styles.checkValue, { color: theme.textSecondary }]}>{c.value}</Text>
        </View>
      ))}
      {r.improve.length ? (
        <View style={[styles.improve, { backgroundColor: `${color}12` }]}>
          <Text style={[styles.improveTitle, { color: theme.text }]}>What to improve</Text>
          {r.improve.map((tip) => (
            <Text key={tip} style={[styles.line, { color: theme.textSecondary }]}>
              • {tip}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function TradeRow({ t, price, onExit, theme }) {
  const open = t.status !== 'closed';
  const at = open ? price : t.exitPrice;
  const net = at ? netOf(t, at) : null;
  return (
    <View style={[styles.tradeRow, { borderColor: theme.border }]}>
      <View style={styles.flex}>
        <Text style={[styles.tradeName, { color: theme.text }]}>
          {t.side === 'short' ? 'SELL' : 'BUY'} {shortSymbol(t.symbol)} × {t.quantity}
          {t.engineAgreed === false ? <Text style={{ color: RED }}> · against engine</Text> : null}
        </Text>
        <Text style={[styles.tiny, { color: theme.textMuted }]}>
          {t.entryDate} · in {t.entryPrice} · stop {t.stopLoss} · target {t.target}
          {open ? (price ? ` · now ${price}` : '') : ` · out ${t.exitPrice} (${exitReasonLabel(t.exitReason)})`}
        </Text>
      </View>
      {net != null ? <Text style={[styles.tradePnl, { color: net >= 0 ? GREEN : RED }]}>{signed(net)}</Text> : null}
      {open ? (
        <TouchableOpacity onPress={() => onExit(t, price)} disabled={!price} style={[styles.exitBtn, { borderColor: theme.border, opacity: price ? 1 : 0.4 }]} accessibilityLabel={`Exit ${t.symbol} now`}>
          <Text style={[styles.exitText, { color: theme.text }]}>Exit</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

/**
 * Trading Training: practice trades with the signal engine within your
 * limits (days, trades a day, capital), then a verdict on real trading.
 */
export default function TrainingScreen() {
  const { theme } = useTheme();
  const { items: runs, persist: persistRuns } = useSyncedCollection('training', TRAINING_KEY);
  const { items: trades, persist: persistTrades } = useSyncedCollection('trades', '@diarybyte_trades');
  const { items: configDocs } = useSyncedCollection('tradingconfig', '@diarybyte_tradingconfig');
  const { config: engineConfig, watchlist } = marketConfig(configDocs, 'NSE');
  const run = activeTraining(runs);
  const [sheet, setSheet] = useState(false);
  const [clock, setClock] = useState(0);
  const [symbol, setSymbol] = useState('');
  const [check, setCheck] = useState({ loading: false, error: null, ev: null, symbol: null });
  const [prices, setPrices] = useState({});
  const today = todayKey();

  useEffect(() => {
    const tick = () => setClock(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 60000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);

  const progress = run ? trainingProgress(run, trades, today, istMinutes(clock)) : null;
  const list = run ? trainingTrades(trades, run) : [];
  const openSymbols = [...new Set(list.filter((t) => t.status !== 'closed').map((t) => t.symbol))].join(',');

  // Live prices for open training trades (the server closes them at the stop / target / 3:20 PM).
  useEffect(() => {
    if (!openSymbols) return undefined;
    let live = true;
    const load = () =>
      fetchStockQuotes(openSymbols.split(','))
        .then((r) => live && setPrices(Object.fromEntries(Object.entries(r.quotes || {}).map(([k, q]) => [k, q.price]))))
        .catch(() => {});
    load();
    const timer = setInterval(load, 60000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [openSymbols]);

  const closedNet = list.filter((t) => t.status === 'closed' && t.exitPrice > 0).reduce((s, t) => s + (netOf(t, t.exitPrice) || 0), 0);
  const openNet = list.filter((t) => t.status !== 'closed').reduce((s, t) => s + (netOf(t, prices[t.symbol]) || 0), 0);
  const past = runs.filter((r) => r.status === 'completed' && r.result).sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)));

  const ask = (raw) => {
    const s = String(raw || symbol).trim().toUpperCase();
    if (!s) return;
    const sym = /\.(NS|BO)$/.test(s) ? s : `${s}.NS`;
    setSymbol(shortSymbol(sym));
    setCheck({ loading: true, error: null, ev: null, symbol: sym });
    evaluateSymbol(sym, 'NSE')
      .then((ev) => setCheck({ loading: false, error: null, ev, symbol: sym }))
      .catch((e) => setCheck({ loading: false, error: errorText(e), ev: null, symbol: sym }));
  };

  const ev = check.ev;
  const plan = ev?.plan;
  const side = plan?.side || ev?.side || 'long';
  const size = run && plan?.entry && plan?.stop ? trainingSize(run, engineConfig, { side, entry: plan.entry, stop: plan.stop }) : null;
  const agrees = engineAgrees(ev, side);
  const marketOpen = !!ev?.data?.marketOpen;

  const take = () => {
    const now = new Date().toISOString();
    const trade = {
      id: makeId(),
      symbol: check.symbol,
      name: shortSymbol(check.symbol),
      market: 'IN',
      side,
      entryPrice: plan.entry,
      quantity: size.quantity,
      stopLoss: plan.stop,
      target: plan.target,
      entryDate: today,
      status: 'open',
      autoClose: true,
      training: run.id,
      engineState: ev.state,
      engineSide: ev.side,
      engineScore: ev.score?.[side] ?? null,
      engineAgreed: agrees,
      plan: `Training · engine ${ev.state} (${ev.ruleVersion}) · long ${ev.score?.long}, short ${ev.score?.short}`,
      createdAt: now,
      updatedAt: now,
    };
    persistTrades([trade, ...trades]);
    setCheck({ loading: false, error: null, ev: null, symbol: null });
    setSymbol('');
  };
  const confirmTake = () =>
    agrees
      ? take()
      : confirmAction(
          'Trade against the engine?',
          `The engine says ${STATE_TEXT[ev.state] || ev.state}, not a ${side === 'short' ? 'SELL' : 'BUY'} entry. It counts against "Followed the engine" in your result.`,
          'Take it anyway',
          take
        );

  const exit = (t, price) =>
    confirmAction('Exit this trade?', `Close ${shortSymbol(t.symbol)} at ${price} now (before the stop or target).`, 'Exit now', () => {
      const now = new Date().toISOString();
      persistTrades(trades.map((x) => (x.id === t.id ? { ...x, status: 'closed', exitPrice: price, exitDate: today, exitReason: 'manual', updatedAt: now } : x)));
    });

  const finish = () => {
    const result = trainingResult(run, trades);
    const now = new Date().toISOString();
    persistRuns(runs.map((r) => (r.id === run.id ? { ...r, status: 'completed', result, completedAt: now, updatedAt: now } : r)));
  };
  const stop = () =>
    confirmAction('Stop training?', 'It ends without a verdict and My Trading opens again.', 'Stop training', () =>
      persistRuns(runs.map((r) => (r.id === run.id ? { ...r, status: 'stopped', updatedAt: new Date().toISOString() } : r)))
    );
  const start = (newRun) => {
    persistRuns([...runs, newRun]);
    setSheet(false);
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
      <Header title="Trading Training" subtitle="Practise with the engine, then get a verdict" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {!run ? (
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Ionicons name="school" size={30} color={PURPLE} />
            <Text style={[styles.h2, { color: theme.text }]}>Ready for real trading?</Text>
            <Text style={[styles.line, { color: theme.textSecondary }]}>
              Pick how many trading days, how many trades a day and how much practice capital. Take trades with the signal engine (same rules, same sizing). At the end you
              get a verdict on profit, discipline, risk and consistency, and what to improve.
            </Text>
            <TouchableOpacity onPress={() => setSheet(true)} style={[styles.primary, { backgroundColor: PURPLE }]} accessibilityLabel="Start training">
              <Text style={styles.primaryText}>Start training</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <View style={styles.rowBetween}>
                <Text style={[styles.h2, { color: theme.text }]}>
                  {progress.day} of {progress.of} days traded
                </Text>
                <Text style={[styles.tiny, { color: theme.textMuted }]}>only days you trade count</Text>
              </View>
              <View style={[styles.track, { backgroundColor: theme.surfaceAlt }]}>
                <View style={[styles.fill, { width: `${Math.round((progress.day / progress.of) * 100)}%`, backgroundColor: PURPLE }]} />
              </View>
              <View style={styles.stats}>
                <Stat label="Today" value={`${progress.todayCount}/${run.tradesPerDay}`} theme={theme} />
                <Stat label="Closed P/L" value={whole(closedNet)} color={closedNet >= 0 ? GREEN : RED} theme={theme} />
                <Stat label="Open P/L" value={progress.open.length ? whole(openNet) : '—'} color={openNet >= 0 ? GREEN : RED} theme={theme} />
                <Stat label="Capital" value={`₹${Math.round(run.capital + closedNet).toLocaleString('en-IN')}`} theme={theme} />
              </View>
            </View>

            {progress.finished ? (
              <TouchableOpacity onPress={finish} style={[styles.primary, { backgroundColor: PURPLE }]} accessibilityLabel="Get my result">
                <Text style={styles.primaryText}>Get my result</Text>
              </TouchableOpacity>
            ) : (
              <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <Text style={[styles.h3, { color: theme.text }]}>Take a trade</Text>
                {progress.canTrade ? (
                  <>
                    <View style={[styles.inputRow, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}>
                      <TextInput
                        value={symbol}
                        onChangeText={setSymbol}
                        onSubmitEditing={() => ask()}
                        autoCapitalize="characters"
                        placeholder="NSE symbol, e.g. TATAPOWER"
                        placeholderTextColor={theme.textMuted}
                        style={[styles.input, { color: theme.text }]}
                        accessibilityLabel="Stock symbol"
                      />
                      <TouchableOpacity onPress={() => ask()} style={[styles.askBtn, { backgroundColor: PURPLE }]} accessibilityLabel="Ask the engine">
                        <Text style={styles.askText}>Check</Text>
                      </TouchableOpacity>
                    </View>
                    {watchlist.length ? (
                      <HScroll contentContainerStyle={styles.chips}>
                        {watchlist.map((w) => (
                          <TouchableOpacity key={w} onPress={() => ask(w)} style={[styles.chip, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                            <Text style={[styles.chipText, { color: theme.text }]}>{shortSymbol(w)}</Text>
                          </TouchableOpacity>
                        ))}
                      </HScroll>
                    ) : null}
                    {check.loading ? <ActivityIndicator color={PURPLE} style={styles.spin} /> : null}
                    {check.error ? <Text style={[styles.line, { color: RED }]}>{check.error}</Text> : null}
                    {ev ? (
                      <View style={[styles.evBox, { backgroundColor: agrees ? `${GREEN}12` : theme.surfaceAlt }]}>
                        <Text style={[styles.evState, { color: agrees ? GREEN : theme.text }]}>
                          {shortSymbol(check.symbol)}: {STATE_TEXT[ev.state] || ev.state} · score long {ev.score?.long} / short {ev.score?.short}
                        </Text>
                        {(ev.reasons || []).slice(0, 2).map((r) => (
                          <Text key={r} style={[styles.tiny, { color: theme.textSecondary }]}>
                            • {r}
                          </Text>
                        ))}
                        {plan?.entry && plan?.stop && size?.ok ? (
                          <>
                            <Text style={[styles.line, { color: theme.text }]}>
                              {side === 'short' ? 'SELL' : 'BUY'} {size.quantity} at {plan.entry} · stop {plan.stop} · target {plan.target}
                            </Text>
                            <Text style={[styles.tiny, { color: theme.textMuted }]}>
                              Risks about {inr(size.maxLoss)} ({run.riskPct || 1}% of capital) · uses {inr(size.cashUsed)}
                            </Text>
                            {marketOpen ? (
                              <TouchableOpacity onPress={confirmTake} style={[styles.primary, { backgroundColor: agrees ? GREEN : theme.textMuted }]} accessibilityLabel="Take this trade">
                                <Text style={styles.primaryText}>{agrees ? 'Take this trade' : 'Take it anyway (against the engine)'}</Text>
                              </TouchableOpacity>
                            ) : (
                              <Text style={[styles.line, { color: theme.textMuted }]}>Market is closed: training trades open 9:15 AM – 3:20 PM.</Text>
                            )}
                          </>
                        ) : (
                          <Text style={[styles.line, { color: theme.textMuted }]}>{size?.reason || plan?.reason || 'No trade plan right now.'}</Text>
                        )}
                      </View>
                    ) : null}
                  </>
                ) : (
                  <Text style={[styles.line, { color: theme.textMuted }]}>{progress.why}</Text>
                )}
              </View>
            )}

            {list.length ? (
              <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <Text style={[styles.h3, { color: theme.text }]}>Training trades</Text>
                {list.map((t) => (
                  <TradeRow key={t.id} t={t} price={prices[t.symbol]} onExit={exit} theme={theme} />
                ))}
                <Text style={[styles.tiny, { color: theme.textMuted, marginTop: 6 }]}>
                  Closed automatically at the stop-loss, the target, or 3:20 PM. P/L is after estimated charges.
                </Text>
              </View>
            ) : null}

            <TouchableOpacity onPress={stop} accessibilityLabel="Stop training">
              <Text style={[styles.stop, { color: RED }]}>Stop training</Text>
            </TouchableOpacity>
          </>
        )}

        {past.length ? <Text style={[styles.h3, { color: theme.text, marginTop: 8 }]}>Results</Text> : null}
        {past.map((r) => (
          <ResultCard key={r.id} run={r} theme={theme} />
        ))}
        {!run && past.length ? (
          <TouchableOpacity onPress={() => setSheet(true)} style={[styles.primary, { backgroundColor: PURPLE }]} accessibilityLabel="Train again">
            <Text style={styles.primaryText}>Train again</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
      <TrainingSetupSheet visible={sheet} onClose={() => setSheet(false)} onStart={start} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 20, paddingBottom: 40, gap: 12 },
  flex: { flex: 1 },
  card: { borderRadius: 18, borderWidth: 1, padding: 14, gap: 8 },
  h2: { fontSize: 18, fontWeight: '800' },
  h3: { fontSize: 15, fontWeight: '800' },
  line: { fontSize: 13, lineHeight: 19 },
  tiny: { fontSize: 11, lineHeight: 15 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  stats: { flexDirection: 'row', gap: 8, marginTop: 4 },
  stat: { flex: 1, alignItems: 'center' },
  statValue: { fontSize: 15, fontWeight: '800' },
  statLabel: { fontSize: 11, marginTop: 2 },
  primary: { borderRadius: 14, paddingVertical: 13, alignItems: 'center', marginTop: 4 },
  primaryText: { color: '#FFF', fontSize: 15, fontWeight: '800' },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingLeft: 12, overflow: 'hidden' },
  input: { flex: 1, fontSize: 15, paddingVertical: 10 },
  askBtn: { paddingHorizontal: 14, paddingVertical: 12 },
  askText: { color: '#FFF', fontWeight: '800', fontSize: 13 },
  chips: { gap: 6 },
  chip: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 5 },
  chipText: { fontSize: 12, fontWeight: '700' },
  spin: { marginVertical: 8 },
  evBox: { borderRadius: 12, padding: 12, gap: 4 },
  evState: { fontSize: 14, fontWeight: '800' },
  tradeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  tradeName: { fontSize: 13, fontWeight: '700' },
  tradePnl: { fontSize: 13, fontWeight: '800' },
  exitBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
  exitText: { fontSize: 12, fontWeight: '700' },
  stop: { textAlign: 'center', fontSize: 13, fontWeight: '700', paddingVertical: 8 },
  resultHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  resultLabel: { fontSize: 20, fontWeight: '900' },
  scoreBubble: { borderWidth: 2, borderRadius: 30, width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  score: { fontSize: 18, fontWeight: '900' },
  check: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkLabel: { flex: 1, fontSize: 13 },
  checkValue: { fontSize: 12, fontWeight: '700' },
  improve: { borderRadius: 12, padding: 12, gap: 4, marginTop: 4 },
  improveTitle: { fontSize: 14, fontWeight: '800' },
});
