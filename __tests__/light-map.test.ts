// 🚀 불빛 지도 — 지역 데이터 무결성 + 불빛 배치·개수 순수 로직.
// 지역 코드가 틀리면 서버가 내려준 불빛이 엉뚱한 곳에 찍히거나 조용히 사라진다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SIDO_LIST, SIGUNGU_LIST, findSigungu, regionLabel, sigunguOfSido, projectToMap } from '../mobile/lib/regions.ts';
import {
  MAX_LIGHTS_PER_GROUP, NATION_VIEW, countLights, litSidoCodes, pinScaleFor, placeLights, viewForSido,
} from '../mobile/lib/lightMap.ts';
import type { BrowseLightGroup, ChallengeKind } from '../mobile/lib/types.ts';

const NONE_HIDDEN: ReadonlySet<ChallengeKind> = new Set();
const group = (regionCode: string, kind: ChallengeKind, sizeStep: BrowseLightGroup['sizeStep'], count: number): BrowseLightGroup =>
  ({ regionCode, kind, sizeStep, count });

// ─── 지역 데이터 ───────────────────────────────────────────
test('시도는 17개, 코드 2자리·중복 없음', () => {
  assert.equal(SIDO_LIST.length, 17);
  const codes = SIDO_LIST.map((sido) => sido.code);
  assert.equal(new Set(codes).size, 17);
  for (const code of codes) assert.match(code, /^\d{2}$/);
});

test('시군구 코드는 5자리·유일, 앞 2자리 = sidoCode = 아는 시도', () => {
  const sidoCodes = new Set(SIDO_LIST.map((sido) => sido.code));
  const codes = SIGUNGU_LIST.map((sigungu) => sigungu.code);
  assert.equal(new Set(codes).size, codes.length, '코드 중복');
  for (const sigungu of SIGUNGU_LIST) {
    assert.match(sigungu.code, /^\d{5}$/);
    assert.equal(sigungu.code.slice(0, 2), sigungu.sidoCode, sigungu.code);
    assert.ok(sidoCodes.has(sigungu.sidoCode), sigungu.code);
  }
});

test('시군구 개수 = 230 (일반구 있는 시는 하나로)', () => {
  assert.equal(SIGUNGU_LIST.length, 230);
});

test('현행 코드 체계 — 강원 51·전북 52·세종 36110·군위군 대구 27720', () => {
  assert.equal(findSigungu('51110')?.name, '춘천시');
  assert.equal(findSigungu('52110')?.name, '전주시');
  assert.equal(findSigungu('36110')?.name, '세종시');
  assert.equal(findSigungu('27720')?.name, '군위군');
  assert.equal(findSigungu('42110'), undefined, '옛 강원 코드는 없어야 함');
  assert.equal(findSigungu('45110'), undefined, '옛 전북 코드는 없어야 함');
});

test('17개 시도 모두 시군구를 가진다', () => {
  for (const sido of SIDO_LIST) assert.ok(sigunguOfSido(sido.code).length > 0, sido.name);
});

test('시군구 좌표는 한국 범위 안 (독도·울릉 포함)', () => {
  for (const sigungu of SIGUNGU_LIST) {
    assert.ok(sigungu.lon >= 124.5 && sigungu.lon <= 131, `${sigungu.code} lon ${sigungu.lon}`);
    assert.ok(sigungu.lat >= 33 && sigungu.lat <= 38.7, `${sigungu.code} lat ${sigungu.lat}`);
  }
});

test('regionLabel — 시군구·시도·세종·모르는 코드', () => {
  assert.equal(regionLabel('11440'), '서울 마포구');
  assert.equal(regionLabel('11'), '서울');
  assert.equal(regionLabel('36110'), '세종');
  assert.equal(regionLabel('99999'), '');
  assert.equal(regionLabel(''), '');
  assert.equal(regionLabel(null), '');
  assert.equal(regionLabel(undefined), '');
});

test('projectToMap — 시안 투영식과 같다', () => {
  const [x, y] = projectToMap(126.98, 37.56);
  assert.ok(Math.abs(x - (126.98 - 125.7) * 80.9) < 1e-9);
  assert.ok(Math.abs(y - (38.75 - 37.56) * 100) < 1e-9);
});

