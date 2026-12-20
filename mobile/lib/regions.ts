// 🚀 지역 데이터 — 불빛 지도(하다 구경)의 17개 시도 + 시군구 230곳과 조회 헬퍼.
// 시군구 원본은 regions.data.ts(scripts/build-regions.mjs 생성, 좌표 출처 Wikidata CC0).
// 경계 파일(GADM·SGIS 등)은 상업 이용 조건이 불명확해 쓰지 않는다 — 윤곽은 lightMap.ts 의 단순 해안선.
import { SIGUNGU_ROWS } from './regions.data';

export type Sido = {
  code: string;                              // 시도 2자리
  name: string;                              // 짧은 이름 (서울·경기…)
  x: number;                                 // 지도 좌표 (projectToMap 결과)
  y: number;
  spread: number;                            // 시도의 대략적인 반지름(지도 단위) — 터치 영역·확대 폭 계산용
  labelAt: readonly [number, number];        // 이름표 위치 (시도 중심에서의 차이)
};

export type Sigungu = {
  code: string;                              // 법정동코드 앞 5자리
  sidoCode: string;
  name: string;
  lon: number;
  lat: number;
};

// ─── 투영: 경도·위도 → 지도 좌표 ─────────────────────────────
// 위도 1도 = 100 지도 단위, 경도는 위도 36도 기준으로 줄인다(cos36° ≈ 0.809) — 시안 project() 그대로.
const MAP_ORIGIN_LON = 125.7;
const MAP_ORIGIN_LAT = 38.75;
const UNITS_PER_LAT_DEGREE = 100;
const UNITS_PER_LON_DEGREE = 80.9;

export function projectToMap(lon: number, lat: number): [number, number] {
  return [(lon - MAP_ORIGIN_LON) * UNITS_PER_LON_DEGREE, (MAP_ORIGIN_LAT - lat) * UNITS_PER_LAT_DEGREE];
}

// 울릉도는 본토와 멀어 지도 오른쪽 작은 칸(lightMap.ts ULLEUNG_INSET)에 따로 그린다 — 그 칸 안의 섬 자리
export const ULLEUNG_CODE = '47940';
export const ULLEUNG_INSET_POINT: readonly [number, number] = [356, 113];

// ─── 17개 시도 ────────────────────────────────────────────
// 순서 = 터치 영역 그리는 순서. 넓은 도를 먼저, 좁은 광역시를 나중(위)에 그려야 광역시가 눌린다.
const SIDO_SOURCE: { code: string; name: string; lon: number; lat: number; spread: number; labelAt: [number, number] }[] = [
  { code: '41', name: '경기', lon: 127.30, lat: 37.22, spread: 26, labelAt: [-2, 36] },
  { code: '51', name: '강원', lon: 128.30, lat: 37.75, spread: 30, labelAt: [0, -36] },
  { code: '43', name: '충북', lon: 127.78, lat: 36.78, spread: 16, labelAt: [24, -14] },
  { code: '44', name: '충남', lon: 126.80, lat: 36.50, spread: 20, labelAt: [-8, 30] },
  { code: '52', name: '전북', lon: 127.10, lat: 35.75, spread: 22, labelAt: [-6, 32] },
  { code: '46', name: '전남', lon: 126.95, lat: 34.80, spread: 22, labelAt: [0, 32] },
  { code: '47', name: '경북', lon: 128.75, lat: 36.40, spread: 30, labelAt: [0, -36] },
  { code: '48', name: '경남', lon: 128.25, lat: 35.35, spread: 22, labelAt: [-4, 32] },
  { code: '50', name: '제주', lon: 126.55, lat: 33.38, spread: 14, labelAt: [0, 26] },
  { code: '36', name: '세종', lon: 127.27, lat: 36.56, spread: 5, labelAt: [-16, -6] },
  { code: '30', name: '대전', lon: 127.40, lat: 36.33, spread: 7, labelAt: [18, 12] },
  { code: '29', name: '광주', lon: 126.85, lat: 35.16, spread: 7, labelAt: [-20, 4] },
  { code: '27', name: '대구', lon: 128.60, lat: 35.87, spread: 8, labelAt: [0, 20] },
  { code: '31', name: '울산', lon: 129.30, lat: 35.55, spread: 7, labelAt: [10, -12] },
  { code: '26', name: '부산', lon: 129.05, lat: 35.17, spread: 9, labelAt: [8, 22] },
  { code: '28', name: '인천', lon: 126.62, lat: 37.46, spread: 8, labelAt: [-22, 6] },
  { code: '11', name: '서울', lon: 126.98, lat: 37.56, spread: 13, labelAt: [0, -19] },
];

export const SIDO_LIST: readonly Sido[] = SIDO_SOURCE.map(({ lon, lat, ...rest }) => {
  const [x, y] = projectToMap(lon, lat);
  return { ...rest, x, y };
});

export const SIGUNGU_LIST: readonly Sigungu[] = SIGUNGU_ROWS.map(([code, name, lon, lat]) => ({
  code, sidoCode: code.slice(0, 2), name, lon, lat,
}));

const sidoByCode = new Map(SIDO_LIST.map((sido) => [sido.code, sido]));
const sigunguByCode = new Map(SIGUNGU_LIST.map((sigungu) => [sigungu.code, sigungu]));

export function findSido(code: string | null | undefined): Sido | undefined {
  return code ? sidoByCode.get(code) : undefined;
}

export function findSigungu(code: string | null | undefined): Sigungu | undefined {
  return code ? sigunguByCode.get(code) : undefined;
}

export function sigunguOfSido(sidoCode: string): Sigungu[] {
  return SIGUNGU_LIST.filter((sigungu) => sigungu.sidoCode === sidoCode);
}

// 시군구의 지도 위 자리 — 울릉군만 작은 칸으로 옮긴다
export function sigunguMapPoint(sigungu: Sigungu): [number, number] {
  if (sigungu.code === ULLEUNG_CODE) return [ULLEUNG_INSET_POINT[0], ULLEUNG_INSET_POINT[1]];
  return projectToMap(sigungu.lon, sigungu.lat);
}

// "서울 마포구" / 시도 코드면 "서울". 시군구가 하나뿐인 시도(세종)는 시도 이름만. 모르는 코드는 '' (절대 throw 안 함)
export function regionLabel(code: string | null | undefined): string {
  if (!code) return '';
  const sigungu = findSigungu(code);
  if (!sigungu) return findSido(code)?.name ?? '';
  const sido = findSido(sigungu.sidoCode);
  if (!sido) return sigungu.name;
  return sigunguOfSido(sido.code).length === 1 ? sido.name : `${sido.name} ${sigungu.name}`;
}
