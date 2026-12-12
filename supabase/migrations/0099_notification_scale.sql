-- 🚀 0099: 알림 규모 대비 — 큰 방 펼침 중단 + 발송 선점(claim) + 상한 집계 RPC + 오래된 알림 정리 (2026-12-12)
--
-- AS-IS
--   ① 인증·기록·대화 트리거(0026·0022)가 "본인 제외 활성 멤버 전원"에게 한 줄씩 적재한다.
--      멤버 수에 상한이 없어, 1,000명 방에서 대화 한 줄 = 999행 insert 가 글쓴이의 트랜잭션 안에서 돈다.
--   ② flush-notifications 가 미발송 알림을 select → 발송 → sent_at 마킹 순으로 처리해,
--      실행이 겹치거나 중간에 죽으면 같은 알림이 두 번 나간다. 하루 상한 계산은 보낸 알림 전체를
--      앱 서버로 끌어와 JS 로 셌다(PostgREST 1,000행 상한에 걸리면 숫자가 틀어진다).
--   ③ notification_queue 는 지우는 곳이 없어 계속 쌓인다.
--
-- TO-BE
--   ① 활성 멤버가 50명을 넘는 방은 인증·기록·대화 알림을 아예 만들지 않는다(사용자 결정 2026-12-12).
--      그 규모면 알림이 아니라 소음이고, 새 대화·기록은 홈/방 안 표시로 이미 보인다.
--      50명 이하 방은 지금과 똑같다. 댓글·응원·공지·한잔·모집 등 다른 알림은 손대지 않는다.
--   ② claimed_at 컬럼 + claim_pending_notifications() — 보낼 행을 "선점"하고 가져간다.
--      for update skip locked 라 겹친 실행이 같은 행을 집지 못한다. 죽은 실행의 선점은 5분 뒤 풀린다.
--   ③ count_capped_sent() — 하루 상한 집계를 DB 에서(EF 의 JS 계산과 같은 의미).
--   ④ prune_notification_queue() — 보낸 지 60일 지난 알림을 지운다(사용자 결정 2026-12-12). cron 이 매 실행 호출.
--
-- 재실행 안전 — create or replace / if not exists.

begin;

