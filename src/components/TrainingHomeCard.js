import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useSyncedCollection } from '../hooks/useSyncedCollection';
import { todayKey } from '../utils/autopay';
import { TRAINING_KEY, activeTraining, trainingProgress } from '../utils/training';

/** Home: the running training, with today's trades and the day count. */
export default function TrainingHomeCard() {
  const { items: runs } = useSyncedCollection('training', TRAINING_KEY);
  const { items: trades } = useSyncedCollection('trades', '@diarybyte_trades');
  const run = activeTraining(runs);
  if (!run) return null;
  const p = trainingProgress(run, trades, todayKey());
  const sub = !p.started
    ? `Starts ${run.startDate}`
    : p.finished
      ? 'Training days are over: open it to get your result'
      : `Day ${p.day} of ${p.of} · ${p.todayCount}/${run.tradesPerDay} trades today${p.open.length ? ` · ${p.open.length} open` : ''}`;
  return (
    <TouchableOpacity style={styles.wrap} onPress={() => router.push('/training')} activeOpacity={0.8} accessibilityLabel="Open Trading Training">
      <LinearGradient colors={['#5B3FBF', '#7F7FD5']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.banner}>
        <Ionicons name="school" size={20} color="#FFF" />
        <View style={styles.text}>
          <Text style={styles.title}>Trading training</Text>
          <Text style={styles.sub} numberOfLines={1}>
            {sub}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color="#FFF" />
      </LinearGradient>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 14 },
  text: { flex: 1 },
  title: { color: '#FFF', fontSize: 15, fontWeight: '800' },
  sub: { color: '#FFFFFFDD', fontSize: 12, marginTop: 2 },
});
