// 🚀 불빛 지도 카드 — 어두운 대한민국 윤곽 위에 하다 불빛. 시도를 누르면 그 시도로 확대(제어 컴포넌트).
// 기준 시안 = prototype/hada-light-map.html. 두 손가락 핀치·＋－ 버튼으로 확대·축소(useLightMapView).
// 누구나 불빛만 눌러서 제목을 볼 수 있다(0108) — 나홀로·응원받기·다함께 불빛은 눌러도 아무 데도 가지 않는다(익명).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, Path, RadialGradient, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { cancelAnimation, Easing, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { GestureDetector } from 'react-native-gesture-handler';
import type { BrowseLightGroup, BrowseOpenLight, ChallengeKind } from '@/lib/types';
import {
  JEJU_ELLIPSE, KOREA_OUTLINE_PATH, LIGHT_KINDS, MAP_ASPECT, ULLEUNG_INSET,
  countLights, hitTestMap, litSidoCodes, pinScaleFor, placeLights, viewForSido,
  type MapView,
} from '@/lib/lightMap';
import { SIDO_LIST, findSido, findSigungu, sigunguMapPoint } from '@/lib/regions';
import { formatCheerCount } from '@/lib/format';
import { haptic } from '@/lib/haptics';
import { colors, fontFamily, fontSize, fontWeight, radius, spacing } from '@/lib/tokens';
import { LightPin } from './LightPin';
import { LightBubble } from './LightBubble';
import { LightZoomButtons } from './LightZoomButtons';
import { useLightMapView } from './useLightMapView';

type Props = {
  lights: BrowseLightGroup[];
  openLights: BrowseOpenLight[];          // 누구나 불빛의 하다 (0108, 실패 시 빈 배열 = 못 누름)
  hiddenKinds: ReadonlySet<ChallengeKind>;
  selectedSidoCode: string | null;        // null = 전국
  myRegionCode: string | null;            // 내 동네(시군구 5자리) 또는 null
  onSelectSido: (sidoCode: string | null) => void;
  onOpenLight: (challengeId: string) => void;   // 누구나 불빛 말풍선을 눌렀을 때
};

const NATION_GLANCE_MS = 900;            // 처음에 전국을 보여주는 시간 — 그다음 내 동네의 시도로 다가간다
const BREATH_HALF_MS = 1800;             // 숨 한 번(커졌다 작아짐) = 3.6초
const LAND_FILL_OPACITY = 0.5;
const COAST_STROKE_OPACITY = 0.6;
const INSET_STROKE_OPACITY = 0.5;
// 지도 안 글자 크기는 dp 가 아니라 지도 단위 — 확대 배율에 따라 화면 크기가 달라진다
const SIDO_LABEL_SIZE = 12;
const SIGUNGU_LABEL_SIZE = 8;
const SIGUNGU_LABEL_OFFSET = 12;         // 시군구 지점 아래로 띄우는 거리
const INSET_LABEL_SIZE = 8;
const MAP_BUTTON_MIN_HEIGHT = 30;        // Android 글자 배율 대응 — 고정 height 대신 minHeight

export default function LightMap({
  lights, openLights, hiddenKinds, selectedSidoCode, myRegionCode, onSelectSido, onOpenLight,
}: Props) {
  const reduceMotion = useReducedMotion();
  const placedLights = useMemo(() => placeLights(lights, hiddenKinds, openLights), [lights, hiddenKinds, openLights]);

  // ─── 말풍선: 누른 누구나 불빛의 key. 그 불빛이 사라지면(분류 숨김·새로고침) 저절로 닫힌다 ───
  const [bubbleKey, setBubbleKey] = useState<string | null>(null);
  const bubbleLight = bubbleKey ? placedLights.find((light) => light.key === bubbleKey) : undefined;

  // ─── 확대·이동: 시도 선택은 650ms 보간, 핀치·＋－ 는 손으로 ───
  const userTouchedRef = useRef(false);
  const onMapTap = (screenX: number, screenY: number, currentView: MapView, layoutWidth: number) => {
    const hit = hitTestMap(currentView, layoutWidth, screenX, screenY, placedLights);
    if (hit?.type === 'light') {
      haptic.tap();
      userTouchedRef.current = true;
      setBubbleKey(hit.light.key);
    } else if (hit?.type === 'sido') {
      selectSido(hit.sidoCode);
    } else {
      setBubbleKey(null);
    }
  };
  const { view, layoutWidth, onLayout, animateTo, zoomIn, zoomOut, gesture } = useLightMapView({
    initialSidoCode: selectedSidoCode,
    reduceMotion,
    onUserZoom: () => { userTouchedRef.current = true; setBubbleKey(null); },
    onTap: onMapTap,
  });
  useEffect(() => {
    setBubbleKey(null);
    animateTo(viewForSido(selectedSidoCode));
  }, [selectedSidoCode, animateTo]);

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

  function selectSido(sidoCode: string | null) {
    userTouchedRef.current = true;
    // 같은 시도를 다시 누르면 선택값이 안 바뀌어 위 효과가 안 돈다 — 손으로 줌한 화면을 그 시도 화면으로 되돌린다
    if (sidoCode === selectedSidoCode) {
      setBubbleKey(null);
      animateTo(viewForSido(sidoCode));
    }
    onSelectSido(sidoCode);
  }

  // ─── 그릴 것 ───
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
      {/* 지도 그림만 제스처로 감싼다 — 위쪽 버튼·말풍선·＋－ 는 형제 View 라 제스처와 겹치지 않는다 */}
      <GestureDetector gesture={gesture}>
      <View style={StyleSheet.absoluteFill} onLayout={onLayout}>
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
        {/* 시도·불빛 터치는 SVG onPress 대신 제스처 탭 + hitTestMap (핀치와 두 번 발화하지 않게) */}
      </Svg>
      </View>
      </GestureDetector>

      {bubbleLight ? (
        <LightBubble light={bubbleLight} view={view} layoutWidth={layoutWidth} onPress={onOpenLight} />
      ) : null}
      <LightZoomButtons onZoomIn={zoomIn} onZoomOut={zoomOut} />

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
