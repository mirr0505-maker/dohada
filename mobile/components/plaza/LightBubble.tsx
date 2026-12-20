// 🚀 누구나 불빛 말풍선 — 누른 불빛 위에 하다 제목 + 동네. 말풍선을 누르면 합류 전 안내문 미리보기로.
//   지도 카드 밖으로 넘치지 않게 좌우를 붙잡고, 불빛이 카드 위쪽에 있으면(위쪽 문구와 겹침) 아래에 띄운다.
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { displayTitle } from '@/lib/format';
import { regionLabel } from '@/lib/regions';
import type { MapView, PlacedLight } from '@/lib/lightMap';
import { colors, fontFamily, fontSize, fontWeight, radius, shadow, spacing } from '@/lib/tokens';

const BUBBLE_WIDTH = 200;
const BUBBLE_GAP = 14;            // 불빛 중심과 말풍선 사이
const FLIP_BELOW_Y = 110;         // 불빛이 이보다 위면 말풍선을 아래로 (위쪽 문구 영역)

type Props = {
  light: PlacedLight;
  view: MapView;
  layoutWidth: number;
  onPress: (challengeId: string) => void;
};

export function LightBubble({ light, view, layoutWidth, onPress }: Props) {
  if (!light.challengeId || layoutWidth <= 0) return null;
  const challengeId = light.challengeId;
  const dpPerUnit = layoutWidth / view[2];
  const screenX = (light.x - view[0]) * dpPerUnit;
  const screenY = (light.y - view[1]) * dpPerUnit;
  const layoutHeight = view[3] * dpPerUnit;
  const left = Math.min(Math.max(screenX - BUBBLE_WIDTH / 2, spacing['2']), layoutWidth - BUBBLE_WIDTH - spacing['2']);
  const vertical = screenY < FLIP_BELOW_Y
    ? { top: screenY + BUBBLE_GAP }
    : { bottom: layoutHeight - screenY + BUBBLE_GAP };
  const region = regionLabel(light.regionCode);

  return (
    <View style={[styles.wrap, { left }, vertical]}>
      <Pressable
        onPress={() => onPress(challengeId)}
        style={styles.bubble}
        accessibilityRole="button"
        accessibilityLabel={`${displayTitle(light.title ?? '')} 하다 보기`}
      >
        <View style={styles.copy}>
          <Text style={styles.title} numberOfLines={2}>{displayTitle(light.title ?? '')}</Text>
          {region ? <Text style={styles.region} numberOfLines={1}>{region}</Text> : null}
        </View>
        <ChevronRight size={16} color={colors.sub} strokeWidth={2} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', width: BUBBLE_WIDTH },
  bubble: {
    flexDirection: 'row', alignItems: 'center', gap: spacing['2'],
    paddingHorizontal: spacing['3'], paddingVertical: spacing['2'],
    borderRadius: radius.lg, backgroundColor: colors.surface, ...shadow.md,
  },
  copy: { flex: 1 },
  title: { fontSize: fontSize.sm, fontFamily: fontFamily.bold, fontWeight: fontWeight.bold, color: colors.ink },
  region: {
    fontSize: fontSize.xs, fontFamily: fontFamily.medium, fontWeight: fontWeight.medium, color: colors.sub,
    marginTop: spacing['0.5'],
  },
});
