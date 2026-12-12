-- 0105_gift_order_lease.sql
-- 🚀 규모 대비 9단계: 응원 한잔·내기 주문의 동시 처리 방지 — 주문별 처리권(lease).
--
-- AS-IS (실결제 전환 전 반드시 막아야 할 구멍):
--   ① 결제 확인이 거의 동시에 2번 → 2번째가 PG 를 다시 불러 실패 → 주문을 pay_failed 로 바꿀 수 있음(돈은 빠졌는데 실패)
--   ② PG 승인 직후 DB 기록 실패 → 돈은 빠졌는데 주문이 created, 결제키도 저장 전
--   ③ 내기 '환불'과 '기부'가 동시에 → PG 취소는 됐는데 주문은 기부(이중 결과)
--   ④ 발급 직후 서버가 죽으면 주문이 issued 에 영원히 멈춤
-- TO-BE: PG·발급사를 부르기 전에 '이 주문을 내가 처리 중' 표시(processing_token)를 조건부로 차지한 요청 하나만 진행.
--   처리권은 5분(서버 함수 최대 실행 시간보다 길게)이 지나면 만료 → 서버가 죽어도 영원히 잠기지 않는다.
--   결제 확인은 차지하는 순간 결제키도 함께 기록(②에서 어느 결제인지 찾을 수 있게).
--   상태머신(giftStateMachine.ts)·감사 로그는 그대로 — 처리권은 상태가 아니라 별도 칸.
--
-- 🔒 새 컬럼은 클라에 grant 하지 않는다(0092 컬럼 화이트리스트 — 앱은 읽을 필요 없음). 함수는 service role 전용.
-- 재실행 안전.

alter table public.gift_orders
  add column if not exists processing_token uuid,
  add column if not exists processing_at    timestamptz;

-- 처리권 차지 — 상태가 p_statuses 중 하나이고, 처리권이 비었거나 만료됐을 때만. 성공 시 현재 상태, 실패 시 null.
--   p_payment_key: 결제 확인용. 이미 다른 결제키가 기록된 주문은 차지하지 않는다(결제키 바꿔치기 차단).
--   시각은 DB 의 now() — 여러 서버 함수 인스턴스의 시계 차이와 무관.
create or replace function public.acquire_gift_order_lease(
  p_order_id uuid, p_statuses text[], p_token uuid, p_lease_seconds int, p_payment_key text default null
) returns text language plpgsql security definer set search_path = public as $$
declare v_status text;
begin
  update public.gift_orders
     set processing_token = p_token,
         processing_at    = now(),
         pg_payment_key   = coalesce(pg_payment_key, p_payment_key)
   where id = p_order_id
     and status = any (p_statuses)
     and (processing_at is null or processing_at < now() - make_interval(secs => p_lease_seconds))
     and (p_payment_key is null or pg_payment_key is null or pg_payment_key = p_payment_key)
  returning status into v_status;
  return v_status;
end $$;

-- 처리권 반납 — 내 토큰일 때만 (만료 후 다른 요청이 가져갔으면 건드리지 않음)
create or replace function public.release_gift_order_lease(p_order_id uuid, p_token uuid)
returns void language sql security definer set search_path = public as $$
  update public.gift_orders set processing_token = null, processing_at = null
   where id = p_order_id and processing_token = p_token;
$$;

revoke execute on function public.acquire_gift_order_lease(uuid, text[], uuid, int, text) from anon, authenticated, public;
revoke execute on function public.release_gift_order_lease(uuid, uuid) from anon, authenticated, public;
grant execute on function public.acquire_gift_order_lease(uuid, text[], uuid, int, text) to service_role;
grant execute on function public.release_gift_order_lease(uuid, uuid) to service_role;
