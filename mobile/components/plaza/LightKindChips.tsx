// 🚀 불빛 지도 4분류 켜기/끄기 칩 — 지도 아래 밝은 바탕, 색 점 + 새로 만들기와 같은 이름.
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ChallengeKind } from '@/lib/types';
import { LIGHT_KINDS } from '@/lib/lightMap';
import { colors, fontFamily, fontSize, fontWeight, radius, spacing } from '@/lib/tokens';

type Props = {
  hiddenKinds: ReadonlySet<ChallengeKind>;
  onToggle: (kind: ChallengeKind) => void;
};

const DOT_SIZE = 8;
const HIDDEN_OPACITY = 0.4;   // 꺼진 칩은 흐리게 (시안 .type-chip.off)
const CHIP_MIN_HEIGHT = 30;   // Android 글자 배율 대응 — 고정 height 대신 minHeight

export default function LightKindChips({ hiddenKinds, onToggle }: Props) {
  return (
    <View style={styles.row}>
      {LIGHT_KINDS.map(({ kind, label, color }) => {
        const selected = !hiddenKinds.has(kind);
        return (
          <Pressable
            key={kind}
            onPress={() => onToggle(kind)}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            style={[styles.chip, !selected && styles.chipHidden]}
          >
            <View style={[styles.dot, { backgroundColor: color }]} />
            <Text style={styles.label}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing['1'] + spacing['0.5'], marginTop: spacing['2'] },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing['1'],
    paddingHorizontal: spacing['2'], paddingVertical: spacing['1'], minHeight: CHIP_MIN_HEIGHT,
    borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface,
  },
  chipHidden: { opacity: HIDDEN_OPACITY },
  dot: { width: DOT_SIZE, height: DOT_SIZE, borderRadius: DOT_SIZE / 2 },
  label: { fontSize: fontSize.sm, fontFamily: fontFamily.medium, fontWeight: fontWeight.medium, color: colors.ink },
});
