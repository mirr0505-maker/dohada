// 🚀 불빛 지도 화면(viewBox) 상태 — 시도 확대 애니메이션 + 두 손가락 핀치 + ＋－ 버튼 + 탭을 한곳에서.
//   한 손가락 드래그는 일부러 잡지 않는다 — 지도가 세로 목록(FlatList 헤더) 안이라 한 손가락은 항상 목록 스크롤.
//   탭도 SVG onPress 대신 Gesture.Tap 으로 받는다(핀치와 SVG 터치가 겹쳐 두 번 발화하지 않게). 판정은 lightMap.ts 순수 함수.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import { ZOOM_BUTTON_FACTOR, panView, viewForSido, zoomViewAt, type MapView } from '@/lib/lightMap';

const ZOOM_DURATION_MS = 650;        // 시도 확대·전국 보기
const ZOOM_BUTTON_DURATION_MS = 250; // ＋－ 버튼은 짧게
const TAP_MAX_DISTANCE = 10;         // 이보다 많이 움직이면 탭이 아니라 스크롤

type Options = {
  initialSidoCode: string | null;
  reduceMotion: boolean;
  onUserZoom: () => void;                        // 손으로 확대·축소 시작 — 말풍선 닫기·자동 확대 멈춤
  onTap: (screenX: number, screenY: number, view: MapView, layoutWidth: number) => void;
};

export function useLightMapView({ initialSidoCode, reduceMotion, onUserZoom, onTap }: Options) {
  const [view, setView] = useState<MapView>(() => viewForSido(initialSidoCode));
  const viewRef = useRef<MapView>(view);
  const frameRef = useRef(0);
  const [layoutWidth, setLayoutWidth] = useState(0);
  const layoutWidthRef = useRef(0);
  const latestRef = useRef({ onUserZoom, onTap });
  latestRef.current = { onUserZoom, onTap };

  const applyView = useCallback((next: MapView) => {
    viewRef.current = next;
    setView(next);
  }, []);

  const stopAnimation = useCallback(() => cancelAnimationFrame(frameRef.current), []);

  // viewBox 를 target 까지 보간 (빠르게 출발해 천천히 멈춤). 동작 줄이기면 즉시
  const animateTo = useCallback((target: MapView, durationMs: number = ZOOM_DURATION_MS) => {
    stopAnimation();
    if (reduceMotion) { applyView(target); return; }
    const from = viewRef.current;
    const startedAt = Date.now();
    const tick = () => {
      const progress = Math.min(1, (Date.now() - startedAt) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);   // ease-out cubic
      applyView(from.map((value, index) => value + (target[index] - value) * eased) as unknown as MapView);
      if (progress < 1) frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
  }, [reduceMotion, applyView, stopAnimation]);

  useEffect(() => stopAnimation, [stopAnimation]);

  // ＋－ 버튼 — 지금 화면 가운데를 기준으로
  const zoomBy = useCallback((factor: number) => {
    latestRef.current.onUserZoom();
    const [x, y, width, height] = viewRef.current;
    animateTo(zoomViewAt(viewRef.current, factor, x + width / 2, y + height / 2), ZOOM_BUTTON_DURATION_MS);
  }, [animateTo]);
  const zoomIn = useCallback(() => zoomBy(ZOOM_BUTTON_FACTOR), [zoomBy]);
  const zoomOut = useCallback(() => zoomBy(1 / ZOOM_BUTTON_FACTOR), [zoomBy]);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    layoutWidthRef.current = event.nativeEvent.layout.width;
    setLayoutWidth(event.nativeEvent.layout.width);
  }, []);

  // ─── 제스처: 두 손가락 핀치(확대·축소 + 손가락 사이 지점 이동) / 탭 — 먼저 시작된 쪽만 (Race) ───
  const gesture = useMemo(() => {
    const last = { scale: 1, focalX: 0, focalY: 0 };
    const pinch = Gesture.Pinch()
      .runOnJS(true)
      .onStart((event) => {
        stopAnimation();
        latestRef.current.onUserZoom();
        last.scale = event.scale;
        last.focalX = event.focalX;
        last.focalY = event.focalY;
      })
      .onUpdate((event) => {
        const width = layoutWidthRef.current;
        if (width <= 0 || last.scale <= 0) return;
        const current = viewRef.current;
        const unitsPerDp = current[2] / width;
        // 직전 손가락 사이 지점(지도 좌표)을 고정한 채 배율만큼 확대 → 손가락이 움직인 만큼 지도도 따라 이동
        const zoomed = zoomViewAt(
          current, event.scale / last.scale,
          current[0] + last.focalX * unitsPerDp, current[1] + last.focalY * unitsPerDp,
        );
        const zoomedUnitsPerDp = zoomed[2] / width;
        applyView(panView(
          zoomed,
          -(event.focalX - last.focalX) * zoomedUnitsPerDp,
          -(event.focalY - last.focalY) * zoomedUnitsPerDp,
        ));
        last.scale = event.scale;
        last.focalX = event.focalX;
        last.focalY = event.focalY;
      });
    const tap = Gesture.Tap()
      .runOnJS(true)
      .maxDistance(TAP_MAX_DISTANCE)
      .onEnd((event, success) => {
        if (success) latestRef.current.onTap(event.x, event.y, viewRef.current, layoutWidthRef.current);
      });
    return Gesture.Race(pinch, tap);
  }, [applyView, stopAnimation]);

  return { view, layoutWidth, onLayout, animateTo, zoomIn, zoomOut, gesture };
}
