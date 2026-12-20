// 🚀 불빛 지도 순수 로직 — 윤곽선·불빛 자리·확대 계산·개수 세기. React 의존 없음(테스트 대상).
// 기준 시안 = prototype/hada-light-map.html
import type { BrowseLightGroup, ChallengeKind } from '@/lib/types';
import { colors } from './tokens';
import { findSido, findSigungu, projectToMap, sigunguMapPoint } from './regions';

export type LightSizeStep = BrowseLightGroup['sizeStep'];
export type MapView = readonly [number, number, number, number];   // [x, y, w, h] — SVG viewBox

// ─── 4분류: 칩·지도 순서 = 새로 만들기 화면(create.tsx ROOM_TYPES), 색 = discover.tsx KIND_BADGE ───
export const LIGHT_KINDS: readonly { kind: ChallengeKind; label: string; color: string }[] = [
  { kind: 'cheered', label: '응원받기', color: colors.gold },
  { kind: 'solo', label: '혼자만의 다짐', color: colors.faint },
  { kind: 'closed', label: '함께 하기', color: colors.brand },
  { kind: 'open', label: '누구나 합류', color: colors.done },
];

// 불빛 크기 5단계 (지도 단위). core = 가운데 점, halo = 후광 반지름 — 시안 SIZE_STEPS 그대로
export const SIZE_STEPS: Record<LightSizeStep, { core: number; halo: number }> = {
  1: { core: 2.2, halo: 5 },
  2: { core: 2.8, halo: 9 },
  3: { core: 3.4, halo: 14 },
  4: { core: 4.0, halo: 20 },
  5: { core: 4.6, halo: 27 },
};
export const BREATHING_SIZE_STEP: LightSizeStep = 5;   // 이 단계만 천천히 숨 쉰다

// ─── 지도 바탕 ─────────────────────────────────────────────
export const MAP_ASPECT = 470 / 342;                 // 지도 카드 세로/가로 비 (시안 카드 470×342)
// 전국 보기 — 위쪽 문구에 가려지지 않게 지도 위아래로 여백을 둔다
const NATION_VIEW_X = -81;
const NATION_VIEW_Y = -60;
const NATION_VIEW_WIDTH = 502;
export const NATION_VIEW: MapView = [NATION_VIEW_X, NATION_VIEW_Y, NATION_VIEW_WIDTH, NATION_VIEW_WIDTH * MAP_ASPECT];

// 본토 해안선 (경도, 위도) — 단순화한 윤곽 (시안 COAST)
const COAST: readonly (readonly [number, number])[] = [
  [126.68, 37.95], [127.10, 38.28], [127.80, 38.32], [128.36, 38.61], [128.60, 38.20], [128.95, 37.77],
  [129.35, 37.10], [129.45, 36.60], [129.40, 36.10], [129.57, 36.05], [129.42, 35.80], [129.45, 35.50],
  [129.25, 35.20], [129.00, 35.05], [128.60, 34.85], [128.40, 34.85], [128.05, 34.92], [127.75, 34.72],
  [127.35, 34.52], [126.95, 34.40], [126.55, 34.30], [126.25, 34.45], [126.35, 34.80], [126.25, 35.10],
  [126.45, 35.45], [126.50, 35.75], [126.65, 35.98], [126.50, 36.30], [126.15, 36.70], [126.35, 36.95],
  [126.75, 36.95], [126.60, 37.20], [126.60, 37.45], [126.40, 37.65],
];

// 점들을 부드러운 닫힌 곡선으로 잇는다 (Catmull-Rom → 3차 베지어, 1/6 = Catmull-Rom 표준 계수)
function smoothClosedPath(points: readonly (readonly [number, number])[]): string {
  const count = points.length;
  const fixed = (value: number) => value.toFixed(1);
  let path = `M${fixed(points[0][0])},${fixed(points[0][1])}`;
  for (let i = 0; i < count; i++) {
    const before = points[(i - 1 + count) % count];
    const from = points[i];
    const to = points[(i + 1) % count];
    const after = points[(i + 2) % count];
    const control1 = [from[0] + (to[0] - before[0]) / 6, from[1] + (to[1] - before[1]) / 6];
    const control2 = [to[0] - (after[0] - from[0]) / 6, to[1] - (after[1] - from[1]) / 6];
    path += ` C${fixed(control1[0])},${fixed(control1[1])} ${fixed(control2[0])},${fixed(control2[1])} ${fixed(to[0])},${fixed(to[1])}`;
  }
  return `${path}Z`;
}

export const KOREA_OUTLINE_PATH = smoothClosedPath(COAST.map(([lon, lat]) => projectToMap(lon, lat)));

// 제주는 타원 하나로 (시안과 같은 크기)
const [jejuX, jejuY] = projectToMap(126.55, 33.38);
export const JEJU_ELLIPSE = { cx: jejuX, cy: jejuY, rx: 36, ry: 15 };

// 울릉도·독도 작은 칸 — 섬 자리는 regions.ts ULLEUNG_INSET_POINT 와 맞춘다
export const ULLEUNG_INSET = {
  box: { x: 338, y: 96, width: 66, height: 42, radius: 6 },
  ulleung: { cx: 356, cy: 113, r: 3 },
  dokdo: { cx: 387, cy: 117, r: 1.6 },
  label: { x: 371, y: 132, text: '울릉도 · 독도' },
};

