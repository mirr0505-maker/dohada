// 🚀 Supabase row 타입 (snake_case 그대로) + UI 파생 타입
// 정식 generated types 가 들어오면 (supabase gen types typescript) 이 파일을 덮어쓰면 됨.

export type DbUser = {
  id: string;
  email: string | null;
  nickname: string;
  avatar_url: string | null;
  created_at: string;
  host_tier?: string | null;   // 🚀 0064: 사용자 계층 (individual/figure/org) — 아바타 금빛 테두리·닉네임 마크
  early_tier?: string | null;  // 🚀 0066: 창립 티어 (founder/beta, null=일반) — 아바타 오렌지 테두리 (마크 없음)
};

// 챌린지 방 4종
//   solo    — 비공개, 본인만
//   cheered — 본인 1명 도전 + 초대된 지인 N명 응원 (둘러보기 X)
//   closed  — 멤버 다수 함께 도전 (둘러보기 X)
//   open    — 누구나 합류, 둘러보기 공개
export type ChallengeKind = 'closed' | 'solo' | 'open' | 'cheered';

// 인증 빈도 — 0007 마이그레이션 challenges.frequency 컬럼.
//   daily   : 매일 1회
//   weekly3 : 주 3회
//   weekly1 : 주 1회
export type ChallengeFrequency = 'daily' | 'weekly3' | 'weekly1';

// 목표 유형 — 0041 challenges.goal_type 컬럼.
//   cadence : 주기형 (기간 × frequency 로 목표 인증 수, 일일/주기 의무)
//   count   : 목표 횟수형 (기간 내 target_count 개 달성하면 완주 — 100대명산·올레 완주 등)
export type ChallengeGoalType = 'cadence' | 'count';

// 🚀 0069: 방 안에서 갈리는 역할 — 'host'(조직 하다의 주최자)는 도전자가 아니라 집계에서 제외된다.
export type ChallengeMemberRole = 'member' | 'host';

export type DbChallenge = {
  id: string;
  creator_id: string;
  title: string;
  description: string | null;
  kind: ChallengeKind;
  start_date: string;   // YYYY-MM-DD
  end_date: string;
  created_at: string;
  frequency?: ChallengeFrequency;     // 0007: 인증 빈도 (기본 daily)
  invitation_message?: string | null; // 🚀 초대 메시지: 개설자가 동료들을 초대할 때 보낼 커스텀 소환장 메시지
  intro_image_url?: string | null;    // 🚀 0037: 안내문 이미지 (보관함, 합류 전 미리보기·방 현황에 노출)
  bet_tier?: string | null;           // 🚀 0040: 다인 내기 티어 (다함께·누구나, null=내기 없음)
  bet_donation_mode?: string | null;  // 🚀 0040: 다인 내기 기부 모드 (commitment/pledge/always)
  success_threshold?: number;         // 🚀 0078: 성공으로 인정할 달성률(%) 90/95/100, 기본 100. 개설 시 고정. 완주(끝까지 감)와 별개
  goal_type?: ChallengeGoalType;      // 🚀 0041: 목표 유형 (기본 cadence)
  target_count?: number | null;       // 🚀 0041: count 유형의 목표 개수 (cadence 는 null)
  recruit_locked?: boolean;           // 🚀 0043: 누구나 방 개설자 수동 모집 잠금 (기간 50% 자동마감과 합쳐 isRecruiting 으로 판정)
  recruit_cap_exempt?: boolean;       // 🚀 0064: 모집 캡 면제 (명사/조직 승격 시 부여) — isRecruiting 에서 기간 50% 자동마감 건너뜀
  recruit_warn_level?: number;        // 🚀 0043: 인원 임계 알림 단계 (0/50/100, 1회성)
  host_tier?: 'individual' | 'figure' | 'org' | 'group'; // 🚀 0058: 주최 계층 (기본 individual, kind 와 직교) · 0090: group = 모임
  host_label?: string | null;         // 🚀 0058: 표시용 주최자명 (figure/org 일 때, 예 '유재석'·'환경부')
  sponsor_amount_per_completer?: number | null;  // 🚀 0075: 완주 매칭 기부 — 완주자 1명당 금액(원). null=약정 없음
  sponsor_beneficiary?: string | null;           // 🚀 0075: 기부처 표시명 (예 '유니세프')
  browse_visible?: boolean;           // 🚀 0050: 하다 구경 노출 (기본 true). 개설자 토글은 set_challenge_browse_visible RPC(0107)
  region_code?: string | null;        // 🚀 0107: 불빛 켠 동네 코드(시군구 5자리 스냅샷). null=불빛 꺼짐
  gave_up_at: string | null; // 🚀 개설자가 챌린지 포기한 시각 (비활성화 판단용)
};

