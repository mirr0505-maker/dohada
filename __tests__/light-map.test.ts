// 🚀 불빛 지도 — 지역 데이터 무결성 + 불빛 배치·개수 순수 로직.
// 지역 코드가 틀리면 서버가 내려준 불빛이 엉뚱한 곳에 찍히거나 조용히 사라진다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SIDO_LIST, SIGUNGU_LIST, findSigungu, regionLabel, sigunguOfSido, projectToMap } from '../mobile/lib/regions.ts';
import {
  MAX_LIGHTS_PER_GROUP, NATION_VIEW, ZOOM_CLOSEST_WIDTH, clampView, countLights, hitTestMap, litSidoCodes, panView,
  pinScaleFor, placeLights, viewForSido, zoomViewAt, type MapView, type PlacedLight,
} from '../mobile/lib/lightMap.ts';
import type { BrowseLightGroup, BrowseOpenLight, ChallengeKind } from '../mobile/lib/types.ts';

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

// ─── 누구나 불빛 제목 붙이기 (0108) ───────────────────────────
const openLight = (id: string, regionCode: string, sizeStep: BrowseOpenLight['sizeStep']): BrowseOpenLight =>
  ({ id, title: `제목 ${id}`, regionCode, sizeStep });

test('placeLights — 누구나 그룹의 i번째 불빛에 같은 동네·크기 i번째 하다(최신순)', () => {
  const placed = placeLights(
    [group('11440', 'open', 2, 2)],
    NONE_HIDDEN,
    [openLight('a', '11440', 2), openLight('b', '11440', 2), openLight('x', '11440', 1), openLight('y', '26350', 2)],
  );
  const byIndex = (index: number) => placed.find((light) => light.key === `11440-open-2-${index}`)!;
  assert.equal(byIndex(0).challengeId, 'a');
  assert.equal(byIndex(0).title, '제목 a');
  assert.equal(byIndex(1).challengeId, 'b');
});

test('placeLights — 하다가 모자라면 나머지 불빛은 못 누름, 자리는 그대로', () => {
  const groups = [group('11440', 'open', 1, 3)];
  const withTitles = placeLights(groups, NONE_HIDDEN, [openLight('a', '11440', 1)]);
  assert.deepEqual(withTitles.map((light) => light.challengeId ?? null), ['a', null, null]);
  // 자리·개수는 openLights 유무와 무관
  const plain = placeLights(groups, NONE_HIDDEN);
  assert.deepEqual(withTitles.map(({ x, y, key }) => ({ x, y, key })), plain.map(({ x, y, key }) => ({ x, y, key })));
});

test('placeLights — 다른 분류엔 id·제목이 붙지 않고, 숨긴 누구나는 아예 없음', () => {
  const groups = [group('11440', 'closed', 1, 2), group('11440', 'solo', 1, 1), group('11440', 'open', 1, 1)];
  const opens = [openLight('a', '11440', 1), openLight('b', '11440', 1)];
  const placed = placeLights(groups, NONE_HIDDEN, opens);
  for (const light of placed) {
    if (light.kind === 'open') assert.equal(light.challengeId, 'a');
    else { assert.equal(light.challengeId, undefined); assert.equal(light.title, undefined); }
  }
  const hidden = placeLights(groups, new Set<ChallengeKind>(['open']), opens);
  assert.ok(hidden.every((light) => light.challengeId === undefined));
});

