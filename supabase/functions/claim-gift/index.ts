// 🚀 claim-gift — 수령/정산의 "내가 받기 / 기부하기" 선택 (응원 한잔 + 나와의 내기)
//
// 호출: supabase.functions.invoke('claim-gift', { body: { orderId, action: 'receive' | 'donate' } })
//
// 흐름 (발급은 이 시점에 — 기프티콘 유효기간 + 기부 선택분 발급 낭비 방지):
//   받기:   paid → issued(선점) ─(발급)→ delivered (voucherRef 반환, 앱 내 바코드 표시)
//           선점을 먼저 하는 이유: 재요청이 겹쳐도 한 요청만 발급까지 간다 (중복 발급 방지)
//           발급 실패 → issue_failed → auto_refund (보낸 사람에게 환불 — 0033 트리거가 통지)
//   기부:   paid → donated (기부 풀 — 4절 기부 허브)
//   결과는 0033 트리거가 보낸 사람에게 피드백 알림 ("받았어요 ☕ / 기부로 돌렸어요 💚")
//
// 나와의 내기(order_type='bet') 정산 (PHASE2 2.1-3):
//   받기(본전)는 서버가 **성공(임계 달성, 0078)** 을 확인했을 때만 허용 — 목표 미달자의 본전 회수 백도어 차단.
//   ⚠️ 성공 ≠ 완주 — 끝까지 갔다는 사실(완주)만으로는 본전을 회수할 수 없다.
//   기부는 언제나 허용 ("실패를 인정하고 기부" + 성공자의 "기부로 돌리기" 둘 다).
//
// 🚀 0105 동시 처리 방지: PG·발급사를 부르기 전에 주문별 처리권을 차지한 요청 하나만 진행(나머지 409 in_progress).
//   환불·기부가 동시에 눌려 '환불도 되고 기부도 된' 이중 결과를 막는다.
//   발급 도중 서버가 죽어 issued 에 멈춘 주문은, 처리권 만료(5분) 뒤 받는 사람이 다시 누르면 이어서 마무리
//   (발급은 주문 ID 로 멱등 — providers.ts 계약).