export type DbProof = {
  id: string;
  challenge_id: string;
  user_id: string;
  photo_url: string;        // 커버(=첫 장). 기존 피드·메달·완주 통계 호환용 유지
  photo_urls?: string[];    // 🚀 0045: 인증 사진 전체 (최대 3장). 빈 배열이면 photo_url 단독
  caption: string | null;
  created_at: string;
  streak_count?: number;   // 🚀 0044: 같은 챌린지 연속 인증 일수(이 인증 날 기준, 같은날 2번째+는 0). 마일스톤 메달용
  local_date?: string;     // 🚀 0077: 인증한 날(작성자의 기준 시간대). 하루 1회 제약·연속·완주 판정의 근거
};

// 인증 응원 4가지 (0007 cheers.cheer_type 컬럼)
export type CheerType = 'fire' | 'clap' | 'muscle' | 'heart';

export type DbCheer = {
  id: string;
  proof_id: string;
  user_id: string;
  cheer_type: CheerType;
  created_at: string;
};

// 챌린지 평가 4가지 (둘러보기 카드 — challenge_votes.vote_type)
export type ChallengeVoteType = 'creative' | 'hard' | 'touching' | 'fresh';

export type DbChallengeVote = {
  id: string;
  challenge_id: string;
  user_id: string;
  vote_type: ChallengeVoteType;
  created_at: string;
};

export type DbComment = {
  id: string;
  proof_id: string;
  user_id: string;
  content: string;
  created_at: string;
};

export type CommentWithAuthor = DbComment & {
  author: DbUser;
};

// ─── UI 용 파생 ────────────────────────────────────────
export type ChallengeWithCount = DbChallenge & {
  member_count: number;
  is_today_checked?: boolean;
  my_streak?: number;
  has_new_chat?: boolean;
  has_new_log?: boolean;
  my_proof_count?: number;   // 🚀 0041: 내 총 인증 수 (count 유형 진행도 N/목표)
  reference_count?: number;  // 🚀 0050: 하다 구경에서 따라하기로 참조된 횟수 (조용한 목격받기)
  my_role?: ChallengeMemberRole;   // 🚀 0069: 이 방에서 내 역할 — 'host'(조직 주최자)면 인증 의무·배지 없음
};

export type MemberWithToday = DbUser & {
  today_checked: boolean;
  paused_until: string | null;
  joined_at: string;     // 정렬용 — '시간의 흐름' (비교 압박 회피)
  gave_up_at: string | null;   // 도전 포기 (soft delete) — 본인 화면 hide, 다른 멤버는 '포기' 라벨
  role: ChallengeMemberRole;   // 🚀 0069: 'host'(조직 하다 주최자)는 도전자 집계·인증 분모에서 제외
};

export type ProofWithRelations = DbProof & {
  author: DbUser;
  // 4가지 응원 카운트 (0007). 기존 cheer_count 호환을 위해 합도 같이 노출.
  cheer_count: number;                                  // 모든 type 합
  cheered_by_me: boolean;                               // 1개 이상 응원했나
  cheers_by_type: Record<CheerType, number>;            // type 별 카운트
  my_cheers: CheerType[];                               // 내가 누른 type 들
  comment_count: number;
};

// 챌린지 평가 4가지 — 둘러보기 카드용 카운트
export type ChallengeVoteCounts = Record<ChallengeVoteType, number>;

// 둘러보기 카드 (v4 disc-card) 용 풀 데이터
export type OpenChallengeCard = ChallengeWithCount & {
  creator: { nickname: string };
  category: { emoji: string; name: string; is_impact: boolean } | null;
  subcategory: { name: string } | null;
  votes_by_type: ChallengeVoteCounts;
  my_votes: ChallengeVoteType[];
  is_joined: boolean;   // 🚀 무대 카드 CTA 분기용 — 내 활성 멤버 행이 있으면 true (개설자 포함)
  requires_code?: boolean;   // 🚀 0089: 구성원 전용 조직 하다 — 참여 코드가 있어야 합류
};

