// 🚀 불빛 하나 = 후광 + 색 점 + 가운데 밝은 점. 확대 배율의 일부(pinScale)만 따라 커진다.
//   (LightMap.tsx 에서 그대로 옮김 — 200라인 규칙)
import { memo } from 'react';
import { Circle, G } from 'react-native-svg';
import Animated, { useAnimatedProps, type SharedValue } from 'react-native-reanimated';
import { BREATHING_SIZE_STEP, LIGHT_KINDS, SIZE_STEPS, type PlacedLight } from '@/lib/lightMap';
import type { ChallengeKind } from '@/lib/types';
import { colors } from '@/lib/tokens';

const BREATH_GROW = 0.18;                // 숨 쉴 때 후광이 커지는 비율
const BREATH_FADE = 0.25;                // 숨 쉴 때 후광이 흐려지는 비율
const INNER_DOT_RATIO = 0.45;            // 가운데 밝은 점 = core 의 45%
const INNER_DOT_OPACITY = 0.85;

const KIND_COLOR = Object.fromEntries(LIGHT_KINDS.map(({ kind, color }) => [kind, color])) as Record<ChallengeKind, string>;
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export const LightPin = memo(function LightPin({ light, scale, breath }: {
  light: PlacedLight;
  scale: number;
  breath: SharedValue<number> | null;
}) {
  const { core, halo } = SIZE_STEPS[light.sizeStep];
  const color = KIND_COLOR[light.kind];
  const haloFill = `url(#glow-${light.kind})`;
  return (
    <G transform={`translate(${light.x} ${light.y}) scale(${scale})`}>
      {breath && light.sizeStep === BREATHING_SIZE_STEP
        ? <BreathingHalo radius={halo} fill={haloFill} breath={breath} />
        : <Circle r={halo} fill={haloFill} />}
      <Circle r={core} fill={color} />
      <Circle r={core * INNER_DOT_RATIO} fill={colors.bg} fillOpacity={INNER_DOT_OPACITY} />
    </G>
  );
});

function BreathingHalo({ radius: haloRadius, fill, breath }: { radius: number; fill: string; breath: SharedValue<number> }) {
  const animatedProps = useAnimatedProps(() => ({
    r: haloRadius * (1 + BREATH_GROW * breath.value),
    opacity: 1 - BREATH_FADE * breath.value,
  }));
  return <AnimatedCircle r={haloRadius} fill={fill} animatedProps={animatedProps} />;
}
