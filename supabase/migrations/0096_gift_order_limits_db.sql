-- 0096_gift_order_limits_db.sql
-- 🚀 한잔 주문 한도를 DB 에서도 확인 — 동시에 들어온 주문도 한도를 넘지 않게
--
-- 왜: create-gift-order EF 는 "조회 → 판정 → insert" 순서라, 같은 사람이 거의 동시에 보낸 요청은
--     둘 다 조회 단계를 통과할 수 있다. EF 의 사전 확인(친절한 안내용)은 그대로 두고, 최종 판정을 DB 에 둔다.
--     조건은 EF 와 똑같이 맞춘다 (create-gift-order/index.ts).
--
--   ① 1인 1내기 — (sender_id, challenge_id) 부분 유니크 인덱스
--      대상: order_type='bet' 이고 status 가 canceled·pay_failed 가 아닌 주문 (EF 의 기존 내기 조회와 동일)
--      → EF 가 23505 를 'bet_already_exists' 로 바꿔 돌려준다.
--   ② 응원 한잔 하루 3건 — BEFORE INSERT 트리거
--      대상: order_type='cheer'. 같은 보낸 사람의 오늘(KST 자정 이후) 주문 중 canceled·pay_failed 제외(10분 지난 미결제도 제외) 건수 ≥ 3 이면 거부.
--      보낸 사람 단위 advisory lock 으로 동시 insert 를 한 줄로 세운다(트랜잭션 끝에 자동 해제).
--      → 예외 메시지 'gift_daily_limit_exceeded' 를 EF 가 'daily_limit_exceeded' 로 바꿔 돌려준다.
--      ※ 한도 3 은 orderPolicy.ts DAILY_CHEER_LIMIT 와 같아야 한다.
--
-- ⚠️ ① 은 이미 같은 방에 진행 중 내기가 2건 이상인 사람이 있으면 생성에 실패한다(트랜잭션 전체 취소). 적용 전 확인:
--    select sender_id, challenge_id, count(*) from gift_orders
--     where order_type = 'bet' and status not in ('canceled','pay_failed')
--     group by 1, 2 having count(*) > 1;      → 0행이어야 한다
-- 재실행 안전 — if not exists / create or replace / drop trigger if exists.

begin;

-- ① 1인 1내기
create unique index if not exists uniq_gift_orders_one_bet
  on public.gift_orders (sender_id, challenge_id)
  where order_type = 'bet' and status not in ('canceled', 'pay_failed');

-- ② 응원 한잔 하루 3건
create or replace function public.enforce_gift_daily_limit()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c_daily_cheer_limit constant int := 3;   -- orderPolicy.ts DAILY_CHEER_LIMIT 와 동일
  v_day_start timestamptz;
  v_count     int;
begin
  if new.order_type <> 'cheer' then
    return new;
  end if;

  -- 같은 보낸 사람의 주문은 한 번에 하나씩 센다
  perform pg_advisory_xact_lock(hashtext('gift_daily:' || new.sender_id::text));

  -- 오늘 KST 자정 (EF kstDayStartUtcIso 와 같은 기준)
  v_day_start := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';

  select count(*) into v_count
    from public.gift_orders g
   where g.sender_id = new.sender_id
     and g.order_type = 'cheer'
     and g.created_at >= v_day_start
     and g.status not in ('canceled', 'pay_failed')
     -- 결제창을 열었다 닫기만 한 미결제(created) 주문은 10분이 지나면 세지 않는다
     --   (토스 연동 EF 의 PENDING_ORDER_WINDOW_MS 와 같은 기준 — 모의 결제는 바로 승인돼 영향 없음)
     and (g.status <> 'created' or g.created_at >= now() - interval '10 minutes');

  if v_count >= c_daily_cheer_limit then
    raise exception 'gift_daily_limit_exceeded';
  end if;
  return new;
end;
$$;
alter function public.enforce_gift_daily_limit() owner to postgres;
revoke execute on function public.enforce_gift_daily_limit() from anon, authenticated, public;

drop trigger if exists trg_gift_daily_limit on public.gift_orders;
create trigger trg_gift_daily_limit
  before insert on public.gift_orders
  for each row execute procedure public.enforce_gift_daily_limit();

commit;

-- 검증:
--   1) 같은 사람·같은 방에 진행 중 내기가 있는 상태로 bet insert → 23505 (uniq_gift_orders_one_bet)
--      canceled/pay_failed 상태의 기존 내기만 있으면 → insert 성공
--   2) 오늘 cheer 3건(created·paid 등) 있는 사람의 4번째 cheer insert → 'gift_daily_limit_exceeded'
--      그중 1건이 canceled 면 → 성공. bet 주문은 이 트리거와 무관
--   3) 앱: 응원 한잔 4번째 → "응원 한잔은 하루 3건까지 보낼 수 있어요." / 내기 두 번째 → "이미 이 하다에 한잔을 걸어두었어요."