// 🚀 하다 구경 (익명 발상 라이브러리, 0050) 카드 — browse_challenges RPC 반환.
//   개설자·참여자 등 신원 정보는 일절 없음(익명). 제목·내용·인증방식·타입·평가·참조수만.
export type BrowseChallengeCard = {
  id: string;
  kind: ChallengeKind;
  title: string;
  description: string | null;
  intro_image_url: string | null;     // 안내문 이미지 (개설자가 opt-out 하면 RPC 가 null 로 내려줌)
  goal_type: ChallengeGoalType;
  target_count: number | null;
  frequency: ChallengeFrequency;
  start_date: string;
  end_date: string;
  category_id: number | null;         // 따라하기 프리필용 (표시는 category 객체)
  category: { emoji: string; name: string; is_impact: boolean } | null;
  reference_count: number;            // 따라하기 참조 횟수 (조용한 사회적 증거)
  created_at: string;
  votes_by_type: ChallengeVoteCounts;
  my_votes: ChallengeVoteType[];
  region_code: string | null;         // 🚀 0107: 불빛 켠 동네 코드 (꺼져 있으면 null)
};

// 🚀 불빛 지도 (0107) — browse_lights RPC 반환. (동네·종류·불빛 크기)별 하다 개수. 인원 수는 없음.
export type BrowseLightGroup = {
  regionCode: string;
  kind: ChallengeKind;
  sizeStep: 1 | 2 | 3 | 4 | 5;   // 함께하는 사람 수 단계 (1~9 / 10~99 / 100~999 / 1000~4999 / 5000+)
  count: number;
};

// 🚀 누구나 불빛 (0108) — browse_open_lights RPC 반환. 누구나(open) 불빛만 눌러서 제목을 볼 수 있다. 최신순.
export type BrowseOpenLight = {
  id: string;
  title: string;
  regionCode: string;
  sizeStep: BrowseLightGroup['sizeStep'];
};

// ─── v2.5: 해냈어요 (완주 이야기) ─────────────────────
// "자랑 X · 증언 ✓" 톤. 시스템 통계는 트리거가, 목표 결과(0084)는 Edge Function 이 채움 (조작 불가).
// 사용자 옵션: story / hardest / photo_urls / visibility.

export type StoryVisibility = 'public' | 'allies';

export type DbCompletionStory = {
  id: string;
  challenge_id: string;
  user_id: string;
  // 시스템 통계 (DB 트리거 자동 채움 — 조작 불가)
  total_days: number;
  proof_count: number;
  longest_streak: number;
  completion_rate: number;       // 0~100 — 인증 수 ÷ 전체 일수 단순 비율 (구 표시값, 목표 결과가 없을 때만 "인증률"로)
  // 🚀 0084 목표 결과 (Edge Function finalize-story-goal 이 stats.ts 와 같은 규칙으로 채움 — 조작 불가)
  //   null = 아직 계산 안 됨 (0084 이전 이야기 · 계산 실패) → 화면은 completion_rate 로 폴백
  goal_current: number | null;       // 달성 수
  goal_target: number | null;        // 성공 기준 수 (임계% 반영)
  goal_rate: number | null;          // 달성률 % (임계 100% 목표 대비)
  succeeded: boolean | null;         // 성공(임계 달성) — 완주와 다른 축
  success_threshold: number | null;  // 계산 당시 성공 임계 % (90/95/100)
  // 사용자 옵션 — 6개 항목 모두 선택. 빈 항목은 상세에 노출 X.
  story: string | null;                  // 한 줄 소감
  hardest: string | null;                // 가장 어려웠던 점
  helped_when_giving_up: string | null;  // 포기하고 싶을 때 뭐가 도왔나
  advice_to_starters: string | null;     // 시작하는 사람에게 한마디
  own_tip: string | null;                // 나만의 방법·꿀팁
  what_changed: string | null;           // 이 도전으로 무엇이 달라졌나
  photo_urls: string[];
  visibility: StoryVisibility;
  created_at: string;
  updated_at: string;
};

// 해냈어요 공개 탭 / 상세 페이지 카드용 풀 데이터
export type CompletionStoryCard = DbCompletionStory & {
  author: DbUser;
  challenge: {
    title: string;
    category: { emoji: string; name: string } | null;
  };
  // 🚀 용기 받았어요 반응 (0029) — 단일 종류, 사용자당 1회
  courage_count: number;
  couraged_by_me: boolean;
};
