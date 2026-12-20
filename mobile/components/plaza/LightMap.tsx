// 🚀 불빛 지도 카드 — 어두운 대한민국 윤곽 위에 하다 불빛. 시도를 누르면 그 시도로 확대(제어 컴포넌트).
// 기준 시안 = prototype/hada-light-map.html. 불빛은 눌러도 아무 데도 가지 않는다(익명).
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, Path, RadialGradient, Rect, Stop, Text as SvgText } from 'react-native-svg';
import Animated, {
  cancelAnimation, Easing, useAnimatedProps, useReducedMotion, useSharedValue, withRepeat, withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import type { BrowseLightGroup, ChallengeKind } from '@/lib/types';
import {
  BREATHING_SIZE_STEP, JEJU_ELLIPSE, KOREA_OUTLINE_PATH, LIGHT_KINDS, MAP_ASPECT, SIZE_STEPS, ULLEUNG_INSET,
  countLights, litSidoCodes, pinScaleFor, placeLights, viewForSido,
  type MapView, type PlacedLight,
} from '@/lib/lightMap';
import { SIDO_LIST, findSido, findSigungu, sigunguMapPoint } from '@/lib/regions';
import { formatCheerCount } from '@/lib/format';
import { colors, fontFamily, fontSize, fontWeight, radius, spacing } from '@/lib/tokens';

type Props = {
  lights: BrowseLightGroup[];
  hiddenKinds: ReadonlySet<ChallengeKind>;
  selectedSidoCode: string | null;        // null = 전국
  myRegionCode: string | null;            // 내 동네(시군구 5자리) 또는 null
  onSelectSido: (sidoCode: string | null) => void;
};

const ZOOM_DURATION_MS = 650;
const NATION_GLANCE_MS = 900;            // 처음에 전국을 보여주는 시간 — 그다음 내 동네의 시도로 다가간다
const BREATH_HALF_MS = 1800;             // 숨 한 번(커졌다 작아짐) = 3.6초
const BREATH_GROW = 0.18;                // 숨 쉴 때 후광이 커지는 비율
const BREATH_FADE = 0.25;                // 숨 쉴 때 후광이 흐려지는 비율
const INNER_DOT_RATIO = 0.45;            // 가운데 밝은 점 = core 의 45%
const INNER_DOT_OPACITY = 0.85;
const LAND_FILL_OPACITY = 0.5;
const COAST_STROKE_OPACITY = 0.6;
const INSET_STROKE_OPACITY = 0.5;
const HIT_MIN_RADIUS = 12;               // 작은 광역시도 손가락으로 누를 수 있게 (지도 단위)
// 지도 안 글자 크기는 dp 가 아니라 지도 단위 — 확대 배율에 따라 화면 크기가 달라진다
const SIDO_LABEL_SIZE = 12;
const SIGUNGU_LABEL_SIZE = 8;
const SIGUNGU_LABEL_OFFSET = 12;         // 시군구 지점 아래로 띄우는 거리
const INSET_LABEL_SIZE = 8;
const MAP_BUTTON_MIN_HEIGHT = 30;        // Android 글자 배율 대응 — 고정 height 대신 minHeight

const KIND_COLOR = Object.fromEntries(LIGHT_KINDS.map(({ kind, color }) => [kind, color])) as Record<ChallengeKind, string>;
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export default function LightMap({ lights, hiddenKinds, selectedSidoCode, myRegionCode, onSelectSido }: Props) {
  const reduceMotion = useReducedMotion();

  // ─── 확대·이동: viewBox 를 650ms 동안 보간 ───
  const [view, setView] = useState<MapView>(() => viewForSido(selectedSidoCode));
  const viewRef = useRef<MapView>(view);
  useEffect(() => {
    const target = viewForSido(selectedSidoCode);
    const from = viewRef.current;
    if (reduceMotion) {
      viewRef.current = target;
      setView(target);
      return;
    }
    const startedAt = Date.now();
    let frame = 0;
    const tick = () => {
      const progress = Math.min(1, (Date.now() - startedAt) / ZOOM_DURATION_MS);
      const eased = 1 - Math.pow(1 - progress, 3);   // 빠르게 출발해 천천히 멈춤 (ease-out cubic)
      const next = from.map((value, index) => value + (target[index] - value) * eased) as unknown as MapView;
      viewRef.current = next;
      setView(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [selectedSidoCode, reduceMotion]);

  // ─── 5단계 불빛 숨쉬기 (동작 줄이기 켜져 있으면 생략) ───
  const breath = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) return;
    breath.value = withRepeat(withTiming(1, { duration: BREATH_HALF_MS, easing: Easing.inOut(Easing.ease) }), -1, true);
    return () => cancelAnimation(breath);
  }, [reduceMotion, breath]);

  // ─── 처음 한 번: 전국을 잠깐 보여준 뒤 내 동네의 시도로 ───
  // 내 동네는 늦게 도착할 수 있어 "사용자가 지도를 만지기 전까지" 기다린다(세션 복원 경합 함정).
  const mySigungu = findSigungu(myRegionCode);
  const mySidoCode = mySigungu?.sidoCode ?? null;
  const userTouchedRef = useRef(false);
  const autoZoomDoneRef = useRef(false);
  const latestRef = useRef({ selectedSidoCode, onSelectSido });
  latestRef.current = { selectedSidoCode, onSelectSido };
  useEffect(() => {
    if (!mySidoCode || autoZoomDoneRef.current) return;
    const timer = setTimeout(() => {
      if (userTouchedRef.current || latestRef.current.selectedSidoCode !== null) return;
      autoZoomDoneRef.current = true;
      latestRef.current.onSelectSido(mySidoCode);
    }, NATION_GLANCE_MS);
    return () => clearTimeout(timer);
  }, [mySidoCode]);

  const selectSido = (sidoCode: string | null) => {
    userTouchedRef.current = true;
    onSelectSido(sidoCode);
  };

  // ─── 그릴 것 ───
  const placedLights = useMemo(() => placeLights(lights, hiddenKinds), [lights, hiddenKinds]);
  const litSidos = useMemo(() => litSidoCodes(lights, hiddenKinds), [lights, hiddenKinds]);
  // 확대한 시도의 불빛 있는 시군구 — 같은 시군구 이름표는 한 번만
  const litSigunguInSelected = useMemo(() => {
    if (!selectedSidoCode) return [];
    const codes = new Set(placedLights.map((light) => light.regionCode));
    return [...codes].map((code) => findSigungu(code)).filter((sigungu) => sigungu?.sidoCode === selectedSidoCode);
  }, [placedLights, selectedSidoCode]);
  const pinScale = pinScaleFor(view[2]);

  // ─── 지도 위 문구 ───
  const selectedSido = findSido(selectedSidoCode);
  let title: string;
  let subtitle: string | null = null;
  if (selectedSido) {
    const sidoCount = countLights(lights, hiddenKinds, { sidoCode: selectedSido.code });
    title = sidoCount > 0
      ? `${selectedSido.name}에 불빛 ${formatCheerCount(sidoCount)}개가 켜져 있어요`
      : `${selectedSido.name}엔 아직 불빛이 없어요`;
    if (mySigungu && mySigungu.sidoCode === selectedSido.code) {
      const myCount = countLights(lights, hiddenKinds, { sigunguCode: mySigungu.code });
      subtitle = myCount > 0
        ? `내 동네 ${mySigungu.name}에 ${formatCheerCount(myCount)}개`
        : `내 동네 ${mySigungu.name}의 첫 불빛을 켜보세요`;
    }
  } else {
    title = `전국 ${formatCheerCount(litSidos.size)}곳에 불빛이 켜져 있어요`;
    subtitle = '지역을 누르면 가까이 볼 수 있어요';
  }
  const buttonLabel = selectedSido ? '전국 보기' : mySidoCode ? '내 동네' : null;

  return (
    <View style={styles.card}>
      <Svg width="100%" height="100%" viewBox={view.map((value) => value.toFixed(2)).join(' ')}>
        <Defs>
          {LIGHT_KINDS.map(({ kind, color }) => (
            <RadialGradient key={kind} id={`glow-${kind}`}>
              <Stop offset="0" stopColor={color} stopOpacity={0.95} />
              <Stop offset="0.4" stopColor={color} stopOpacity={0.4} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </RadialGradient>
          ))}
        </Defs>

        {/* 땅 — 본토 + 제주 + 울릉도·독도 작은 칸 (시도 경계선 없음) */}
        <Path d={KOREA_OUTLINE_PATH} {...LAND_STYLE} />
        <Ellipse {...JEJU_ELLIPSE} {...LAND_STYLE} />
        <Rect
          x={ULLEUNG_INSET.box.x} y={ULLEUNG_INSET.box.y} width={ULLEUNG_INSET.box.width} height={ULLEUNG_INSET.box.height}
          rx={ULLEUNG_INSET.box.radius} fill="none" stroke={colors.primary500} strokeOpacity={INSET_STROKE_OPACITY} strokeWidth={0.8}
        />
        <Circle {...ULLEUNG_INSET.ulleung} {...LAND_STYLE} />
        <Circle {...ULLEUNG_INSET.dokdo} {...LAND_STYLE} />
        <SvgText
          x={ULLEUNG_INSET.label.x} y={ULLEUNG_INSET.label.y} fontSize={INSET_LABEL_SIZE} textAnchor="middle"
          fill={colors.faint} fontFamily={fontFamily.regular}
        >
          {ULLEUNG_INSET.label.text}
        </SvgText>

        {/* 불빛 — 큰 것부터(아래) */}
        {placedLights.map((light) => (
          <LightPin key={light.key} light={light} scale={pinScale} breath={reduceMotion ? null : breath} />
        ))}

        {/* 시군구 이름표 — 확대한 시도에서만 */}
        {litSigunguInSelected.map((sigungu) => {
          if (!sigungu) return null;
          const [x, y] = sigunguMapPoint(sigungu);
          return (
            <G key={sigungu.code} transform={`translate(${x} ${y}) scale(${pinScale})`}>
              <SvgText y={SIGUNGU_LABEL_OFFSET} fontSize={SIGUNGU_LABEL_SIZE} textAnchor="middle" fill={colors.line} fontFamily={fontFamily.regular}>
                {sigungu.name}
              </SvgText>
            </G>
          );
        })}

        {/* 시도 이름표 — 불빛 있는 시도만 */}
        {SIDO_LIST.filter((sido) => litSidos.has(sido.code)).map((sido) => {
          const isSelected = sido.code === selectedSidoCode;
          return (
            <G key={sido.code} transform={`translate(${sido.x} ${sido.y}) scale(${pinScale})`}>
              <SvgText
                x={sido.labelAt[0]} y={sido.labelAt[1]} fontSize={SIDO_LABEL_SIZE} textAnchor="middle"
                fill={isSelected ? colors.bg : colors.faint2}
                fontFamily={isSelected ? fontFamily.bold : fontFamily.medium}
                fontWeight={isSelected ? fontWeight.bold : fontWeight.medium}
              >
                {sido.name}
              </SvgText>
            </G>
          );
        })}

        {/* 시도 터치 영역 — 중심 원. SIDO_LIST 순서상 좁은 광역시가 위에 그려진다 */}
        {SIDO_LIST.map((sido) => (
          <Circle
            key={sido.code}
            cx={sido.x} cy={sido.y} r={Math.max(sido.spread, HIT_MIN_RADIUS)}
            fill="transparent"
            onPress={() => selectSido(sido.code)}
            accessible
            accessibilityLabel={sido.name}
          />
        ))}
      </Svg>

      {/* 위쪽 문구 + 버튼 — 한 줄(row)로 두어 좁은 기기에서도 문구가 버튼 밑으로 들어가지 않는다 */}
      <View style={styles.overlay} pointerEvents="box-none">
        <View style={styles.copy} pointerEvents="none">
          <Text style={styles.title}>{title}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        </View>
        {buttonLabel ? (
          <Pressable
            onPress={() => selectSido(selectedSido ? null : mySidoCode)}
            accessibilityRole="button"
            style={styles.mapButton}
          >
            <Text style={styles.mapButtonLabel}>{buttonLabel}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const LAND_STYLE = {
  fill: colors.primary700, fillOpacity: LAND_FILL_OPACITY,
  stroke: colors.primary500, strokeOpacity: COAST_STROKE_OPACITY, strokeWidth: 1,
};

// 불빛 하나 = 후광 + 색 점 + 가운데 밝은 점. 확대 배율의 일부(pinScale)만 따라 커진다.
const LightPin = memo(function LightPin({ light, scale, breath }: {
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

const styles = StyleSheet.create({
  // 화면 너비에 비례한 높이 (시안 카드 342×470)
  card: { width: '100%', aspectRatio: 1 / MAP_ASPECT, borderRadius: radius['2xl'], overflow: 'hidden', backgroundColor: colors.primary },
  overlay: {
    position: 'absolute', top: spacing['3'], left: spacing['3'], right: spacing['3'],
    flexDirection: 'row', alignItems: 'flex-start', gap: spacing['2'],
  },
  copy: { flex: 1 },
  title: { fontSize: fontSize.md, fontFamily: fontFamily.bold, fontWeight: fontWeight.bold, color: colors.bg },
  subtitle: {
    fontSize: fontSize.xs, fontFamily: fontFamily.medium, fontWeight: fontWeight.medium, color: colors.faint2,
    marginTop: spacing['0.5'],
  },
  mapButton: {
    flexShrink: 0, minHeight: MAP_BUTTON_MIN_HEIGHT, justifyContent: 'center',
    paddingHorizontal: spacing['3'], paddingVertical: spacing['1'],
    borderRadius: radius.pill, borderWidth: 1, borderColor: colors.primary500, backgroundColor: colors.primary,
  },
  mapButtonLabel: { fontSize: fontSize.sm, fontFamily: fontFamily.bold, fontWeight: fontWeight.bold, color: colors.bg },
});
