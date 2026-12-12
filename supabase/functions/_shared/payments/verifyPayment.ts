// 🚀 결제 승인 대조 — 금액 위변조 방어의 핵심 (순수 함수)
// PG 승인 응답과 우리 주문을 대조한다. 하나라도 불일치 = 결제 취소 + pay_failed.

export type OrderForPayment = {
  id: string;
  amount: number;
  status: string;     // 'created' 여야만 승인 진행 (중복 승인 방지)
};

export type PgConfirmResult = {
  orderId: string;
  amount: number;
  status: 'DONE' | 'CANCELED' | 'FAILED';
};

export type PaymentVerdict = { ok: true } | { ok: false; reason: string };

export function paymentMatchesOrder(order: OrderForPayment, pg: PgConfirmResult): PaymentVerdict {
  if (order.status !== 'created') {
    return { ok: false, reason: 'order_not_payable' };     // 이미 처리된 주문 재승인 차단
  }
  if (pg.status !== 'DONE') {
    return { ok: false, reason: 'pg_not_done' };
  }
  if (pg.orderId !== order.id) {
    return { ok: false, reason: 'order_id_mismatch' };      // 다른 주문의 결제키 재사용 차단
  }
  if (pg.amount !== order.amount) {
    return { ok: false, reason: 'amount_mismatch' };        // 클라이언트 금액 조작 차단
  }
  return { ok: true };
}

// 🚀 승인 요청 사전 판정 — PG 를 부르기 전에 주문 상태로 먼저 거른다 (순수 함수)
// 왜: 이미 paid 인 주문에 승인 요청이 다시 오면 PG 를 부르지 않아야 한다.
//     (PG 재호출 → 대조 실패 → 취소 경로를 타면 주문은 paid 인데 결제는 취소된 상태가 될 수 있다)
//   - paid + 같은 결제키 = 재요청(네트워크 재시도 등) → 그대로 성공 응답 (멱등)
//   - created 외 나머지 = 승인 대상 아님 → PG 호출 없이 거부
//   - created 인데 다른 결제키가 이미 기록됨(0105 — 처리권을 잡을 때 결제키를 먼저 적는다) = 바꿔치기 → 거부
export type ConfirmPrecheck =
  | { action: 'proceed' }               // created — PG 승인 진행
  | { action: 'already_paid' }          // 재요청 — PG 호출 없이 200
  | { action: 'reject'; reason: 'not_confirmable' | 'payment_key_mismatch' };

export function precheckConfirm(
  order: { status: string; pg_payment_key: string | null },
  paymentKey: string,
): ConfirmPrecheck {
  if (order.status === 'created') {
    if (order.pg_payment_key && order.pg_payment_key !== paymentKey) {
      return { action: 'reject', reason: 'payment_key_mismatch' };
    }
    return { action: 'proceed' };
  }
  if (order.status === 'paid' && order.pg_payment_key === paymentKey) return { action: 'already_paid' };
  return { action: 'reject', reason: 'not_confirmable' };
}
