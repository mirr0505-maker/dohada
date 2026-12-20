// 🚀 불빛 지도 시군구 데이터 생성기 — mobile/lib/regions.data.ts 를 만든다.
//
// 실행: 루트에서 `node scripts/build-regions.mjs` (Node 18+ 내장 fetch 만 사용, 의존성 없음)
//
// 데이터 출처(라이선스):
//   - 코드·이름 = 정부 표준 법정동코드 앞 5자리(아래 SIGUNGU_TABLE 에 손으로 고정). 일반구가 있는 시는 시 하나로.
//   - 좌표 = Wikidata(CC0) SPARQL 의 P625(좌표). 시청·군청 위치 수준(±0.05도)이면 충분하다.
//   - GADM·통계청 SGIS·southkorea-maps 같은 경계 파일은 상업 이용 조건이 불명확해 쓰지 않는다.
//   - Wikidata 에서 못 찾은 항목만 KNOWLEDGE_COORDS(사람이 아는 시청·군청 좌표)로 채우고, 생성 파일에 표시한다.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUTPUT_PATH = fileURLToPath(new URL('../mobile/lib/regions.data.ts', import.meta.url));
const SPARQL_ENDPOINT = 'https://query.wikidata.org/sparql';
const USER_AGENT = 'dohada-region-builder/1.0';
// 같은 항목에 좌표가 여러 개일 때 이보다 멀리 떨어져 있으면 경고만 찍는다(평균을 쓴다)
const COORD_SPREAD_WARN_DEG = 0.1;

// 시도 2자리 코드 → Wikidata 에서 쓰는 정식 이름(옛 이름 포함)
const SIDO_WIKIDATA_LABELS = {
  11: ['서울특별시'], 26: ['부산광역시'], 27: ['대구광역시'], 28: ['인천광역시'],
  29: ['광주광역시'], 30: ['대전광역시'], 31: ['울산광역시'], 36: ['세종특별자치시'],
  41: ['경기도'], 51: ['강원특별자치도', '강원도'], 43: ['충청북도'], 44: ['충청남도'],
  52: ['전북특별자치도', '전라북도'], 46: ['전라남도'], 47: ['경상북도'], 48: ['경상남도'],
  50: ['제주특별자치도'],
};