// ─── 불빛 배치 ─────────────────────────────────────────────
test('placeLights — 같은 입력이면 같은 자리 (결정적)', () => {
  const groups = [group('11440', 'open', 2, 3), group('26350', 'solo', 1, 2)];
  assert.deepEqual(placeLights(groups, NONE_HIDDEN), placeLights(groups, NONE_HIDDEN));
  // 다른 그룹이 끼어도 기존 그룹 불빛 자리는 그대로 (시드가 그룹 기준)
  const before = placeLights([groups[0]], NONE_HIDDEN);
  const after = placeLights([group('41110', 'closed', 3, 5), groups[0]], NONE_HIDDEN).filter((light) => light.regionCode === '11440');
  assert.deepEqual(after, before);
});

test('placeLights — 그룹당 상한, 키 유일', () => {
  const placed = placeLights([group('11440', 'open', 1, 500)], NONE_HIDDEN);
  assert.equal(placed.length, MAX_LIGHTS_PER_GROUP);
  assert.equal(new Set(placed.map((light) => light.key)).size, placed.length);
});

test('placeLights — 숨긴 분류 제외, 모르는 코드 무시, count 0 무시', () => {
  const groups = [group('11440', 'open', 1, 2), group('11440', 'solo', 1, 2), group('99999', 'closed', 1, 3), group('26350', 'cheered', 2, 0)];
  const placed = placeLights(groups, new Set<ChallengeKind>(['solo']));
  assert.equal(placed.length, 2);
  assert.ok(placed.every((light) => light.kind === 'open'));
});

test('placeLights — 큰 불빛이 먼저(아래), 시군구 지점 가까이', () => {
  const placed = placeLights([group('11440', 'open', 1, 3), group('11440', 'closed', 5, 2), group('11440', 'solo', 3, 1)], NONE_HIDDEN);
  const steps = placed.map((light) => light.sizeStep);
  assert.deepEqual(steps, [...steps].sort((first, second) => second - first));
  const sigungu = findSigungu('11440')!;
  const [centerX, centerY] = projectToMap(sigungu.lon, sigungu.lat);
  for (const light of placed) assert.ok(Math.hypot(light.x - centerX, light.y - centerY) <= 4 + 1e-9);
});

// ─── 개수 ─────────────────────────────────────────────────
test('countLights / litSidoCodes — 실제 개수(상한 무관)·숨김·지역 필터', () => {
  const groups = [
    group('11440', 'open', 2, 30),     // 서울 마포
    group('11680', 'solo', 1, 2),      // 서울 강남
    group('26350', 'closed', 3, 5),    // 부산 해운대
    group('99999', 'open', 1, 100),    // 모르는 코드 — 세지 않음
  ];
  assert.equal(countLights(groups, NONE_HIDDEN), 37);
  assert.equal(countLights(groups, NONE_HIDDEN, { sidoCode: '11' }), 32);
  assert.equal(countLights(groups, NONE_HIDDEN, { sigunguCode: '11440' }), 30);
  assert.equal(countLights(groups, new Set<ChallengeKind>(['open']), { sidoCode: '11' }), 2);
  assert.equal(countLights(groups, NONE_HIDDEN, { sidoCode: '50' }), 0);
  assert.deepEqual([...litSidoCodes(groups, NONE_HIDDEN)].sort(), ['11', '26']);
  assert.deepEqual([...litSidoCodes(groups, new Set<ChallengeKind>(['closed']))], ['11']);
});

// ─── 확대 ─────────────────────────────────────────────────
test('viewForSido — 전국·시도·모르는 코드, pinScale', () => {
  assert.deepEqual(viewForSido(null), NATION_VIEW);
  assert.deepEqual(viewForSido('00'), NATION_VIEW);
  const [, , seoulWidth, seoulHeight] = viewForSido('11');
  assert.equal(seoulWidth, 130);
  assert.ok(Math.abs(seoulHeight / seoulWidth - 470 / 342) < 1e-9);
  assert.equal(viewForSido('36')[2], 110);    // 좁은 세종은 최소 폭
  assert.equal(viewForSido('51')[2], 260);    // 넓은 강원은 최대 폭
  assert.equal(pinScaleFor(NATION_VIEW[2]), 1);
  assert.ok(pinScaleFor(110) < 1);
});