-- ═════════════════════════════════════════════
-- ① 큰 방 판정 헬퍼
-- ═════════════════════════════════════════════
-- 활성 멤버(포기 안 한 사람, 글쓴이 포함)가 50명을 "넘으면" true.
-- 51행까지만 세고 멈춘다(limit 51) → 1만 명 방이어도 비용이 방 크기와 무관하다.
-- ⚠️ 기준 50명은 이 함수 한 곳에만 있다. 바꾸려면 아래 두 숫자(51)를 함께 바꿀 것(= 기준 + 1).
create or replace function public.is_crowd_room(p_challenge_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select count(*) >= 51   -- 기준 50명 초과
  from (
    select 1
    from public.challenge_members m
    where m.challenge_id = p_challenge_id
      and m.gave_up_at is null
    limit 51
  ) as active_members;
$$;
alter function public.is_crowd_room(uuid) owner to postgres;
-- 트리거(definer)만 쓴다 — 클라이언트에선 부를 일이 없다
revoke execute on function public.is_crowd_room(uuid) from anon, authenticated, public;

-- ═════════════════════════════════════════════
-- ② 인증·기록·대화 트리거 함수 — 0026·0022 본문 그대로 + 큰 방 skip 한 줄
--    (create or replace function 이라 기존 트리거 연결은 그대로 유지된다)
-- ═════════════════════════════════════════════
create or replace function public.enqueue_proof_notif()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_nick  text;
  v_title text;
begin
  -- 큰 방(활성 50명 초과)은 알림을 만들지 않는다 — 글 하나에 N-1행이 쌓이는 걸 막는다.
  -- 새 인증은 방 안·홈 표시로 보인다.
  if public.is_crowd_room(new.challenge_id) then return new; end if;

  -- 포기된 방은 알림 skip
  select title into v_title from public.challenges
    where id = new.challenge_id and gave_up_at is null;
  if v_title is null then return new; end if;

  select nickname into v_nick from public.users where id = new.user_id;
  insert into public.notification_queue (user_id, kind, challenge_id, proof_id, actor_id, preview, scheduled_for)
  select m.user_id, 'proof', new.challenge_id, new.id, new.user_id,
         coalesce(v_nick,'동료') || '님이 「' || v_title || '」 오늘 인증을 남겼어요',
         now()
  from public.challenge_members m
  where m.challenge_id = new.challenge_id
    and m.user_id <> new.user_id
    and m.gave_up_at is null;
  return new;
end $$;

create or replace function public.enqueue_log_notif()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_nick  text;
  v_title text;
begin
  -- 큰 방(활성 50명 초과)은 알림을 만들지 않는다 — 글 하나에 N-1행이 쌓이는 걸 막는다.
  -- 새 기록은 홈·기록 탭 표시로 보인다.
  if public.is_crowd_room(new.challenge_id) then return new; end if;

  select title into v_title from public.challenges
    where id = new.challenge_id and gave_up_at is null;
  if v_title is null then return new; end if;

  select nickname into v_nick from public.users where id = new.user_id;
  insert into public.notification_queue (user_id, kind, challenge_id, log_id, actor_id, preview, scheduled_for)
  select m.user_id, 'log', new.challenge_id, new.id, new.user_id,
         coalesce(v_nick,'동료') || '님의 새 기록: ' || left(new.title, 40),
         now()
  from public.challenge_members m
  where m.challenge_id = new.challenge_id
    and m.user_id <> new.user_id
    and m.gave_up_at is null;
  return new;
end $$;

create or replace function public.enqueue_chat_notif()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_nick text;
begin
  if new.is_notice then
    return new;   -- 공지는 send_creator_notice 가 별도 enqueue → 트리거는 skip
  end if;

  -- 큰 방(활성 50명 초과)은 대화 알림을 만들지 않는다 — 한 줄마다 N-1행이 쌓이는 걸 막는다.
  -- 새 대화는 홈의 방 카드 표시로 보인다. (공지는 위에서 이미 분기 — 공지 알림은 그대로 나간다)
  if public.is_crowd_room(new.challenge_id) then return new; end if;

  select nickname into v_nick from public.users where id = new.user_id;
  insert into public.notification_queue (user_id, kind, challenge_id, actor_id, preview, scheduled_for)
  select m.user_id, 'chat', new.challenge_id, new.user_id,
         coalesce(v_nick,'동료') || ': ' || left(new.content, 60),
         now()
  from public.challenge_members m
  where m.challenge_id = new.challenge_id
    and m.user_id <> new.user_id
    and m.gave_up_at is null;
  return new;
end $$;
alter function public.enqueue_chat_notif() owner to postgres;

-- ═════════════════════════════════════════════
-- ③ 발송 선점 컬럼 + 선점 RPC
-- ═════════════════════════════════════════════
-- claimed_at = 발송 cron 이 이 행을 집어간 시각. 발송이 끝나면 sent_at 이 찍히고,
-- 재시도할 행은 cron 이 다시 null 로 풀어 준다.
alter table public.notification_queue add column if not exists claimed_at timestamptz;

-- 보낼 차례가 된 미발송 알림을 오래된 순으로 최대 p_limit 개 선점해 돌려준다.
-- for update skip locked — 동시에 도는 다른 실행이 잠근 행은 건너뛰어 같은 알림을 두 번 집지 않는다.
-- 선점 후 5분이 지나도 sent_at 이 없으면(실행이 죽음) 다시 집을 수 있다.
create or replace function public.claim_pending_notifications(p_limit int)
returns setof public.notification_queue
language sql security definer set search_path = public
as $$
  update public.notification_queue q
     set claimed_at = now()
   where q.id in (
     select p.id
     from public.notification_queue p
     where p.sent_at is null
       and p.scheduled_for <= now()
       and (p.claimed_at is null or p.claimed_at < now() - interval '5 minutes')
     order by p.scheduled_for
     limit p_limit
     for update skip locked
   )
  returning q.*;
$$;
alter function public.claim_pending_notifications(int) owner to postgres;
revoke execute on function public.claim_pending_notifications(int) from anon, authenticated, public;
grant execute on function public.claim_pending_notifications(int) to service_role;

-- ═════════════════════════════════════════════
-- ④ 하루 상한 집계 RPC
-- ═════════════════════════════════════════════
-- (수신자, 그 사람의 현지 자정) 쌍마다, 그 이후 나간 "묶음 알림(응원·좋아요)"의 그룹 수.
-- 그룹 = kind + (proof_id 또는 log_id) — 같은 묶음은 N행이어도 푸시 1건이라 1로 센다.
-- EF 의 구 JS 계산(CAPPED_KINDS + groupKey dedupe + 현지 하루 창)과 같은 의미. 수신자당 1행(0건이면 0).
create or replace function public.count_capped_sent(p_user_ids uuid[], p_since timestamptz[])
returns table(user_id uuid, n int)
language sql stable security definer set search_path = public
as $$
  select w.uid,
         -- 매칭 행이 없으면(left join) q.kind 가 null → 문자열 전체가 null → count 에서 빠진다
         count(distinct q.kind || '|' || coalesce(q.proof_id::text, q.log_id::text, ''))::int
  from unnest(p_user_ids, p_since) as w(uid, since)
  left join public.notification_queue q
    on q.user_id = w.uid
   and q.sent_at >= w.since
   and q.kind in ('cheer_batch', 'log_like_batch')
  group by w.uid;
$$;
alter function public.count_capped_sent(uuid[], timestamptz[]) owner to postgres;
revoke execute on function public.count_capped_sent(uuid[], timestamptz[]) from anon, authenticated, public;
grant execute on function public.count_capped_sent(uuid[], timestamptz[]) to service_role;

-- ═════════════════════════════════════════════
-- ⑤ 오래된 알림 정리 (보낸 지 60일)
-- ═════════════════════════════════════════════
-- 정리 조회가 테이블 전체를 훑지 않게
create index if not exists idx_queue_sent_at
  on public.notification_queue (sent_at) where sent_at is not null;

-- 한 번에 최대 p_limit 개씩만 지운다 — 밀린 양이 많아도 한 실행이 오래 잠그지 않게(나머지는 다음 실행이).
create or replace function public.prune_notification_queue(p_limit int default 5000)
returns int
language plpgsql security definer set search_path = public
as $$
declare
  v_deleted int;
begin
  delete from public.notification_queue
  where id in (
    select id from public.notification_queue
    where sent_at < now() - interval '60 days'
    limit p_limit
  );
  get diagnostics v_deleted = row_count;
  return v_deleted;
end $$;
alter function public.prune_notification_queue(int) owner to postgres;
revoke execute on function public.prune_notification_queue(int) from anon, authenticated, public;
grant execute on function public.prune_notification_queue(int) to service_role;

commit;

-- 검증:
--   1) select public.is_crowd_room('<51명 방 id>');  → true / 2인 방 → false
--   2) 51명 방에서 대화·인증·기록 → notification_queue 에 chat/proof/log 행 0건. 공지는 creator_notice 그대로.
--   3) select count(*) from public.claim_pending_notifications(10);  (service_role) → claimed_at 이 찍힘
--   4) select * from public.count_capped_sent(array['<uid>']::uuid[], array[now() - interval '1 day']);
--   5) select public.prune_notification_queue();  → 지운 행 수
