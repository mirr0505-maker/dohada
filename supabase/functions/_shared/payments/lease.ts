// 🚀 주문별 처리권(lease) — 결제 확인·수령·환불의 동시 처리 방지 (0105, 규모 대비 9단계)
//
// PG·발급사를 부르기 전에 처리권을 차지한 요청 하나만 진행한다. 나머지는 409 'in_progress'.
// 처리권은 GIFT_LEASE_SECONDS 뒤 만료 → 서버가 중간에 죽어도 같은 요청을 다시 보내면 이어서 마무리된다.
// 판정(어느 상태에서 어떤 요청이 처리권을 가져갈 수 있나)은 순수 함수 — 자동 테스트 의무 영역(결제).
import type { GiftStatus } from './giftStateMachine.ts';

// 서버 함수 최대 실행 시간보다 길어야 '살아 있는 두 요청이 동시에 처리'하는 일이 없다
export const GIFT_LEASE_SECONDS = 300;

export type LeaseKind = 'confirm' | 'receive' | 'donate' | 'refund';

// 요청 종류별로 처리권을 가져갈 수 있는 주문 상태
//   receive 의 issued = 발급 도중 멈춘 주문을 이어서 마무리(발급은 주문 ID 로 멱등 — 같은 교환권이 다시 온다)
export function leaseStatusesFor(kind: LeaseKind): GiftStatus[] {
  if (kind === 'confirm') return ['created'];
  if (kind === 'receive') return ['paid', 'issued'];
  return ['paid'];
}

// 수령 요청이 '멈춘 발급 이어하기'인가 — 받는 사람 본인 + issued + 받기
export function isIssueResume(order: { status: string; recipient_id: string }, userId: string, action: string): boolean {
  return order.status === 'issued' && action === 'receive' && order.recipient_id === userId;
}

// ─── DB 호출 (service role 클라이언트를 받는다) ───
export async function acquireGiftOrderLease(
  service: any, orderId: string, kind: LeaseKind, token: string, paymentKey: string | null = null,
): Promise<string | null> {
  const { data, error } = await service.rpc('acquire_gift_order_lease', {
    p_order_id: orderId, p_statuses: leaseStatusesFor(kind), p_token: token,
    p_lease_seconds: GIFT_LEASE_SECONDS, p_payment_key: paymentKey,
  });
  if (error) throw new Error(`lease_failed:${error.message}`);
  return (data as string | null) ?? null;
}

export async function releaseGiftOrderLease(service: any, orderId: string, token: string): Promise<void> {
  const { error } = await service.rpc('release_gift_order_lease', { p_order_id: orderId, p_token: token });
  if (error) console.error('[lease] release failed', orderId, error.message);   // 못 풀어도 만료로 풀린다
}