// ─── 불빛 자리 ─────────────────────────────────────────────
export type PlacedLight = {
  key: string;
  x: number;
  y: number;
  kind: ChallengeKind;
  sizeStep: LightSizeStep;
  regionCode: string;
};

// 한 그룹(같은 시군구·분류·크기)에서 그리는 불빛 수 상한.
// 이유: ① 불빛마다 SVG 원 3개라 수백 개면 확대 애니메이션이 끊긴다 ② 한 점 둘레에 수십 개면 어차피 한 덩어리로 뭉쳐 보인다.
// 실제 개수는 countLights 로 문구에 따로 보여준다.
export const MAX_LIGHTS_PER_GROUP = 12;
// 시군구 지점에서 불빛이 흩어지는 최대 거리(지도 단위 ≈ 위도 0.04도) — 이웃 자치구 지점과 덜 섞이게 작게
const SCATTER_RADIUS = 4;

// 문자열 → 32비트 시드 (FNV-1a)
function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash | 0;
}

// 고정 시드 난수 (mulberry32) — 같은 입력이면 매번 같은 자리
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export function placeLights(groups: readonly BrowseLightGroup[], hiddenKinds: ReadonlySet<ChallengeKind>): PlacedLight[] {
  const placed: PlacedLight[] = [];
  for (const group of groups) {
    if (hiddenKinds.has(group.kind)) continue;
    const sigungu = findSigungu(group.regionCode);
    if (!sigungu) continue;                                   // 모르는 코드는 조용히 건너뛴다
    const [centerX, centerY] = sigunguMapPoint(sigungu);
    const random = makeRandom(hashSeed(`${group.regionCode}|${group.kind}|${group.sizeStep}`));
    const drawCount = Math.min(Math.max(0, Math.floor(group.count)), MAX_LIGHTS_PER_GROUP);
    for (let index = 0; index < drawCount; index++) {
      const angle = random() * Math.PI * 2;
      const distance = SCATTER_RADIUS * Math.sqrt(random());   // sqrt = 원 안에 고르게
      placed.push({
        key: `${group.regionCode}-${group.kind}-${group.sizeStep}-${index}`,
        x: centerX + Math.cos(angle) * distance,
        y: centerY + Math.sin(angle) * distance,
        kind: group.kind,
        sizeStep: group.sizeStep,
        regionCode: group.regionCode,
      });
    }
  }
  // 큰 불빛을 먼저(아래에) 그려야 작은 불빛이 가려지지 않는다. sort 는 안정 정렬이라 같은 단계 순서는 유지
  return placed.sort((first, second) => second.sizeStep - first.sizeStep);
}

// ─── 확대·이동 ─────────────────────────────────────────────
const ZOOM_WIDTH_PER_SPREAD = 10;   // 시도 반지름의 10배 폭으로 보여준다
const ZOOM_MIN_WIDTH = 110;         // 좁은 광역시도 이보다 더 가까이 가지 않는다
const ZOOM_MAX_WIDTH = 260;         // 넓은 도도 이보다 멀리 두지 않는다

export function viewForSido(sidoCode: string | null, mapAspect: number = MAP_ASPECT): MapView {
  const sido = findSido(sidoCode);
  if (!sido) return [NATION_VIEW_X, NATION_VIEW_Y, NATION_VIEW_WIDTH, NATION_VIEW_WIDTH * mapAspect];
  const width = Math.min(ZOOM_MAX_WIDTH, Math.max(ZOOM_MIN_WIDTH, sido.spread * ZOOM_WIDTH_PER_SPREAD));
  const height = width * mapAspect;
  return [sido.x - width / 2, sido.y - height / 2, width, height];
}

// 확대해도 불빛·이름표가 화면에서 너무 커지지 않게 지도 배율의 일부(0.7 제곱)만 따라간다
const PIN_SCALE_EXPONENT = 0.7;
export function pinScaleFor(viewWidth: number): number {
  return Math.pow(viewWidth / NATION_VIEW_WIDTH, PIN_SCALE_EXPONENT);
}

// ─── 개수 ─────────────────────────────────────────────────
// 그리는 상한과 무관하게 실제 개수를 센다. 모르는 코드는 지도에 없으니 세지 않는다.
export function countLights(
  groups: readonly BrowseLightGroup[],
  hiddenKinds: ReadonlySet<ChallengeKind>,
  area: { sidoCode?: string; sigunguCode?: string } = {},
): number {
  let total = 0;
  for (const group of groups) {
    if (hiddenKinds.has(group.kind)) continue;
    const sigungu = findSigungu(group.regionCode);
    if (!sigungu) continue;
    if (area.sidoCode && sigungu.sidoCode !== area.sidoCode) continue;
    if (area.sigunguCode && sigungu.code !== area.sigunguCode) continue;
    total += Math.max(0, group.count);
  }
  return total;
}

export function litSidoCodes(groups: readonly BrowseLightGroup[], hiddenKinds: ReadonlySet<ChallengeKind>): Set<string> {
  const lit = new Set<string>();
  for (const group of groups) {
    if (hiddenKinds.has(group.kind) || group.count <= 0) continue;
    const sigungu = findSigungu(group.regionCode);
    if (sigungu) lit.add(sigungu.sidoCode);
  }
  return lit;
}
