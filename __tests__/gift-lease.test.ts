// 🚀 응원 한잔·내기 주문 동시 처리 방지 (0105) — 자동 테스트 의무 영역(결제)
// 처리권을 가져갈 수 있는 상태 · 멈춘 발급 이어하기 판정 · 발급 멱등(같은 주문 = 같은 교환권) · 결제키 바꿔치기 차단.
// DB 쪽 처리권 차지(acquire_gift_order_lease)의 원자성은 운영 DB 임시 객체 검증으로 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leaseStatusesFor, isIssueResume, GIFT_LEASE_SECONDS } from '../supabase/functions/_shared/payments/lease.ts';
import { createMockGifticonClient } from '../supabase/functions/_shared/payments/providers.ts';
import { precheckConfirm } from '../supabase/functions/_shared/payments/verifyPayment.ts';
import { canTransition } from '../supabase/functions/_shared/payments/giftStateMachine.ts';

test('처리권 상태 — 결제 확인은 created 만', () => {
  assert.deepEqual(leaseStatusesFor('confirm'), ['created']);
});

test('처리권 상태 — 받기는 paid + 멈춘 issued, 기부·환불은 paid 만', () => {
  assert.deepEqual(leaseStatusesFor('receive'), ['paid', 'issued']);
  assert.deepEqual(leaseStatusesFor('donate'), ['paid']);
  assert.deepEqual(leaseStatusesFor('refund'), ['paid']);
});

test('처리권 상태 — 각 상태에서 다음 전이가 상태머신에 실제로 있다 (처리권만 잡고 갈 곳 없는 상태 금지)', () => {
  assert.equal(canTransition('created', 'paid'), true);
  assert.equal(canTransition('paid', 'issued'), true);
  assert.equal(canTransition('issued', 'delivered'), true);   // 이어하기
  assert.equal(canTransition('paid', 'donated'), true);
  assert.equal(canTransition('paid', 'refunded'), true);
});

test('처리권 유효 시간 — 서버 함수 최대 실행 시간(150초)보다 길다', () => {
  assert.ok(GIFT_LEASE_SECONDS > 150);
});

test('이어하기 판정 — 받는 사람 본인 + issued + 받기만', () => {
  const order = { status: 'issued', recipient_id: 'user-b' };
  assert.equal(isIssueResume(order, 'user-b', 'receive'), true);
  assert.equal(isIssueResume(order, 'user-c', 'receive'), false);            // 남의 주문
  assert.equal(isIssueResume(order, 'user-b', 'donate'), false);             // 발급 중엔 기부로 못 바꿈
  assert.equal(isIssueResume({ ...order, status: 'paid' }, 'user-b', 'receive'), false);
  assert.equal(isIssueResume({ ...order, status: 'delivered' }, 'user-b', 'receive'), false);
});

test('발급 멱등 — 같은 주문 ID 는 같은 교환권 (이어하기가 이중 발급을 만들지 않음)', async () => {
  const client = createMockGifticonClient();
  const first = await client.issue('one_cup', 'user-b-uuid', 'order-1');
  const again = await client.issue('one_cup', 'user-b-uuid', 'order-1');
  const other = await client.issue('one_cup', 'user-b-uuid', 'order-2');
  assert.equal(again.voucherRef, first.voucherRef);
  assert.notEqual(other.voucherRef, first.voucherRef);
});

test('결제키 사전 판정 — created 에 다른 결제키가 기록돼 있으면 거부(바꿔치기)', () => {
  assert.deepEqual(precheckConfirm({ status: 'created', pg_payment_key: 'KEY-A' }, 'KEY-B'),
    { action: 'reject', reason: 'payment_key_mismatch' });
});

test('결제키 사전 판정 — 같은 결제키 재요청(처리 도중 끊김)은 진행, 키 없음도 진행', () => {
  assert.deepEqual(precheckConfirm({ status: 'created', pg_payment_key: 'KEY-A' }, 'KEY-A'), { action: 'proceed' });
  assert.deepEqual(precheckConfirm({ status: 'created', pg_payment_key: null }, 'KEY-A'), { action: 'proceed' });
});

test('결제키 사전 판정 — 기존 규칙 유지(paid 같은 키=멱등 성공, 그 외 거부)', () => {
  assert.deepEqual(precheckConfirm({ status: 'paid', pg_payment_key: 'KEY-A' }, 'KEY-A'), { action: 'already_paid' });
  assert.deepEqual(precheckConfirm({ status: 'paid', pg_payment_key: 'KEY-A' }, 'KEY-B'),
    { action: 'reject', reason: 'not_confirmable' });
  assert.deepEqual(precheckConfirm({ status: 'pay_failed', pg_payment_key: null }, 'KEY-A'),
    { action: 'reject', reason: 'not_confirmable' });
});
