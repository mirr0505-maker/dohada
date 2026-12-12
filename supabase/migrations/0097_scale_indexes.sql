-- 🚀 0097: 규모 대비 인덱스 (수천 명 동시 사용 가정 점검, 2026-12-12)
--
-- 데이터·동작 변경 없음 — 이미 돌고 있는 조회가 테이블 전체를 훑지 않게 받쳐 주는 인덱스만 추가한다.
-- 지금은 테이블이 작아(베타) 일반 create index 로 잠금이 순간에 끝난다.
-- (나중에 큰 테이블에 인덱스를 추가할 땐 concurrently 로 따로 실행할 것)

-- ── 인증(proofs) ─────────────────────────────────────────
-- 기존 uniq_proofs_per_day(0077)는 "count형 제외" 조건부라, 같은 조건을 반복하지 않는 조회는 못 쓴다.
-- 인증 올릴 때마다 도는 연속 일수 트리거(set_proof_streak)·홈의 "이 방들에서 내 인증" 조회가 대상.
create index if not exists idx_proofs_challenge_user_date
  on public.proofs (challenge_id, user_id, local_date);
-- 프로필 '나의 발자취'(fetchMyFootprints)는 방 조건 없이 내 인증 전체를 읽는다.
create index if not exists idx_proofs_user
  on public.proofs (user_id);

-- ── 알림(notification_queue) ─────────────────────────────
-- 알림함(벨): 내 알림 최신순
create index if not exists idx_queue_user_created
  on public.notification_queue (user_id, created_at desc);
-- 발송 cron: 보낼 차례가 된 미발송 알림을 오래된 순으로
create index if not exists idx_queue_pending_scheduled
  on public.notification_queue (scheduled_for) where sent_at is null;
-- 발송 cron 의 하루 상한 계산: 수신자별 오늘 보낸 알림
create index if not exists idx_queue_user_sent
  on public.notification_queue (user_id, sent_at) where sent_at is not null;
-- 인증·기록 삭제 시 cascade 가 알림 테이블 전체를 훑지 않게
create index if not exists idx_queue_proof
  on public.notification_queue (proof_id) where proof_id is not null;
create index if not exists idx_queue_log
  on public.notification_queue (log_id) where log_id is not null;

-- ── 응원(cheers) ─────────────────────────────────────────
-- 울림 탭 '내가 보낸 응원'(parang_stats)
create index if not exists idx_cheers_user
  on public.cheers (user_id);
-- 울림 탭 '이번 주 응원' · 홈 '최근 30분 함께'(presence_now)
create index if not exists idx_cheers_created
  on public.cheers (created_at);

-- ── 차단(blocks) ─────────────────────────────────────────
-- blocked_user_ids() 의 "나를 차단한 사람" 쪽. PK(blocker_id, blocked_id)는 이 방향을 못 받친다.
-- 거의 모든 목록 조회가 이 함수를 부른다.
create index if not exists idx_blocks_blocked
  on public.blocks (blocked_id);

-- ── 기록(logs) ───────────────────────────────────────────
-- 기록 탭 전체 피드(fetchRecentLogs)는 방 조건 없이 최신순 30개
create index if not exists idx_logs_created
  on public.logs (created_at desc);

-- ── 따라하기 참조(challenge_references) ──────────────────
-- 울림 탭 '이번 주 새로 시작'·참조 피드
create index if not exists idx_references_created
  on public.challenge_references (created_at);

-- ── 응원 한잔(gift_orders) ───────────────────────────────
-- 인증 본인 삭제 가능 여부(proof_has_active_gift, 0093) + 인증 삭제 시 FK(set null) 처리
create index if not exists idx_gift_orders_proof
  on public.gift_orders (proof_id) where proof_id is not null;
