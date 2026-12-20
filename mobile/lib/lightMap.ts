// 🚀 불빛 지도 순수 로직 — 윤곽선·불빛 자리·확대 계산·개수 세기. React 의존 없음(테스트 대상).
// 기준 시안 = prototype/hada-light-map.html
import type { BrowseLightGroup, BrowseOpenLight, ChallengeKind } from '@/lib/types';
import { colors } from './tokens';
import { SIDO_LIST, findSido, findSigungu, projectToMap, sigunguMapPoint } from './regions';

export type LightSizeStep = BrowseLightGroup['sizeStep'];
export type MapView = readonly [number, number, number, number];   // [x, y, w, h] — SVG viewBox

// ─── 4분류: 칩·지도 순서 = 새로 만들기 화면(create.tsx ROOM_TYPES), 이름·색 = discover.tsx KIND_BADGE ───
export const LIGHT_KINDS: readonly { kind: ChallengeKind; label: string; color: string }[] = [
  { kind: 'cheered', label: '응원받기', color: colors.gold },
  { kind: 'solo', label: '나홀로', color: colors.faint },
  { kind: 'closed', label: '다함께', color: colors.brand },
  { kind: 'open', label: '누구나', color: colors.done },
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
  // 누구나(open) 불빛만 — 눌렀을 때 보여줄 하다 (0108). 없으면 못 누르는 불빛(익명)
  challengeId?: string;
  title?: string;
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

// openLights = 누구나 불빛의 하다(최신순, 0108). 자리·개수는 그룹 기준 그대로 두고,
// 누구나 그룹의 i번째 불빛에 같은 동네·크기의 i번째 하다를 붙인다. 모자라면 그 불빛은 못 누른다.
export function placeLights(
  groups: readonly BrowseLightGroup[],
  hiddenKinds: ReadonlySet<ChallengeKind>,
  openLights: readonly BrowseOpenLight[] = [],
): PlacedLight[] {
  const openByGroup = new Map<string, BrowseOpenLight[]>();
  for (const openLight of openLights) {
    const groupKey = `${openLight.regionCode}|${openLight.sizeStep}`;
    const list = openByGroup.get(groupKey);
    if (list) list.push(openLight); else openByGroup.set(groupKey, [openLight]);
  }
  const placed: PlacedLight[] = [];
  for (const group of groups) {
    if (hiddenKinds.has(group.kind)) continue;
    const sigungu = findSigungu(group.regionCode);
    if (!sigungu) continue;                                   // 모르는 코드는 조용히 건너뛴다
    const [centerX, centerY] = sigunguMapPoint(sigungu);
    const random = makeRandom(hashSeed(`${group.regionCode}|${group.kind}|${group.sizeStep}`));
    const drawCount = Math.min(Math.max(0, Math.floor(group.count)), MAX_LIGHTS_PER_GROUP);
    const groupOpenLights = group.kind === 'open' ? openByGroup.get(`${group.regionCode}|${group.sizeStep}`) ?? [] : [];
    for (let index = 0; index < drawCount; index++) {
      const angle = random() * Math.PI * 2;
      const distance = SCATTER_RADIUS * Math.sqrt(random());   // sqrt = 원 안에 고르게
      const openLight = groupOpenLights[index];
      placed.push({
        key: `${group.regionCode}-${group.kind}-${group.sizeStep}-${index}`,
        x: centerX + Math.cos(angle) * distance,
        y: centerY + Math.sin(angle) * distance,
        kind: group.kind,
        sizeStep: group.sizeStep,
        regionCode: group.regionCode,
        ...(openLight ? { challengeId: openLight.id, title: openLight.title } : {}),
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

// ─── 손으로 확대·축소·이동 (핀치·＋－ 버튼) ─────────────────
// 가장 가까이 = 폭 40 지도 단위(≈ 경도 0.5도) — 서울 자치구 불빛이 손가락으로 따로 눌릴 만큼. 가장 멀리 = 전국 보기
export const ZOOM_CLOSEST_WIDTH = 40;
export const ZOOM_BUTTON_FACTOR = 2;   // ＋ 한 번 = 2배 가까이, － 한 번 = 2배 멀리

// 움직일 수 있는 범위 = 전국 보기 + 모든 시도 확대 화면을 다 담는 사각형.
// 이유: 제주처럼 전국 보기 밖으로 살짝 걸친 시도 화면에서 핀치를 시작해도 화면이 튀지 않게.
const MAP_BOUNDS = SIDO_LIST.reduce(
  (bounds, sido) => {
    const [x, y, width, height] = viewForSido(sido.code);
    return {
      left: Math.min(bounds.left, x), top: Math.min(bounds.top, y),
      right: Math.max(bounds.right, x + width), bottom: Math.max(bounds.bottom, y + height),
    };
  },
  { left: NATION_VIEW_X, top: NATION_VIEW_Y, right: NATION_VIEW_X + NATION_VIEW_WIDTH, bottom: NATION_VIEW_Y + NATION_VIEW_WIDTH * MAP_ASPECT },
);

function clampRange(value: number, min: number, max: number): number {
  if (max < min) return (min + max) / 2;
  return Math.min(max, Math.max(min, value));
}

// 폭은 [가장 가까이, 전국] 사이로, 위치는 지도 범위 안으로. 세로/가로 비는 유지한다.
export function clampView(view: MapView): MapView {
  const aspect = view[3] / view[2];
  const width = clampRange(view[2], ZOOM_CLOSEST_WIDTH, NATION_VIEW_WIDTH);
  const height = width * aspect;
  return [
    clampRange(view[0], MAP_BOUNDS.left, MAP_BOUNDS.right - width),
    clampRange(view[1], MAP_BOUNDS.top, MAP_BOUNDS.bottom - height),
    width,
    height,
  ];
}

// factor > 1 이면 가까이(폭이 1/factor). (focusX, focusY) 지도 지점이 화면에서 제자리에 머문다.
export function zoomViewAt(view: MapView, factor: number, focusX: number, focusY: number): MapView {
  const width = clampRange(view[2] / factor, ZOOM_CLOSEST_WIDTH, NATION_VIEW_WIDTH);
  const ratio = width / view[2];
  return clampView([focusX - (focusX - view[0]) * ratio, focusY - (focusY - view[1]) * ratio, width, view[3] * ratio]);
}

// 지도 단위로 옮긴다 (dx > 0 = 화면이 동쪽을 더 보여줌)
export function panView(view: MapView, dx: number, dy: number): MapView {
  return clampView([view[0] + dx, view[1] + dy, view[2], view[3]]);
}

// ─── 터치 판정 ───────────────────────────────────────────
// 카드 비율 = view 비율이라 화면 좌표 → 지도 좌표는 선형: 지도 = view 시작 + 화면 × (view 폭 / 카드 폭)
const LIGHT_TOUCH_MIN_DP = 22;   // 작은 불빛도 손가락 끝 크기(화면 22dp 반경)로는 눌린다
const SIDO_HIT_MIN_RADIUS = 12;  // 작은 광역시도 손가락으로 누를 수 있게 (지도 단위)

export type MapHit = { type: 'light'; light: PlacedLight } | { type: 'sido'; sidoCode: string } | null;

// ① 누를 수 있는 불빛(challengeId 있는 것) 중 가장 가까운 것 → ② 시도 원(좁은 광역시 우선) → ③ 없음
export function hitTestMap(
  view: MapView, layoutWidth: number, screenX: number, screenY: number, lights: readonly PlacedLight[],
): MapHit {
  if (layoutWidth <= 0) return null;
  const unitsPerDp = view[2] / layoutWidth;
  const mapX = view[0] + screenX * unitsPerDp;
  const mapY = view[1] + screenY * unitsPerDp;
  const pinScale = pinScaleFor(view[2]);

  let nearest: PlacedLight | null = null;
  let nearestDistance = Infinity;
  for (const light of lights) {
    if (!light.challengeId) continue;
    const hitRadius = Math.max(LIGHT_TOUCH_MIN_DP * unitsPerDp, SIZE_STEPS[light.sizeStep].halo * pinScale);
    const distance = Math.hypot(light.x - mapX, light.y - mapY);
    if (distance <= hitRadius && distance < nearestDistance) {
      nearest = light;
      nearestDistance = distance;
    }
  }
  if (nearest) return { type: 'light', light: nearest };

  // SIDO_LIST 뒤쪽(좁은 광역시)이 예전 SVG 터치 원에서도 위에 그려져 먼저 눌렸다 — 같은 순서 유지
  for (let index = SIDO_LIST.length - 1; index >= 0; index--) {
    const sido = SIDO_LIST[index];
    if (Math.hypot(sido.x - mapX, sido.y - mapY) <= Math.max(sido.spread, SIDO_HIT_MIN_RADIUS)) {
      return { type: 'sido', sidoCode: sido.code };
    }
  }
  return null;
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
