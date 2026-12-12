// 🚀 0098 방 판정 재료 → 판정 목록 변환 — 다짐 정산·조직 기부 성공자 수의 근거라 자동 테스트 의무 영역
// 계약: 서버 재료(room_proof_facts)를 factsToJudgeProofs 로 펼친 목록은
//       원본 인증 전체와 stats.ts 판정 결과가 **완전히 같아야** 한다. 아래 무작위 교차 대조가 그 계약을 지킨다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { factsToJudgeProofs, type ProofFact } from '../mobile/lib/proofFacts.ts';
import {
  goalStatus, isSuccess, didFinishThrough, computeStreak, rosterGroups, countSuccessfulMembers,
  type MemberPause,
} from '../mobile/lib/stats.ts';
import { setActiveTimezone, getTodayRange, toLocalDateStr } from '../mobile/lib/timezone.ts';

setActiveTimezone('Asia/Seoul');

type RawProof = { user_id: string; local_date?: string; created_at: string };

// 날짜 문자열 ± n일 (UTC 자정 기준 산술 — stats.ts 와 같은 방식)
function addDays(date: string, n: number): string {
  return new Date(Date.parse(date + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
}

// SQL room_proof_facts 와 같은 집계 — user 별 distinct coalesce(local_date, KST 날짜) · count · max(created_at)
function factsFromRaw(raw: RawProof[]): ProofFact[] {
  const byUser = new Map<string, RawProof[]>();
  for (const p of raw) byUser.set(p.user_id, [...(byUser.get(p.user_id) ?? []), p]);
  return [...byUser.entries()].map(([user_id, ps]) => ({
    user_id,
    // 순서 무관 계약을 지키는지 보려고 일부러 뒤섞인 순서로 둔다 (reverse)
    dates: [...new Set(ps.map(p => p.local_date ?? toLocalDateStr(p.created_at)))].reverse(),
    proof_count: ps.length,
    last_at: ps.map(p => p.created_at).sort().at(-1) ?? null,
    cheers_received: 0,
  }));
}

// 결정적 의사난수 (테스트 재현성)
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x1_0000_0000;
  };
}

test('패딩 — proof_count === 날짜 수면 날짜 그대로', () => {
  const out = factsToJudgeProofs([{ user_id: 'a', dates: ['2026-01-02', '2026-01-01'], proof_count: 2, last_at: null, cheers_received: 0 }]);
  assert.equal(out.length, 2);
  assert.deepEqual(out.map(p => p.local_date).sort(), ['2026-01-01', '2026-01-02']);
});

test('패딩 — proof_count > 날짜 수면 기존 날짜 복제로 길이만 맞춘다 (고유 날짜 불변)', () => {
  const out = factsToJudgeProofs([{ user_id: 'a', dates: ['2026-01-01', '2026-01-03'], proof_count: 5, last_at: null, cheers_received: 0 }]);
  assert.equal(out.length, 5);
  assert.deepEqual([...new Set(out.map(p => p.local_date))].sort(), ['2026-01-01', '2026-01-03']);
  assert.ok(out.every(p => p.user_id === 'a'));
});

test('패딩 — proof_count < 날짜 수(비정상)면 날짜 수로 본다', () => {
  const out = factsToJudgeProofs([{ user_id: 'a', dates: ['2026-01-01', '2026-01-02', '2026-01-03'], proof_count: 1, last_at: null, cheers_received: 0 }]);
  assert.equal(out.length, 3);
});

test('패딩 — 빈 재료·날짜 없는 재료는 아무것도 만들지 않는다', () => {
  assert.deepEqual(factsToJudgeProofs([]), []);
  assert.deepEqual(factsToJudgeProofs([{ user_id: 'a', dates: [], proof_count: 3, last_at: null, cheers_received: 0 }]), []);
});

