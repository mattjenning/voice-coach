import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { shortDay, type Checkup } from '@/lib/checkup';

const CHART_HEIGHT = 160;
/** About a year of check-ups fits across a phone. */
const MOST = 12;

/**
 * The check-up scores, oldest at the left, on a scale from 0 to 100. The
 * first and latest carry their numbers; the list under the chart has them all.
 */
export function CheckupChart({ results }: { results: Checkup[] }) {
  const theme = useTheme();
  const shown = results.slice(-MOST);
  return (
    <View
      accessible
      accessibilityLabel={`Check-up scores: ${shown.map((each) => `${shortDay(each.day)}, ${each.score}%`).join('; ')}`}>
      <View style={[styles.plot, { borderBottomColor: theme.textSecondary }]}>
        {shown.map((each, i) => {
          const end = i === 0 || i === shown.length - 1;
          return (
            <View key={each.day} style={styles.column}>
              <ThemedText type="smallBold" style={styles.value}>
                {end ? `${each.score}%` : ' '}
              </ThemedText>
              <View
                style={[
                  styles.bar,
                  { backgroundColor: theme.tune, height: Math.max(2, (each.score / 100) * CHART_HEIGHT) },
                ]}
              />
            </View>
          );
        })}
      </View>
      <View style={styles.days}>
        {shown.map((each, i) => (
          <View key={each.day} style={styles.column}>
            <ThemedText type="small" themeColor="textSecondary" style={styles.value}>
              {i === 0 || i === shown.length - 1 ? shortDay(each.day) : ' '}
            </ThemedText>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  plot: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.one,
    height: CHART_HEIGHT + 24,
    borderBottomWidth: 1,
  },
  column: {
    width: 52,
    flexShrink: 1,
    alignItems: 'center',
  },
  value: {
    fontVariant: ['tabular-nums'],
    // Wider than its column when there are many.
    width: 52,
    textAlign: 'center',
  },
  bar: {
    width: '60%',
    maxWidth: 24,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  days: {
    flexDirection: 'row',
    gap: Spacing.one,
    paddingTop: Spacing.one,
  },
});