// @ts-nocheck — Deno 글로벌

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { validateClaim, validateBetClaim, resolveBetOutcome } from '../_shared/payments/claimPolicy.ts';
import { canTransition } from '../_shared/payments/giftStateMachine.ts';
import { computeSelfBetOutcome } from '../_shared/payments/betOutcome.ts';
import { createMockPgClient, createMockGifticonClient, createTossPgClient, createStage2PgClient } from '../_shared/payments/providers.ts';
import { recordGiftEvent, type GiftEventActorRole } from '../_shared/payments/audit.ts';
import { acquireGiftOrderLease, releaseGiftOrderLease, isIssueResume } from '../_shared/payments/lease.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// Stage 2 주입 — 모의 결제키(MOCKPAY:)는 모의, 그 외는 토스 샌드박스. ⚠️ Stage 3 에서 라우팅·모의 삭제
const pg = createStage2PgClient(createTossPgClient(Deno.env.get('TOSS_SECRET_KEY')), createMockPgClient());
const gifticon = createMockGifticonClient();

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// 나와의 내기 성공 판정 — DB(챌린지·합류일·도전자 인증·멈춤 이력)를 모아 순수 함수로 판정.
// 도전자 = 내기 주문의 recipient(=sender 본인). proofs·멈춤도 그 user 의 것만 센다.
//   ⚠️ 성공 ≠ 완주 — 본전 회수(receive)는 임계를 채운 성공에만 허용한다(끝까지 갔다는 사실만으로는 불가).
//   ⚠️ 임계(success_threshold)는 개설 시 고정된 값을 그대로 읽는다 — 여기서 재계산·덮어쓰기 금지(정산 조작 방지).
async function selfBetOutcome(service: any, challengeId: string, userId: string) {
  const [chRes, memRes, proofRes, userRes, pauseRes] = await Promise.all([
    service.from('challenges').select('start_date, end_date, frequency, success_threshold').eq('id', challengeId).maybeSingle(),
    service.from('challenge_members').select('joined_at').eq('challenge_id', challengeId).eq('user_id', userId).maybeSingle(),
    // 인증한 "날"은 저장 시점에 박힌 local_date(0077) — 도전자의 기준 시간대 기준
    service.from('proofs').select('local_date').eq('challenge_id', challengeId).eq('user_id', userId),
    service.from('users').select('timezone').eq('id', userId).maybeSingle(),
    // 🚀 0078 잠시 멈춤 이력 — 멈춘 만큼 목표에서 빼준다 (상한은 순수 함수가 적용)
    service.from('challenge_pauses').select('start_date, end_date').eq('challenge_id', challengeId).eq('user_id', userId),
  ]);
  const ch = chRes.data;
  if (!ch) return 'in_progress';
  return computeSelfBetOutcome({
    startDate: ch.start_date,
    endDate: ch.end_date,
    frequency: ch.frequency ?? 'daily',
    joinedAt: memRes.data?.joined_at ?? null,
    proofDates: (proofRes.data ?? []).map((r: { local_date: string }) => r.local_date),
    timezone: userRes.data?.timezone ?? 'Asia/Seoul',
    successThreshold: ch.success_threshold ?? 100,
    pauses: (pauseRes.data ?? []).map((r: { start_date: string; end_date: string }) => ({
      startDate: r.start_date, endDate: r.end_date,
    })),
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

  const { orderId, action, gaveUp } = await req.json().catch(() => ({}));
  if (!orderId || !action) return json(400, { error: 'missing_fields' });

  const service = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // 🚀 0105: 처리권 토큰 — 이 요청만의 표식
  const leaseToken = crypto.randomUUID();

  // 상태 전이 헬퍼 — 상태머신 검증 + 현재 상태·내 처리권 조건부 update + 감사 로그
  //   actorRole: 받는 사람이 고른 전이 = recipient / 발급 실패 후 자동 처리 = system
  //   release: 마지막 전이면 처리권도 반납 (중간 단계 paid→issued 등은 처리권 유지)
  async function transition(
    fromStatus: string, toStatus: string, extra = {},
    actorRole: GiftEventActorRole = 'recipient', reason: string | null = null, release = true,
  ) {
    if (!canTransition(fromStatus, toStatus)) {
      throw new Error(`illegal_transition:${fromStatus}->${toStatus}`);
    }
    const { data, error } = await service
      .from('gift_orders')
      .update({
        status: toStatus, updated_at: new Date().toISOString(),
        ...(release ? { processing_token: null, processing_at: null } : {}),
        ...extra,
      })
      .eq('id', orderId)
      .eq('status', fromStatus)
      .eq('processing_token', leaseToken)   // 처리권을 가진 요청만
      .select('id')
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error('concurrent_transition');
    await recordGiftEvent(service, {
      orderId, from: fromStatus, to: toStatus,
      actorId: actorRole === 'system' ? null : user.id, actorRole, reason,
    });
    return data;
  }

  const { data: order } = await service
    .from('gift_orders')
    .select('id, order_type, challenge_id, recipient_id, status, product_tier, pg_payment_key, donation_mode')
    .eq('id', orderId)
    .maybeSingle();
  if (!order) return json(404, { error: 'order_not_found' });

  // 공통 가드 — 본인(recipient) + paid 상태 (예외: 발급 도중 멈춘 issued 주문의 '받기' 이어하기)
  if (order.recipient_id !== user.id) return json(403, { error: 'not_recipient' });
  const resuming = isIssueResume(order, user.id, action);
  if (order.status !== 'paid' && !resuming) return json(403, { error: 'not_claimable' });

  // 🚀 내기(나와의 내기/다인): 기부 모드 × 완주 결과로 허용 액션 판정 (서버 권위 — 받기/기부/환불 백도어 차단)
  if (order.order_type === 'bet') {
    // 포기(실패 인증)면 종료일과 무관하게 즉시 '실패'로 판정 — 능동적 실패 인정 (받기는 어차피 불가)
    //   단, 요청 값만 믿지 않고 실제 포기 기록(gave_up_at)과 성공 여부를 서버에서 확인한다
    const computedOutcome = await selfBetOutcome(service, order.challenge_id, order.recipient_id);
    let memberGaveUpAt: string | null = null;
    if (gaveUp === true) {
      const { data: member } = await service
        .from('challenge_members')
        .select('gave_up_at')
        .eq('challenge_id', order.challenge_id)
        .eq('user_id', order.recipient_id)
        .maybeSingle();
      memberGaveUpAt = member?.gave_up_at ?? null;
    }
    const resolved = resolveBetOutcome({ claimedGaveUp: gaveUp === true, memberGaveUpAt, computedOutcome });
    if (!resolved.ok) return json(403, { error: resolved.reason });
    const verdict = validateBetClaim(order.donation_mode, resolved.outcome, action);
    if (!verdict.ok) return json(403, { error: verdict.reason });
  } else if (!resuming) {
    // 응원 한잔 — receive 만 (이어하기는 첫 요청이 이미 같은 판정을 통과했다)
    const verdict = validateClaim(order, user.id, action);
    if (!verdict.ok) return json(403, { error: verdict.reason });
  }

  // 다른 요청이 먼저 처리한 경우(concurrent_transition)는 서버 오류가 아니라 409 로 돌려준다
  const isConcurrent = (e: unknown) => e instanceof Error && e.message === 'concurrent_transition';

  // 🚀 0105 처리권 차지 — 못 잡으면 다른 요청이 처리 중(또는 이미 처리됨)
  const leasedStatus = await acquireGiftOrderLease(service, orderId, action, leaseToken);
  if (!leasedStatus) return json(409, { error: 'in_progress' });

  // 기부하기 — 발급 없이 기부 풀로
  if (action === 'donate') {
    try {
      await transition('paid', 'donated', {}, 'recipient', gaveUp ? 'gave_up' : null);
    } catch (e) {
      if (isConcurrent(e)) return json(409, { error: 'not_claimable' });
      throw e;
    }
    return json(200, { status: 'donated' });
  }

  // 환불 — 서약(pledge) 모드 미완주 정산. 발급 실패(auto_refund)와 구분되는 정산 환불(refunded)
  if (action === 'refund') {
    // PG 취소가 먼저(돈이 안 돌아갔는데 '환불됨' 금지). 취소 실패 시 상태는 paid 그대로, 처리권만 반납 → 다시 시도 가능
    try {
      await pg.cancel(order.pg_payment_key ?? '', 'bet_pledge_refund');
    } catch (e) {
      await releaseGiftOrderLease(service, orderId, leaseToken);
      console.error('[claim-gift] refund pg.cancel failed', orderId, String(e));
      return json(502, { error: 'pg_cancel_failed' });
    }
    try {
      await transition('paid', 'refunded', {}, 'recipient', 'bet_pledge_refund');
    } catch (e) {
      if (isConcurrent(e)) return json(409, { error: 'not_claimable' });
      throw e;
    }
    return json(200, { status: 'refunded' });
  }

  // 내가 받기 — issued 로 표시(처리권 유지) → 발급 → 교환권 기록 → delivered
  //   이어하기(leasedStatus='issued')면 표시 단계를 건너뛰고 바로 발급 — 같은 주문 ID 라 같은 교환권이 온다
  if (leasedStatus === 'paid') {
    try {
      await transition('paid', 'issued', {}, 'recipient', null, false);
    } catch (e) {
      if (isConcurrent(e)) return json(409, { error: 'not_claimable' });
      throw e;
    }
  }

  let voucherRef: string;
  try {
    ({ voucherRef } = await gifticon.issue(order.product_tier, order.recipient_id, orderId));
  } catch (_issueErr) {
    await transition('issued', 'issue_failed', { fail_reason: 'gifticon_issue_failed' }, 'system', 'gifticon_issue_failed', false);
    try {
      await pg.cancel(order.pg_payment_key ?? '', 'gifticon_issue_failed');
    } catch (e) {
      // 환불 실패 — issue_failed 에 남는다(운영자 환불 경로 refund-gift-order 가 처리). 처리권 반납
      await releaseGiftOrderLease(service, orderId, leaseToken);
      console.error('[claim-gift] auto refund pg.cancel failed', orderId, String(e));
      return json(502, { status: 'issue_failed', error: 'refund_pending' });
    }
    await transition('issue_failed', 'auto_refund', {}, 'system', 'gifticon_issue_failed');
    return json(502, { status: 'auto_refund', error: 'gifticon_issue_failed' });
  }

  // 교환권 기록 — 상태는 그대로(issued), 내 처리권 행에만
  const { error: voucherErr } = await service
    .from('gift_orders')
    .update({ voucher_ref: voucherRef, updated_at: new Date().toISOString() })
    .eq('id', orderId)
    .eq('status', 'issued')
    .eq('processing_token', leaseToken);
  if (voucherErr) throw new Error(voucherErr.message);

  await transition('issued', 'delivered', {}, 'system');
  return json(200, { status: 'delivered', voucherRef });
});