// 시군구 코드 5자리 + 이름 (법정동코드 기준, 강원 51·전북 52·군위군=대구 27720)
// ⚠️ 인천 4개 구(제물포구·영종구·검단구·서해구)는 2026-07-01 개편으로 생겼는데 공식 코드를 확인하지 못했다.
//    289xx 는 **임시 코드**다(앱 안에서만 쓰는 고유 키). 공식 코드를 확인하면 여기를 바꾸고,
//    이미 저장된 challenges.region_code · user_home_regions.region_code 도 UPDATE 로 함께 옮긴다.
const SIGUNGU_TABLE = `
11110 종로구|11140 중구|11170 용산구|11200 성동구|11215 광진구|11230 동대문구|11260 중랑구|11290 성북구|11305 강북구|11320 도봉구|11350 노원구|11380 은평구|11410 서대문구|11440 마포구|11470 양천구|11500 강서구|11530 구로구|11545 금천구|11560 영등포구|11590 동작구|11620 관악구|11650 서초구|11680 강남구|11710 송파구|11740 강동구
26110 중구|26140 서구|26170 동구|26200 영도구|26230 부산진구|26260 동래구|26290 남구|26320 북구|26350 해운대구|26380 사하구|26410 금정구|26440 강서구|26470 연제구|26500 수영구|26530 사상구|26710 기장군
27110 중구|27140 동구|27170 서구|27200 남구|27230 북구|27260 수성구|27290 달서구|27710 달성군|27720 군위군
28901 제물포구|28902 영종구|28177 미추홀구|28185 연수구|28200 남동구|28237 부평구|28245 계양구|28903 검단구|28904 서해구|28710 강화군|28720 옹진군
29110 동구|29140 서구|29155 남구|29170 북구|29200 광산구
30110 동구|30140 중구|30170 서구|30200 유성구|30230 대덕구
31110 중구|31140 남구|31170 동구|31200 북구|31710 울주군
36110 세종시
41110 수원시|41130 성남시|41150 의정부시|41170 안양시|41190 부천시|41210 광명시|41220 평택시|41250 동두천시|41270 안산시|41280 고양시|41290 과천시|41310 구리시|41360 남양주시|41370 오산시|41390 시흥시|41410 군포시|41430 의왕시|41450 하남시|41460 용인시|41480 파주시|41500 이천시|41550 안성시|41570 김포시|41590 화성시|41610 광주시|41630 양주시|41650 포천시|41670 여주시|41800 연천군|41820 가평군|41830 양평군
51110 춘천시|51130 원주시|51150 강릉시|51170 동해시|51190 태백시|51210 속초시|51230 삼척시|51720 홍천군|51730 횡성군|51750 영월군|51760 평창군|51770 정선군|51780 철원군|51790 화천군|51800 양구군|51810 인제군|51820 고성군|51830 양양군
43110 청주시|43130 충주시|43150 제천시|43720 보은군|43730 옥천군|43740 영동군|43745 증평군|43750 진천군|43760 괴산군|43770 음성군|43800 단양군
44130 천안시|44150 공주시|44180 보령시|44200 아산시|44210 서산시|44230 논산시|44250 계룡시|44270 당진시|44710 금산군|44760 부여군|44770 서천군|44790 청양군|44800 홍성군|44810 예산군|44825 태안군
52110 전주시|52130 군산시|52140 익산시|52180 정읍시|52190 남원시|52210 김제시|52710 완주군|52720 진안군|52730 무주군|52740 장수군|52750 임실군|52770 순창군|52790 고창군|52800 부안군
46110 목포시|46130 여수시|46150 순천시|46170 나주시|46230 광양시|46710 담양군|46720 곡성군|46730 구례군|46770 고흥군|46780 보성군|46790 화순군|46800 장흥군|46810 강진군|46820 해남군|46830 영암군|46840 무안군|46860 함평군|46870 영광군|46880 장성군|46890 완도군|46900 진도군|46910 신안군
47110 포항시|47130 경주시|47150 김천시|47170 안동시|47190 구미시|47210 영주시|47230 영천시|47250 상주시|47280 문경시|47290 경산시|47730 의성군|47750 청송군|47760 영양군|47770 영덕군|47820 청도군|47830 고령군|47840 성주군|47850 칠곡군|47900 예천군|47920 봉화군|47930 울진군|47940 울릉군
48120 창원시|48170 진주시|48220 통영시|48240 사천시|48250 김해시|48270 밀양시|48310 거제시|48330 양산시|48720 의령군|48730 함안군|48740 창녕군|48820 고성군|48840 남해군|48850 하동군|48860 산청군|48870 함양군|48880 거창군|48890 합천군
50110 제주시|50130 서귀포시
`;

// Wikidata 에서 못 찾을 때만 쓰는 좌표 [경도, 위도] — 시청·군청 위치(사람이 아는 값)
const KNOWLEDGE_COORDS = {
  36110: [127.289, 36.480],   // 세종시청 — 세종은 시도 자체라 P131 조회에 안 걸린다
};

// Wikidata 이름 ↔ 표 이름이 다른 경우
const WIKIDATA_NAME_ALIASES = { '세종시': '세종특별자치시' };

function parseTable() {
  return SIGUNGU_TABLE.trim().split(/\s*[|\n]\s*/).map((entry) => {
    const [code, name] = entry.split(' ');
    return { code, sidoCode: code.slice(0, 2), name };
  });
}

async function runSparql(query) {
  const url = `${SPARQL_ENDPOINT}?query=${encodeURIComponent(query)}`;
  const response = await fetch(url, { headers: { Accept: 'application/sparql-results+json', 'User-Agent': USER_AGENT } });
  if (!response.ok) throw new Error(`SPARQL ${response.status}`);
  return (await response.json()).results.bindings;
}

const parsePoint = (wkt) => {
  const [lon, lat] = wkt.replace(/^Point\(|\)$/g, '').split(' ').map(Number);
  return [lon, lat];
};
const qNumber = (uri) => Number(uri.split('/Q').pop());

// 1차: 시도 아래(P131) 시·군·구 이름 전부
async function fetchUnderSido() {
  const parentLabels = Object.values(SIDO_WIKIDATA_LABELS).flat().map((label) => `"${label}"@ko`).join(' ');
  return runSparql(`SELECT ?item ?ko ?parentKo ?coord WHERE {
    VALUES ?parentKo { ${parentLabels} }
    ?parent rdfs:label ?parentKo ; wdt:P17 wd:Q884 .
    ?item wdt:P131 ?parent ; wdt:P625 ?coord ; rdfs:label ?ko .
    FILTER(lang(?ko) = "ko" && REGEX(?ko, "(시|군|구)$"))
  }`);
}