test('무작위 교차 대조 — 원본 인증 전체 vs 재료 펼침: 모든 판정이 같다 (200 방)', () => {
  const rand = rng(98);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const today = getTodayRange().dateStr;
  const userIds = ['u1', 'u2', 'u3', 'u4', 'u5'];

  for (let round = 0; round < 200; round++) {
    const goalType = pick(['cadence', 'count'] as const);
    const start = addDays(today, -Math.floor(rand() * 80));
    const end = addDays(start, 5 + Math.floor(rand() * 60));   // 끝난 방·진행 중 방 섞임
    const challenge: any = {
      id: 'c', kind: pick(['closed', 'open', 'cheered', 'solo']), creator_id: 'u1',
      start_date: start, end_date: end,
      frequency: pick(['daily', 'weekly3', 'weekly1']),
      goal_type: goalType,
      target_count: goalType === 'count' ? 1 + Math.floor(rand() * 40) : null,
      success_threshold: pick([90, 95, 100]),
    };

    const lastDay = end < today ? end : today;
    const span = Math.max(1, Math.round((Date.parse(lastDay) - Date.parse(start)) / 86_400_000) + 1);
    const raw: RawProof[] = [];
    const members: { id: string; user_id: string; joined_at: string; gave_up_at: string | null; role: string }[] = [];
    const pauses: MemberPause[] = [];

    for (const uid of userIds) {
      const joinOffset = rand() < 0.3 ? Math.floor(rand() * 10) : 0;
      members.push({
        id: uid, user_id: uid,
        joined_at: `${addDays(start, joinOffset)}T03:00:00Z`,
        gave_up_at: rand() < 0.1 ? `${addDays(start, 1)}T03:00:00Z` : null,
        role: rand() < 0.1 ? 'host' : 'member',
      });
      if (rand() < 0.3) {
        const ps = addDays(start, Math.floor(rand() * span));
        pauses.push({ user_id: uid, start_date: ps, end_date: addDays(ps, Math.floor(rand() * 5)) });
      }
      const density = rand();
      for (let d = 0; d < span; d++) {
        if (rand() > density) continue;
        const day = addDays(start, d);
        // 하루 1~3회 (count 형 하루 다회 인증 포함)
        const times = rand() < 0.2 ? 1 + Math.floor(rand() * 3) : 1;
        for (let t = 0; t < times; t++) {
          // KST 그날 낮 = UTC 00~08시. 일부는 local_date 없이 (구 행 → KST 환산 경로)
          const created = `${day}T0${t}:${String(Math.floor(rand() * 60)).padStart(2, '0')}:00Z`;
          raw.push(rand() < 0.2 ? { user_id: uid, created_at: created } : { user_id: uid, local_date: day, created_at: created });
        }
      }
    }

    const judge = factsToJudgeProofs(factsFromRaw(raw));
    const msg = `round ${round} ${JSON.stringify(challenge)}`;

    for (const m of members) {
      const rawMine = raw.filter(p => p.user_id === m.id);
      const judgeMine = judge.filter(p => p.user_id === m.id);
      const myPauses = pauses.filter(p => p.user_id === m.id);
      assert.equal(judgeMine.length, rawMine.length, msg);
      assert.deepEqual(
        goalStatus(challenge, judgeMine, m.joined_at, myPauses),
        goalStatus(challenge, rawMine, m.joined_at, myPauses), msg);
      assert.equal(
        isSuccess(challenge, judgeMine, m.joined_at, myPauses),
        isSuccess(challenge, rawMine, m.joined_at, myPauses), msg);
      assert.equal(
        didFinishThrough(challenge, judgeMine, m.joined_at, m.gave_up_at),
        didFinishThrough(challenge, rawMine, m.joined_at, m.gave_up_at), msg);
      assert.equal(computeStreak(judgeMine), computeStreak(rawMine), msg);
    }

    assert.equal(
      countSuccessfulMembers(challenge, members, judge, pauses),
      countSuccessfulMembers(challenge, members, raw, pauses), msg);

    const summarize = (g: ReturnType<typeof rosterGroups>) =>
      Object.fromEntries(Object.entries(g).map(([k, rows]) => [k, rows.map(r => [r.member.id, r.proofCount])]));
    assert.deepEqual(
      summarize(rosterGroups(challenge, members, judge, pauses)),
      summarize(rosterGroups(challenge, members, raw, pauses)), msg);
  }
});
