// 🚀 불빛 지도 ＋／－ 버튼 — 지도 카드 우하단. 작은 불빛을 누르기 쉽게 한 번에 2배씩 가까이·멀리.
import { Pressable, StyleSheet, View } from 'react-native';
import { Minus, Plus } from 'lucide-react-native';
import { colors, radius, spacing } from '@/lib/tokens';

const ZOOM_BUTTON_MIN_SIZE = 36;   // 손가락 터치 영역 (hitSlop 으로 더 넓힘). Android 글자 배율 무관한 아이콘 버튼

type Props = { onZoomIn: () => void; onZoomOut: () => void };

export function LightZoomButtons({ onZoomIn, onZoomOut }: Props) {
  return (
    <View style={styles.wrap} pointerEvents="box-none">
      <Pressable onPress={onZoomIn} hitSlop={4} style={styles.button} accessibilityRole="button" accessibilityLabel="지도 확대">
        <Plus size={18} color={colors.bg} strokeWidth={2} />
      </Pressable>
      <Pressable onPress={onZoomOut} hitSlop={4} style={styles.button} accessibilityRole="button" accessibilityLabel="지도 축소">
        <Minus size={18} color={colors.bg} strokeWidth={2} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', right: spacing['3'], bottom: spacing['3'], gap: spacing['2'] },
  // 위쪽 "전국 보기" 버튼(mapButton)과 같은 톤 — 어두운 바탕 + primary500 테두리
  button: {
    minWidth: ZOOM_BUTTON_MIN_SIZE, minHeight: ZOOM_BUTTON_MIN_SIZE, alignItems: 'center', justifyContent: 'center',
    borderRadius: radius.pill, borderWidth: 1, borderColor: colors.primary500, backgroundColor: colors.primary,
  },
});