// ─── 손으로 확대·축소·이동 ─────────────────────────────────
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≠ ${expected}`);

test('zoomViewAt — 초점 지점이 제자리, 비율 유지, 한계(가장 가까이·전국)', () => {
  const seoul = viewForSido('11');
  const [focusX, focusY] = [seoul[0] + seoul[2] * 0.3, seoul[1] + seoul[3] * 0.6];
  const zoomed = zoomViewAt(seoul, 2, focusX, focusY);
  near(zoomed[2], seoul[2] / 2);
  near(zoomed[3] / zoomed[2], seoul[3] / seoul[2]);
  near((focusX - zoomed[0]) / zoomed[2], 0.3);   // 화면상 같은 자리
  near((focusY - zoomed[1]) / zoomed[3], 0.6);
  assert.equal(zoomViewAt(seoul, 1000, focusX, focusY)[2], ZOOM_CLOSEST_WIDTH);
  assert.equal(zoomViewAt(seoul, 0.001, focusX, focusY)[2], NATION_VIEW[2]);
});

test('clampView / panView — 범위 밖으로 못 나가고, 시도 화면은 그대로 통과', () => {
  // 범위 = 전국 보기 + 모든 시도 확대 화면을 담는 사각형. 아무리 밀어도 그 밖으로 안 나간다
  const boxes = [NATION_VIEW, ...SIDO_LIST.map((sido) => viewForSido(sido.code))];
  const left = Math.min(...boxes.map((box) => box[0]));
  const top = Math.min(...boxes.map((box) => box[1]));
  const right = Math.max(...boxes.map((box) => box[0] + box[2]));
  const bottom = Math.max(...boxes.map((box) => box[1] + box[3]));
  for (const [dx, dy] of [[-10000, -10000], [10000, 10000]]) {
    for (const start of [NATION_VIEW, viewForSido('11')]) {
      const [x, y, width, height] = panView(start, dx, dy);
      assert.ok(x >= left - 1e-9 && y >= top - 1e-9 && x + width <= right + 1e-9 && y + height <= bottom + 1e-9);
    }
  }
  // 범위는 전국보다 크게 벗어나지 않는다 (시도 화면이 살짝 걸친 만큼만)
  assert.ok(NATION_VIEW[0] - left < 100 && NATION_VIEW[1] - top < 100);
  // 너무 가까운 폭은 한계로
  const tiny: MapView = [100, 100, 5, 5 * (470 / 342)];
  assert.equal(clampView(tiny)[2], ZOOM_CLOSEST_WIDTH);
  // 모든 시도 확대 화면(제주처럼 전국 밖에 걸친 것 포함)은 clamp 해도 바뀌지 않는다 → 핀치 시작 때 튀지 않음
  for (const code of ['11', '50', '51', '36', '26']) {
    const view = viewForSido(code);
    clampView(view).forEach((value, index) => near(value, view[index]));
  }
});

// ─── 터치 판정 ───────────────────────────────────────────
const LAYOUT_WIDTH = 342;
const tapAtMap = (view: MapView, mapX: number, mapY: number) => {
  const dpPerUnit = LAYOUT_WIDTH / view[2];
  return [(mapX - view[0]) * dpPerUnit, (mapY - view[1]) * dpPerUnit] as const;
};
const light = (overrides: Partial<PlacedLight>): PlacedLight =>
  ({ key: 'k', x: 0, y: 0, kind: 'open', sizeStep: 1, regionCode: '11440', ...overrides });

test('hitTestMap — 작은 불빛도 화면 22dp 안이면 눌린다, 밖이면 안 눌린다', () => {
  const view = viewForSido('11');
  const seoul = viewForSido('11');
  const target = light({ key: 'a', challengeId: 'a', x: seoul[0] + 20, y: seoul[1] + 20 });
  const unitsPerDp = view[2] / LAYOUT_WIDTH;
  const [screenX, screenY] = tapAtMap(view, target.x + 20 * unitsPerDp, target.y);
  const hit = hitTestMap(view, LAYOUT_WIDTH, screenX, screenY, [target]);
  assert.equal(hit?.type, 'light');
  const [farX, farY] = tapAtMap(view, target.x + 30 * unitsPerDp, target.y);
  assert.notEqual(hitTestMap(view, LAYOUT_WIDTH, farX, farY, [target])?.type, 'light');
});

test('hitTestMap — 불빛 우선 → 가장 가까운 불빛 → 못 누르는 불빛 무시 → 시도 → 없음', () => {
  const view = NATION_VIEW;
  const seoul = SIDO_LIST.find((sido) => sido.code === '11')!;
  const lights = [
    light({ key: 'far', challengeId: 'far', x: seoul.x + 3, y: seoul.y }),
    light({ key: 'near', challengeId: 'near', x: seoul.x + 1, y: seoul.y }),
    light({ key: 'anon', kind: 'closed', x: seoul.x, y: seoul.y }),   // 다른 분류 — 못 누름
  ];
  const [screenX, screenY] = tapAtMap(view, seoul.x, seoul.y);
  const hit = hitTestMap(view, LAYOUT_WIDTH, screenX, screenY, lights);
  assert.equal(hit?.type === 'light' ? hit.light.key : null, 'near');
  // 누를 수 있는 불빛이 없으면 시도
  const sidoHit = hitTestMap(view, LAYOUT_WIDTH, screenX, screenY, [lights[2]]);
  assert.deepEqual(sidoHit, { type: 'sido', sidoCode: '11' });
  // 바다 한가운데 = 없음
  const [seaX, seaY] = tapAtMap(view, NATION_VIEW[0] + 2, NATION_VIEW[1] + NATION_VIEW[3] - 2);
  assert.equal(hitTestMap(view, LAYOUT_WIDTH, seaX, seaY, lights), null);
  // 카드 크기를 아직 모르면 아무것도 안 눌린다
  assert.equal(hitTestMap(view, 0, screenX, screenY, lights), null);
});
