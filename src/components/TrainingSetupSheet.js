import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../hooks/useTheme';
import { todayKey } from '../utils/autopay';
import { DAY_CHOICES, DEFAULT_LEVERAGE, DEFAULT_RISK_PCT, LEVERAGE_CHOICES, MAX_DAYS, MAX_TRADES_PER_DAY, TRADES_PER_DAY_CHOICES, newTraining } from '../utils/training';

const PURPLE = '#5B3FBF';
const toInt = (t) => Math.round(Number(String(t).replace(/[^\d]/g, '')) || 0);

/** Preset chips plus "Custom" with a number box. `value` is the number in use. */
function Choices({ options, value, onChange, suffix, max, unit, theme }) {
  const [custom, setCustom] = useState(!options.includes(value));
  const [text, setText] = useState(options.includes(value) ? '' : String(value));
  return (
    <>
      <View style={styles.choices}>
        {options.map((o) => {
          const on = !custom && o === value;
          return (
            <TouchableOpacity
              key={o}
              onPress={() => {
                setCustom(false);
                onChange(o);
              }}
              style={[styles.choice, { backgroundColor: on ? PURPLE : theme.surfaceAlt, borderColor: on ? PURPLE : 'transparent' }]}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
            >
              <Text style={[styles.choiceText, { color: on ? '#FFF' : theme.text }]}>
                {o}
                {suffix}
              </Text>
            </TouchableOpacity>
          );
        })}
        <TouchableOpacity
          onPress={() => {
            setCustom(true);
            onChange(toInt(text));
          }}
          style={[styles.choice, { backgroundColor: custom ? PURPLE : theme.surfaceAlt, borderColor: custom ? PURPLE : 'transparent' }]}
          accessibilityRole="button"
          accessibilityState={{ selected: custom }}
        >
          <Text style={[styles.choiceText, { color: custom ? '#FFF' : theme.text }]}>Custom</Text>
        </TouchableOpacity>
      </View>
      {custom ? (
        <View style={[styles.inputRow, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}>
          <TextInput
            value={text}
            onChangeText={(t) => {
              setText(t.replace(/[^\d]/g, ''));
              onChange(toInt(t));
            }}
            keyboardType="number-pad"
            placeholder={`1 – ${max}`}
            placeholderTextColor={theme.textMuted}
            autoFocus
            style={[styles.input, { color: theme.text }]}
            accessibilityLabel={`Custom ${unit}`}
          />
          <Text style={[styles.rupee, { color: theme.textMuted }]}>{unit}</Text>
        </View>
      ) : null}
    </>
  );
}

/** Start a training run: target days, trades a day and the practice capital. */
export default function TrainingSetupSheet({ visible, onClose, onStart }) {
  const { theme } = useTheme();
  const [days, setDays] = useState(10);
  const [perDay, setPerDay] = useState(2);
  const [capital, setCapital] = useState('20000');
  const [leverage, setLeverage] = useState(DEFAULT_LEVERAGE);
  const amount = Math.round(Number(String(capital).replace(/[^\d]/g, '')) || 0);
  const daysOk = days >= 1 && days <= MAX_DAYS;
  const perDayOk = perDay >= 1 && perDay <= MAX_TRADES_PER_DAY;
  const ok = amount >= 5000 && daysOk && perDayOk;
  const today = todayKey();

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: theme.sheet || theme.surface }]}>
          <ScrollView contentContainerStyle={styles.inner} keyboardShouldPersistTaps="handled">
            <View style={styles.headRow}>
              <Ionicons name="school" size={22} color={PURPLE} />
              <Text style={[styles.title, { color: theme.text }]}>Start trading training</Text>
              <TouchableOpacity onPress={onClose} accessibilityLabel="Close">
                <Ionicons name="close" size={22} color={theme.textMuted} />
              </TouchableOpacity>
            </View>
            <Text style={[styles.hint, { color: theme.textSecondary }]}>
              Paper trade with the signal engine for a set time. At the end you get a verdict: ready for real money, or what to improve. New trades in My Trading pause
              until you finish; Signals and the engine keep running.
            </Text>

            <Text style={[styles.label, { color: theme.text }]}>Target days</Text>
            <Choices options={DAY_CHOICES} value={days} onChange={setDays} suffix=" days" max={MAX_DAYS} unit="days" theme={theme} />
            <Text style={[styles.small, { color: daysOk ? theme.textMuted : '#E5383B' }]}>
              {daysOk ? 'Only days you trade count. Skip a day and it simply doesn’t count.' : `Enter 1 to ${MAX_DAYS} days.`}
            </Text>

            <Text style={[styles.label, { color: theme.text }]}>Trades per day (most)</Text>
            <Choices options={TRADES_PER_DAY_CHOICES} value={perDay} onChange={setPerDay} suffix="" max={MAX_TRADES_PER_DAY} unit="trades" theme={theme} />
            {perDayOk ? null : <Text style={[styles.small, { color: '#E5383B' }]}>Enter 1 to {MAX_TRADES_PER_DAY} trades.</Text>}

            <Text style={[styles.label, { color: theme.text }]}>Investing amount (practice capital)</Text>
            <View style={[styles.inputRow, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}>
              <Text style={[styles.rupee, { color: theme.textMuted }]}>₹</Text>
              <TextInput
                value={capital}
                onChangeText={setCapital}
                keyboardType="number-pad"
                style={[styles.input, { color: theme.text }]}
                accessibilityLabel="Investing amount in rupees"
              />
            </View>
            <Text style={[styles.small, { color: ok ? theme.textMuted : '#E5383B' }]}>
              {ok
                ? `Each trade risks ${DEFAULT_RISK_PCT}% (₹${Math.round((amount * DEFAULT_RISK_PCT) / 100).toLocaleString('en-IN')}); the engine sizes the quantity.`
                : 'Use at least ₹5,000.'}
            </Text>

            <Text style={[styles.label, { color: theme.text }]}>Intraday margin</Text>
            <View style={styles.choices}>
              {LEVERAGE_CHOICES.map((x) => {
                const on = x === leverage;
                return (
                  <TouchableOpacity
                    key={x}
                    onPress={() => setLeverage(x)}
                    style={[styles.choice, { backgroundColor: on ? PURPLE : theme.surfaceAlt, borderColor: on ? PURPLE : 'transparent' }]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`${x} times margin`}
                  >
                    <Text style={[styles.choiceText, { color: on ? '#FFF' : theme.text }]}>{x === 1 ? 'None' : `${x}×`}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <Text style={[styles.small, { color: theme.textMuted }]}>
              {leverage > 1
                ? `Like a broker’s intraday (MIS) margin: ₹${amount.toLocaleString('en-IN')} can buy up to ₹${(amount * leverage).toLocaleString('en-IN')} of shares. Brokerage and taxes are taken off every trade.`
                : 'No margin: you can buy only up to your capital.'}
            </Text>

            <View style={[styles.summary, { backgroundColor: `${PURPLE}12` }]}>
              <Text style={[styles.summaryText, { color: theme.text }]}>
                {daysOk ? days : '?'} trading days · up to {daysOk && perDayOk ? days * perDay : '?'} trades · ₹{amount.toLocaleString('en-IN')}
                {leverage > 1 ? ` × ${leverage}` : ''}
              </Text>
              <Text style={[styles.small, { color: theme.textSecondary }]}>Trades are intraday: open ones are squared off at 3:20 PM.</Text>
            </View>

            <TouchableOpacity
              disabled={!ok}
              onPress={() => onStart(newTraining({ targetDays: days, tradesPerDay: perDay, capital: amount, leverage }, today))}
              style={[styles.start, { backgroundColor: PURPLE, opacity: ok ? 1 : 0.4 }]}
              accessibilityLabel="Start training"
            >
              <Text style={styles.startText}>Start training</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#0006' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '90%' },
  inner: { padding: 20, paddingBottom: 36, gap: 8 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, fontSize: 19, fontWeight: '800' },
  hint: { fontSize: 13, lineHeight: 19 },
  label: { fontSize: 14, fontWeight: '700', marginTop: 10 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8 },
  choiceText: { fontSize: 14, fontWeight: '700' },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12 },
  rupee: { fontSize: 16, fontWeight: '700' },
  input: { flex: 1, fontSize: 16, paddingVertical: 10, paddingHorizontal: 6 },
  small: { fontSize: 12, lineHeight: 17 },
  summary: { borderRadius: 12, padding: 12, marginTop: 10, gap: 2 },
  summaryText: { fontSize: 14, fontWeight: '700' },
  start: { borderRadius: 14, paddingVertical: 14, alignItems: 'center', marginTop: 10 },
  startText: { color: '#FFF', fontSize: 16, fontWeight: '800' },
});