// 2차: 1차에서 빠진 시·군 이름을 나라 전체에서 (구는 이름이 겹쳐 2차 대상에서 뺀다)
async function fetchByName(names) {
  if (!names.length) return [];
  const values = names.map((name) => `"${name}"@ko`).join(' ');
  return runSparql(`SELECT ?item ?ko ?coord WHERE {
    VALUES ?ko { ${values} }
    ?item rdfs:label ?ko ; wdt:P17 wd:Q884 ; wdt:P625 ?coord .
  }`);
}

// 같은 이름 후보 중 Q번호가 가장 작은 항목(대개 행정구역 본 항목)의 좌표들 평균
function pickCoord(rows, label) {
  if (!rows.length) return null;
  const mainItem = rows.reduce((best, row) => (qNumber(row.item.value) < qNumber(best.item.value) ? row : best)).item.value;
  const points = rows.filter((row) => row.item.value === mainItem).map((row) => parsePoint(row.coord.value));
  const lons = points.map((point) => point[0]);
  const lats = points.map((point) => point[1]);
  if (Math.max(...lons) - Math.min(...lons) > COORD_SPREAD_WARN_DEG || Math.max(...lats) - Math.min(...lats) > COORD_SPREAD_WARN_DEG) {
    console.warn(`좌표 여러 개(평균 사용): ${label}`, points);
  }
  const average = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  return [average(lons), average(lats)];
}

async function main() {
  const table = parseTable();
  const firstPass = await fetchUnderSido();
  const sidoCodeOfLabel = Object.fromEntries(
    Object.entries(SIDO_WIKIDATA_LABELS).flatMap(([code, labels]) => labels.map((label) => [label, code])),
  );

  const results = new Map();
  for (const entry of table) {
    const rows = firstPass.filter((row) => row.ko.value === entry.name && sidoCodeOfLabel[row.parentKo.value] === entry.sidoCode);
    const coord = pickCoord(rows, `${entry.sidoCode} ${entry.name}`);
    if (coord) results.set(entry.code, { coord, source: 'wikidata' });
  }

  const missingCityCounty = table.filter((entry) => !results.has(entry.code) && !entry.name.endsWith('구'));
  const secondNames = missingCityCounty.map((entry) => WIKIDATA_NAME_ALIASES[entry.name] ?? entry.name);
  const secondPass = await fetchByName(secondNames);
  for (const entry of missingCityCounty) {
    const wikidataName = WIKIDATA_NAME_ALIASES[entry.name] ?? entry.name;
    const coord = pickCoord(secondPass.filter((row) => row.ko.value === wikidataName), `${entry.sidoCode} ${entry.name}(2차)`);
    if (coord) results.set(entry.code, { coord, source: 'wikidata' });
  }

  const knowledgeFilled = [];
  for (const entry of table) {
    if (results.has(entry.code)) continue;
    const known = KNOWLEDGE_COORDS[entry.code];
    if (!known) throw new Error(`좌표 없음: ${entry.code} ${entry.name} — KNOWLEDGE_COORDS 에 추가하세요`);
    results.set(entry.code, { coord: known, source: 'knowledge' });
    knowledgeFilled.push(`${entry.code} ${entry.name}`);
  }

  const lines = table.map((entry) => {
    const { coord: [lon, lat], source } = results.get(entry.code);
    const mark = source === 'knowledge' ? '  // 지식으로 채움' : '';
    return `  ['${entry.code}', '${entry.name}', ${lon.toFixed(3)}, ${lat.toFixed(3)}],${mark}`;
  });
  const output = `// 🚀 시군구 ${table.length}곳 — scripts/build-regions.mjs 가 만든 파일. 손으로 고치지 말고 스크립트를 고쳐 다시 만든다.
// 코드 = 법정동코드 앞 5자리, 좌표 = Wikidata(CC0) P625 [경도, 위도]. "지식으로 채움" 표시는 Wikidata 에서 못 찾은 항목.
// 형식: [코드, 이름, 경도, 위도]
export const SIGUNGU_ROWS: readonly (readonly [string, string, number, number])[] = [
${lines.join('\n')}
];
`;
  writeFileSync(OUTPUT_PATH, output);
  console.log(`시군구 ${table.length}곳 저장 → ${OUTPUT_PATH}`);
  console.log(`지식으로 채운 항목(${knowledgeFilled.length}): ${knowledgeFilled.join(', ') || '없음'}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
