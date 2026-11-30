import { useState } from 'react';
import { ActivityIndicator, Linking, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { useTheme } from '../hooks/useTheme';
import { fetchKiteHoldings, fetchKiteLoginUrl, parseDematStatement } from '../services/api';
import { todayKey } from '../utils/autopay';
import { applyImport, importPlan } from '../utils/dematImport';

const GREEN = '#2DA44E';
const BLUE = '#0A84FF';
const AMBER = '#F59E0B';
const makeId = () => `${Date.now().toString()}-${Math.random().toString(36).slice(2, 8)}`;
const inr = (n) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;

/** A picked file as base64 (web: through a blob; native: expo-file-system). */
async function readBase64(asset) {
  if (Platform.OS === 'web') {
    const blob = asset.file || (await (await fetch(asset.uri)).blob());
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
  const { File } = require('expo-file-system');
  return new File(asset.uri).base64();
}

const errText = (e) => (e?.status === 'guest' ? 'Sign in first: reading the statement needs your server.' : e?.status === 404 ? 'The server needs updating first (redeploy it on Render).' : e?.serverMessage || "Couldn't read it. Try again.");

function Option({ icon, title, sub, onPress, id, busy, theme }) {
  return (
    <TouchableOpacity onPress={onPress} disabled={!!busy} style={[styles.option, { borderColor: theme.border, backgroundColor: theme.surface }]} accessibilityLabel={title}>
      <View style={[styles.optIcon, { backgroundColor: `${BLUE}18` }]}>{busy === id ? <ActivityIndicator color={BLUE} /> : <Ionicons name={icon} size={20} color={BLUE} />}</View>
      <View style={styles.flex}>
        <Text style={[styles.optTitle, { color: theme.text }]}>{title}</Text>
        <Text style={[styles.small, { color: theme.textMuted }]}>{sub}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
    </TouchableOpacity>
  );
}

/**
 * My Investments → Import from demat: read holdings from a broker
 * statement (Excel / CSV), pasted text or Zerodha Kite, preview what changes,
 * then add new holdings and update the ones you have.
 */
export default function DematImportSheet({ visible, onClose, items, persist }) {
  const { theme } = useTheme();
  const [step, setStep] = useState('pick'); // pick | paste | preview | done
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [text, setText] = useState('');
  const [plan, setPlan] = useState([]);
  const [picked, setPicked] = useState([]);
  const [source, setSource] = useState('');
  const [kiteLogin, setKiteLogin] = useState(null);
  const [doneCount, setDoneCount] = useState(0);

  const reset = () => {
    setStep('pick');
    setBusy(null);
    setError(null);
    setText('');
    setPlan([]);
    setPicked([]);
    setKiteLogin(null);
  };
  const close = () => {
    reset();
    onClose();
  };
  const showPlan = (holdings, from) => {
    const p = importPlan(holdings, items);
    setPlan(p);
    setPicked(p.filter((x) => x.action !== 'same').map((x) => x.key));
    setSource(from);
    setStep('preview');
  };

  const fromFile = async () => {
    setError(null);
    const result = await DocumentPicker.getDocumentAsync({
      type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'text/plain', '*/*'],
      copyToCacheDirectory: true,
    });
    if (result.canceled || !result.assets?.length) return;
    const asset = result.assets[0];
    setBusy('file');
    try {
      const fileBase64 = await readBase64(asset);
      const r = await parseDematStatement({ fileBase64, fileName: asset.name });
      showPlan(r.holdings, asset.name || 'statement');
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const fromText = async () => {
    setBusy('paste');
    setError(null);
    try {
      const r = await parseDematStatement({ text });
      showPlan(r.holdings, 'pasted table');
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const fromKite = async () => {
    setBusy('kite');
    setError(null);
    setKiteLogin(null);
    try {
      const r = await fetchKiteHoldings();
      showPlan(r.holdings, 'Zerodha (Kite)');
    } catch (e) {
      if (e?.status === 409 && /log in/i.test(e.serverMessage || '')) {
        const url = await fetchKiteLoginUrl()
          .then((x) => x.url)
          .catch(() => null);
        setKiteLogin(url);
      }
      setError(e?.status === 409 && /set up/i.test(e.serverMessage || '') ? 'Zerodha live import needs Kite Connect keys on the server (KITE_API_KEY / KITE_API_SECRET). Use the Excel / CSV download instead.' : errText(e));
    } finally {
      setBusy(null);
    }
  };

  const doImport = () => {
    const next = applyImport(items, plan, picked, { today: todayKey(), makeId });
    persist(next);
    setDoneCount(plan.filter((p) => picked.includes(p.key) && p.action !== 'same').length);
    setStep('done');
  };

  const toggle = (key) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key]));
  const actionable = plan.filter((p) => p.action !== 'same');
  const count = (a) => plan.filter((p) => p.action === a).length;


  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={close}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: theme.sheet || theme.surface }]}>
          <View style={styles.head}>
            {step === 'paste' || step === 'preview' ? (
              <TouchableOpacity onPress={() => setStep('pick')} accessibilityLabel="Back">
                <Ionicons name="chevron-back" size={22} color={theme.text} />
              </TouchableOpacity>
            ) : (
              <Ionicons name="briefcase" size={20} color={BLUE} />
            )}
            <Text style={[styles.title, { color: theme.text }]}>Import from demat</Text>
            <TouchableOpacity onPress={close} accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={theme.textMuted} />
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {step === 'pick' ? (
              <>
                <Text style={[styles.small, { color: theme.textSecondary }]}>
                  Bring your demat holdings in as linked stocks (live prices, P/L). Holdings you already have are updated to the demat’s quantity and average price.
                </Text>
                <Option
                  busy={busy}
                  theme={theme}
                  id="file"
                  icon="document-attach-outline"
                  title="Upload holdings file"
                  sub="Excel (.xlsx) or CSV from Zerodha Console / Kite, Groww, Upstox, Angel One, ICICI Direct, HDFC Sky…"
                  onPress={fromFile}
                />
                <Option busy={busy} theme={theme} id="paste" icon="clipboard-outline" title="Paste holdings table" sub="Copy the table from your broker’s website or the file and paste it" onPress={() => setStep('paste')} />
                <Option busy={busy} theme={theme} id="kite" icon="flash-outline" title="Zerodha live (Kite)" sub="Straight from your Zerodha account, when Kite Connect is set up" onPress={fromKite} />
                {kiteLogin ? (
                  <TouchableOpacity onPress={() => Linking.openURL(kiteLogin)} style={[styles.secondary, { borderColor: BLUE }]} accessibilityLabel="Log in to Kite">
                    <Text style={[styles.secondaryText, { color: BLUE }]}>Log in to Kite, then try again</Text>
                  </TouchableOpacity>
                ) : null}
                <View style={[styles.help, { backgroundColor: theme.surfaceAlt }]}>
                  <Text style={[styles.helpTitle, { color: theme.text }]}>Where to download it</Text>
                  <Text style={[styles.small, { color: theme.textSecondary }]}>• Zerodha: Console → Portfolio → Holdings → Download (XLSX)</Text>
                  <Text style={[styles.small, { color: theme.textSecondary }]}>• Groww: Stocks → Holdings → ⋮ → Download holdings</Text>
                  <Text style={[styles.small, { color: theme.textSecondary }]}>• Upstox / Angel One / others: Portfolio or Reports → Holdings → Download</Text>
                  <Text style={[styles.small, { color: theme.textMuted }]}>The file needs a stock (symbol, name or ISIN) and a quantity column; average price makes your P/L right.</Text>
                </View>
              </>
            ) : step === 'paste' ? (
              <>
                <Text style={[styles.small, { color: theme.textSecondary }]}>Paste the table with its heading row (e.g. Symbol · Qty · Avg price).</Text>
                <TextInput
                  value={text}
                  onChangeText={setText}
                  multiline
                  placeholder={'Symbol\tQty\tAvg. cost\nTATAPOWER\t50\t312.40\nINFY\t12\t1450.50'}
                  placeholderTextColor={theme.textMuted}
                  style={[styles.paste, { color: theme.text, borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
                  accessibilityLabel="Holdings table"
                />
                <TouchableOpacity onPress={fromText} disabled={!text.trim() || !!busy} style={[styles.primary, { backgroundColor: BLUE, opacity: text.trim() ? 1 : 0.4 }]} accessibilityLabel="Read holdings">
                  {busy ? <ActivityIndicator color="#FFF" /> : <Text style={styles.primaryText}>Read holdings</Text>}
                </TouchableOpacity>
              </>
            ) : step === 'preview' ? (
              <>
                <Text style={[styles.small, { color: theme.textSecondary }]}>
                  From {source}: {count('new')} new · {count('update')} to update · {count('same')} already up to date
                </Text>
                {plan.map((p) => {
                  const on = picked.includes(p.key);
                  const same = p.action === 'same';
                  const color = p.action === 'new' ? GREEN : p.action === 'update' ? AMBER : theme.textMuted;
                  return (
                    <TouchableOpacity
                      key={p.key}
                      disabled={same}
                      onPress={() => toggle(p.key)}
                      style={[styles.row, { borderColor: theme.border, opacity: same ? 0.55 : 1 }]}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on, disabled: same }}
                    >
                      <Ionicons name={same ? 'checkmark-done' : on ? 'checkbox' : 'square-outline'} size={20} color={same ? theme.textMuted : on ? BLUE : theme.textMuted} />
                      <View style={styles.flex}>
                        <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                          {p.h.name}
                          {p.h.nseSymbol ? <Text style={{ color: theme.textMuted }}> · {p.h.nseSymbol.replace(/\.(NS|BO)$/, '')}</Text> : null}
                        </Text>
                        <Text style={[styles.small, { color: theme.textMuted }]}>
                          {p.h.quantity} shares{p.h.avgPrice ? ` @ ₹${p.h.avgPrice}` : ''}
                          {p.h.avgPrice ? ` · invested ${inr(p.h.avgPrice * p.h.quantity)}` : ''}
                        </Text>
                        {!p.h.nseSymbol ? <Text style={[styles.small, { color: AMBER }]}>No NSE symbol found: added by name, without live prices</Text> : null}
                      </View>
                      <Text style={[styles.badge, { color, borderColor: color }]}>{p.action === 'new' ? 'New' : p.action === 'update' ? 'Update' : 'Same'}</Text>
                    </TouchableOpacity>
                  );
                })}
                {plan.some((p) => p.action === 'update') ? (
                  <Text style={[styles.small, { color: theme.textMuted }]}>
                    Updates: {plan
                      .filter((p) => p.action === 'update')
                      .map((p) => `${p.h.nseSymbol?.replace(/\.(NS|BO)$/, '') || p.h.name} ${p.changes}`)
                      .join('; ')}
                  </Text>
                ) : null}
                <TouchableOpacity
                  onPress={doImport}
                  disabled={!picked.length || !actionable.length}
                  style={[styles.primary, { backgroundColor: GREEN, opacity: picked.length && actionable.length ? 1 : 0.4 }]}
                  accessibilityLabel="Import selected holdings"
                >
                  <Text style={styles.primaryText}>{actionable.length ? `Import ${picked.length} holding${picked.length === 1 ? '' : 's'}` : 'Everything is up to date'}</Text>
                </TouchableOpacity>
              </>
            ) : (
              <View style={styles.done}>
                <Ionicons name="checkmark-circle" size={48} color={GREEN} />
                <Text style={[styles.title, { color: theme.text, textAlign: 'center' }]}>
                  {doneCount} holding{doneCount === 1 ? '' : 's'} imported
                </Text>
                <Text style={[styles.small, { color: theme.textSecondary, textAlign: 'center' }]}>
                  Prices refresh with the rest of your stocks. Import again any time to bring quantities up to date.
                </Text>
                <TouchableOpacity onPress={close} style={[styles.primary, { backgroundColor: BLUE, alignSelf: 'stretch' }]} accessibilityLabel="Done">
                  <Text style={styles.primaryText}>Done</Text>
                </TouchableOpacity>
              </View>
            )}
            {error ? <Text style={[styles.error, { color: '#E5383B' }]}>{error}</Text> : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#0006' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 8 },
  title: { flex: 1, fontSize: 18, fontWeight: '800' },
  body: { paddingHorizontal: 20, paddingBottom: 36, gap: 10 },
  flex: { flex: 1 },
  small: { fontSize: 12, lineHeight: 17 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 16, padding: 12 },
  optIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  optTitle: { fontSize: 15, fontWeight: '700' },
  help: { borderRadius: 14, padding: 12, gap: 3 },
  helpTitle: { fontSize: 13, fontWeight: '800', marginBottom: 2 },
  paste: { borderWidth: 1, borderRadius: 12, minHeight: 160, padding: 12, fontSize: 13, textAlignVertical: 'top', fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  primary: { borderRadius: 14, paddingVertical: 13, alignItems: 'center', marginTop: 4 },
  primaryText: { color: '#FFF', fontSize: 15, fontWeight: '800' },
  secondary: { borderWidth: 1, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  secondaryText: { fontSize: 14, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 9 },
  rowTitle: { fontSize: 14, fontWeight: '700' },
  badge: { fontSize: 11, fontWeight: '800', borderWidth: 1, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden' },
  done: { alignItems: 'center', gap: 10, paddingVertical: 16 },
  error: { fontSize: 13, lineHeight: 18 },
});
