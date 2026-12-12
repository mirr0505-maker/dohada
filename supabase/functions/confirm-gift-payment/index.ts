// 🚀 confirm-gift-payment — 결제 승인 대조 (응원 한잔 핵심 경로)
//
// 호출: 결제창 성공 후 supabase.functions.invoke('confirm-gift-payment', { body: { orderId, paymentKey } })
//   - Stage 1: paymentKey = 'MOCKPAY:<orderId>:<amount>' (mock PG)
//   - Stage 2~3: 토스페이먼츠 승인 API 로 교체 (providers.ts 구현체만 교체)
//
// 흐름: created ─(PG 승인 + 금액 대조)→ paid → [수신자 알림: 0033 트리거]
//   - 발급은 여기서 하지 않는다 — 수신자가 "받기" 선택하는 시점(claim-gift)에 발급
//     (기프티콘 유효기간 + 기부 선택분 발급 낭비 방지)
//   - 대조 실패: PG 취소 + pay_failed (돈을 받지 않은 상태 보장)
//   - 모든 전이는 giftStateMachine 검증 통과 필수.
//   - 🚀 0105: PG 를 부르기 전에 주문별 처리권을 차지한 요청 하나만 진행 (동시 확인 → 돈은 빠졌는데 실패 방지)

// @ts-nocheck — Deno 글로벌

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { paymentMatchesOrder, precheckConfirm } from '../_shared/payments/verifyPayment.ts';
import { canTransition } from '../_shared/payments/giftStateMachine.ts';
import { createMockPgClient, createTossPgClient, createStage2PgClient } from '../_shared/payments/providers.ts';
import { recordGiftEvent } from '../_shared/payments/audit.ts';
import { acquireGiftOrderLease, releaseGiftOrderLease } from '../_shared/payments/lease.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// Stage 2 주입 — 모의 결제키(MOCKPAY:)는 모의, 그 외는 토스 샌드박스. ⚠️ Stage 3 에서 라우팅·모의 삭제
const pg = createStage2PgClient(createTossPgClient(Deno.env.get('TOSS_SECRET_KEY')), createMockPgClient());

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  const authClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } },
  );
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return json(401, { error: 'unauthorized' });

  const { orderId, paymentKey } = await req.json().catch(() => ({}));
  if (!orderId || !paymentKey) return json(400, { error: 'missing_fields' });

  const service = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // 🚀 0105: 처리권 토큰 — 이 요청만의 표식. 전이는 이 토큰을 가진 행에만 적용된다.
  const leaseToken = crypto.randomUUID();

  // 상태 전이 헬퍼 — 상태머신 검증 + 현재 상태·내 처리권 조건부 update + 처리권 반납 + 감사 로그
  async function transition(fromStatus: string, toStatus: string, extra = {}, reason: string | null = null) {
    if (!canTransition(fromStatus, toStatus)) {
      throw new Error(`illegal_transition:${fromStatus}->${toStatus}`);
    }
    const { data, error } = await service
      .from('gift_orders')
      .update({
        status: toStatus, updated_at: new Date().toISOString(),
        processing_token: null, processing_at: null,   // 결제 확인의 전이는 모두 마지막 단계 — 처리권 반납
        ...extra,
      })
      .eq('id', orderId)
      .eq('status', fromStatus)
      .eq('processing_token', leaseToken)   // 처리권을 가진 요청만 — 중복 처리 차단
      .select('id')
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error('concurrent_transition');
    await recordGiftEvent(service, { orderId, from: fromStatus, to: toStatus, actorId: user.id, actorRole: 'sender', reason });
    return data;
  }

  // 1. 주문 로드 — 결제자 본인만 승인 요청 가능
  const { data: order } = await service
    .from('gift_orders')
    .select('id, sender_id, amount, status, product_tier, recipient_id, pg_payment_key')
    .eq('id', orderId)
    .maybeSingle();
  if (!order) return json(404, { error: 'order_not_found' });
  if (order.sender_id !== user.id) return json(403, { error: 'not_order_owner' });

  // 1-1. 상태 사전 판정 — PG 를 부르기 전에 거른다 (재요청 시 중복 처리 방지)
  const precheck = precheckConfirm(order, paymentKey);
  if (precheck.action === 'already_paid') return json(200, { status: 'paid' });
  if (precheck.action === 'reject') return json(409, { error: precheck.reason });

  // 1-2. 🚀 0105 처리권 차지 + 결제키 선기록 — 동시에 온 두 번째 요청은 PG 를 부르지 못한다.
  //   (PG 직후 서버가 죽어도 결제키가 남아 어느 결제인지 찾을 수 있고, 같은 키 재요청으로 마무리된다)
  const leased = await acquireGiftOrderLease(service, orderId, 'confirm', leaseToken, paymentKey);
  if (!leased) {
    const { data: now } = await service.from('gift_orders').select('status, pg_payment_key').eq('id', orderId).maybeSingle();
    if (now?.status === 'paid' && now.pg_payment_key === paymentKey) return json(200, { status: 'paid' });
    return json(409, { error: 'in_progress' });
  }

  // 2. PG 승인 + 대조 (금액 위변조 방어의 핵심)
  //   금액은 DB 주문 금액을 보낸다 — 결제 페이지가 다른 금액으로 결제했다면 토스가 승인을 거부한다
  let pgResult;
  try {
    pgResult = await pg.confirm(paymentKey, orderId, order.amount);
  } catch (e) {
    // 네트워크 등으로 승인 여부를 모름 — 주문을 실패로 확정하지 않는다(created 유지, 재시도 시 회복).
    //   처리권만 반납 → 같은 결제키로 다시 시도하면 토스 ALREADY_PROCESSED → 조회 경로로 이어서 마무리
    await releaseGiftOrderLease(service, orderId, leaseToken);
    console.error('[confirm-gift-payment] pg.confirm failed', orderId, String(e));
    return json(502, { error: 'pg_unreachable', detail: String(e) });
  }
  const verdict = paymentMatchesOrder(order, pgResult);
  if (!verdict.ok) {
    // 승인은 됐는데 대조 실패 → 즉시 취소 (돈을 받지 않은 상태로 복귀)
    if (pgResult.status === 'DONE') {
      await pg.cancel(paymentKey, `verify_failed:${verdict.reason}`);
    }
    await transition('created', 'pay_failed', { fail_reason: verdict.reason }, verdict.reason);
    return json(400, { error: verdict.reason });
  }

  // 3. 승인 확정 — 수신자 알림은 0033 트리거가 발송. 발급은 수신자의 "받기" 선택 시(claim-gift).
  //   여기서 DB 기록이 실패하면 주문은 created + 결제키 기록 상태로 남고, 처리권 만료(5분) 뒤 같은 결제키로 재요청하면
  //   PG 승인이 멱등(providers.ts 계약)이라 paid 로 마무리된다.
  await transition('created', 'paid', { pg_payment_key: paymentKey });
  return json(200, { status: 'paid' });
});
