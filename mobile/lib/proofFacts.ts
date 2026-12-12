// 🚀 방 판정 재료 (0098 room_proof_facts) → 판정 함수 입력 변환
//
// 왜: 방 화면은 판정(성공·완주·연속·명단·기부 성공자 수)을 위해 인증 **전체**를 받아왔는데,
//     PostgREST 1,000행 상한 때문에 큰 방은 오래된 인증이 잘려 숫자가 틀어졌다.
//     이제 서버가 멤버별 재료(인증한 날 목록·총 인증 수)만 돌려주고, 여기서 stats.ts 판정 함수가
//     그대로 먹을 수 있는 '가짜 인증 목록'으로 펼친다. 판정 로직(stats.ts)은 손대지 않는다.
//
// 왜 패딩(같은 날짜 복제)이 필요한가:
//   stats.ts 의 count 형 목표(goalStatus)·명단(rosterGroups proofCount)·didFinishThrough 는
//   **배열 길이 = 총 인증 수** 로 센다. 날짜 목록만 펼치면 하루 여러 번 인증한 사람의 개수가 줄어든다.
//   그래서 (proof_count − 날짜 수) 만큼 그 사람이 이미 인증한 날짜를 복제해 길이를 맞춘다.
//   이미 있는 날짜의 복제라 고유 날짜 수(cadence 분자)·연속 일수(computeStreak)는 변하지 않는다.

export type ProofFact = {
  user_id: string;
  dates: string[];           // 인증한 날 'YYYY-MM-DD' (작성자 기준 시간대, 중복 제거, 순서 무관)
  proof_count: number;       // 총 인증 수 (하루 여러 번도 각각)
  last_at: string | null;    // 마지막 인증 시각 (ISO)
  cheers_received: number;   // 그 멤버 인증들이 받은 응원 수
};

// 판정 함수가 읽는 최소 모양 — local_date 가 있으면 created_at 은 쓰이지 않는다
export type JudgeProof = { user_id: string; local_date: string; created_at: string };

export function factsToJudgeProofs(facts: ProofFact[]): JudgeProof[] {
  const out: JudgeProof[] = [];
  for (const f of facts) {
    if (f.dates.length === 0) continue;   // 날짜 없는 재료는 복제할 기준이 없다 (정상 응답엔 없음)
    const toItem = (date: string): JudgeProof => ({
      user_id: f.user_id,
      local_date: date,
      created_at: `${date}T00:00:00Z`,
    });
    for (const d of f.dates) out.push(toItem(d));
    // 총 인증 수가 날짜 수보다 작게 오는 비정상 값은 날짜 수로 본다 (복제 0)
    const extra = Math.max(0, f.proof_count - f.dates.length);
    for (let i = 0; i < extra; i++) out.push(toItem(f.dates[0]));
  }
  return out;
}
