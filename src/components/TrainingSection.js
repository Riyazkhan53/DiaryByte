import { useState } from 'react';
import { StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTheme } from '../hooks/useTheme';
import { useSyncedCollection } from '../hooks/useSyncedCollection';
import { confirmAction } from '../utils/confirm';
import { TRAINING_KEY, activeTraining } from '../utils/training';
import TrainingSetupSheet from './TrainingSetupSheet';

/**
 * Settings → Trading training: turn it on (pick days, trades a day and the
 * capital) or stop it. While it runs, new trades in My Trading pause.
 */
export function TrainingSection({ sectionStyle, titleStyle, hintStyle }) {
  const { theme, isDark } = useTheme();
  const accent = isDark ? '#A99BFF' : '#5B3FBF';
  const { items: runs, persist } = useSyncedCollection('training', TRAINING_KEY);
  const active = activeTraining(runs);
  const [sheet, setSheet] = useState(false);

  const start = (run) => {
    persist([...runs, run]);
    setSheet(false);
    router.push('/training');
  };
  const stop = () =>
    confirmAction('Stop training?', 'The training ends without a verdict and My Trading opens again. Its trades are kept in Trading Training.', 'Stop training', () =>
      persist(runs.map((r) => (r.id === active.id ? { ...r, status: 'stopped', updatedAt: new Date().toISOString() } : r)))
    );

  return (
    <View style={sectionStyle}>
      <Text style={titleStyle}>Trading training</Text>
      <View style={styles.row}>
        <Ionicons name="school-outline" size={20} color={active ? accent : theme.textMuted} />
        <View style={styles.flex}>
          <Text style={[styles.label, { color: theme.text }]}>Training mode</Text>
          <Text style={[styles.sub, { color: theme.textMuted }]}>
            {active
              ? `${active.targetDays} days · ${active.tradesPerDay}/day · ₹${active.capital.toLocaleString('en-IN')} × ${active.leverage || 5} margin`
              : 'Paper trade with the engine, then get a verdict'}
          </Text>
        </View>
        <Switch value={!!active} onValueChange={(v) => (v ? setSheet(true) : stop())} accessibilityLabel="Trading training" />
      </View>
      {active ? (
        <TouchableOpacity style={[styles.btn, { borderColor: accent }]} onPress={() => router.push('/training')} accessibilityLabel="Open Trading Training">
          <Text style={[styles.btnText, { color: accent }]}>Open Trading Training</Text>
        </TouchableOpacity>
      ) : (
        <Text style={[hintStyle, { color: theme.textMuted }]}>
          While training is on, new trades in My Trading are paused until you finish. Signals and the engine keep running and learning.
        </Text>
      )}
      {runs.some((r) => r.status === 'completed') && !active ? (
        <TouchableOpacity onPress={() => router.push('/training')} accessibilityLabel="See past training results">
          <Text style={[styles.link, { color: theme.primary }]}>See past results</Text>
        </TouchableOpacity>
      ) : null}
      <TrainingSetupSheet visible={sheet} onClose={() => setSheet(false)} onStart={start} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 4 },
  flex: { flex: 1 },
  label: { fontSize: 15, fontWeight: '600' },
  sub: { fontSize: 12, marginTop: 2 },
  btn: { alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingVertical: 10, marginTop: 10 },
  btnText: { fontSize: 14, fontWeight: '700' },
  link: { fontSize: 13, fontWeight: '700', marginTop: 8 },
});
