import { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { todayKey } from '../utils/autopay';
import { actionHeadline, buyWindow, homeActions, typeMeta } from '../utils/stockInfo';
import { STOCKINFO_MAX_AGE_MS, dismissAction, loadStockInfo, readDismissed, readSavedStockInfo } from '../services/stockInfo';

/**
 * Home screen: buybacks (and corporate actions in your stocks) whose last day
 * to buy is within 10 days, until it passes or you tap ✕.
 */
export default function StockInfoHomeCards() {
  const [actions, setActions] = useState([]);
  const [dismissed, setDismissed] = useState([]);
  const today = todayKey();

  useEffect(() => {
    let live = true;
    readDismissed().then((d) => live && setDismissed(d));
    readSavedStockInfo().then((saved) => {
      if (!live) return;
      if (saved?.actions) setActions(saved.actions);
      const age = saved?.savedAt ? Date.now() - Date.parse(saved.savedAt) : Infinity;
      if (age < STOCKINFO_MAX_AGE_MS) return;
      loadStockInfo(false)
        .then((data) => live && data?.actions && setActions(data.actions))
        .catch(() => {});
    });
    return () => {
      live = false;
    };
  }, []);

  const list = homeActions(actions, today, dismissed).slice(0, 3);
  if (!list.length) return null;
  const open = () => router.push('/stock-info');

  return (
    <>
      {list.map((a) => {
        const win = buyWindow(a, today);
        const meta = typeMeta(a.type);
        const head = actionHeadline(a);
        const colors = win.urgent ? ['#E5383B', '#FF6B6B'] : a.type === 'buyback' ? ['#0E8A6A', '#2DA44E'] : ['#5B3FBF', '#7F7FD5'];
        return (
          <View key={a.id} style={styles.wrap}>
            <LinearGradient colors={colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.banner}>
              <TouchableOpacity style={styles.main} onPress={open} activeOpacity={0.8} accessibilityLabel={`${a.company} ${meta.label}: open Stock Info`}>
                <Text style={styles.emoji}>{meta.emoji}</Text>
                <View style={styles.text}>
                  <Text style={styles.title} numberOfLines={1}>
                    {meta.label}: {a.company}
                    {a.mine ? ' · yours' : ''}
                  </Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {win.label}
                    {head ? ` · ${head}` : ''}
                    {a.premiumPct != null ? ` · ${a.premiumPct > 0 ? '+' : ''}${a.premiumPct}% vs market` : ''}
                  </Text>
                </View>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => dismissAction(a.id).then(setDismissed)} style={styles.iconBtn} accessibilityLabel={`Hide ${a.company} from home`}>
                <Ionicons name="close" size={18} color="#FFF" />
              </TouchableOpacity>
            </LinearGradient>
          </View>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%' },
  banner: { flexDirection: 'row', alignItems: 'center', borderRadius: 20, paddingLeft: 14, paddingRight: 8 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  emoji: { fontSize: 20 },
  text: { flex: 1 },
  title: { color: '#FFF', fontSize: 15, fontWeight: '800' },
  sub: { color: '#FFFFFFDD', fontSize: 12, marginTop: 2 },
  iconBtn: { padding: 6 },
});
