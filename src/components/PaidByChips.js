import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { savedCardLabel } from '../utils/cards';

/**
 * "Paid by": bank / UPI / cash, or one of your saved credit cards.
 * `value` is null (not by card) or the card's id. `cashLabel` names the first
 * choice. Paid by card goes on that card's next-month bill in My Debts.
 */
export default function PaidByChips({ cards, value, onChange, theme, cashLabel = 'Bank / UPI / cash' }) {
  const options = [{ id: null, label: cashLabel }, ...(cards || []).map((c) => ({ id: c.id, label: `💳 ${savedCardLabel(c)}` }))];
  return (
    <View>
      <Text style={[styles.label, { color: theme.textSecondary }]}>Paid by</Text>
      <View style={styles.chips}>
        {options.map((o) => {
          const on = value === o.id;
          return (
            <TouchableOpacity
              key={o.id || 'cash'}
              onPress={() => onChange(o.id)}
              style={[styles.chip, { backgroundColor: on ? theme.primary : theme.surfaceAlt, borderColor: on ? theme.primary : theme.borderNeutral || theme.border }]}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`Paid by ${o.label}`}
            >
              <Text style={[styles.chipText, { color: on ? theme.onPrimary || '#FFF' : theme.text }]}>{o.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

/** { id, label } for a saved card id, or null. */
export const cardChoice = (cards, id) => {
  const c = id ? (cards || []).find((x) => x.id === id) : null;
  return c ? { id: c.id, label: savedCardLabel(c) } : null;
};

const styles = StyleSheet.create({
  label: { fontSize: 13, fontWeight: '700', marginTop: 4, marginBottom: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 7 },
  chipText: { fontSize: 13, fontWeight: '700' },
});
