// 🚀 검수용 Claude 호출 재시도 테스트 — 자동 테스트 의무 영역 (AI 콘텐츠 검수)
// 시간 제한 + 일시 오류(429·5xx·시간 초과·네트워크) 1회 재시도, 그 외 실패는 바로 실패(호출부가 fail-closed 로 막음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchClaudeWithRetry, isRetryableClaudeFailure,
} from '../supabase/functions/_shared/moderation/claudeRetry.ts';

const noSleep = async () => {};

// 응답을 차례로 돌려주는 가짜 fetch — 'hang' 은 abort 될 때까지 끝나지 않는 요청, 'throw' 는 네트워크 실패
function fakeFetch(seq: Array<number | 'hang' | 'throw'>) {
  let calls = 0;
  const fn = (signal: AbortSignal): Promise<Response> => {
    const step = seq[Math.min(calls, seq.length - 1)];
    calls += 1;
    if (step === 'throw') return Promise.reject(new TypeError('network'));
    if (step === 'hang') {
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    }
    return Promise.resolve(new Response('{"ok":1}', { status: step }));
  };
  return { fn, calls: () => calls };
}

test('재시도 판정 — 429·5xx·529·시간 초과·네트워크만 재시도', () => {
  for (const s of [429, 500, 502, 503, 529]) assert.equal(isRetryableClaudeFailure({ status: s }), true, String(s));
  for (const s of [400, 401, 403, 404, 413]) assert.equal(isRetryableClaudeFailure({ status: s }), false, String(s));
  assert.equal(isRetryableClaudeFailure({ timedOut: true }), true);
  assert.equal(isRetryableClaudeFailure({ networkError: true }), true);
  assert.equal(isRetryableClaudeFailure({}), false);
});

test('첫 시도 성공 — 한 번만 호출', async () => {
  const f = fakeFetch([200]);
  const r = await fetchClaudeWithRetry(f.fn, { sleep: noSleep });
  assert.equal(r.ok, true);
  assert.equal(f.calls(), 1);
});

test('429 뒤 성공 — 재시도 1회로 통과', async () => {
  const f = fakeFetch([429, 200]);
  const r = await fetchClaudeWithRetry(f.fn, { sleep: noSleep });
  assert.equal(r.ok, true);
  assert.equal(f.calls(), 2);
});

test('529 두 번 — 최대 2회 시도 후 실패(호출부가 block)', async () => {
  const f = fakeFetch([529, 529, 200]);
  const r = await fetchClaudeWithRetry(f.fn, { sleep: noSleep });
  assert.equal(r.ok, false);
  assert.equal(f.calls(), 2);
  if (!r.ok) { assert.equal(r.failure.status, 529); assert.equal(r.attempts, 2); }
});

test('400 — 재시도하지 않고 바로 실패', async () => {
  const f = fakeFetch([400, 200]);
  const r = await fetchClaudeWithRetry(f.fn, { sleep: noSleep });
  assert.equal(r.ok, false);
  assert.equal(f.calls(), 1);
});

test('시간 초과 — 끊고 재시도, 두 번째 성공', async () => {
  const f = fakeFetch(['hang', 200]);
  const r = await fetchClaudeWithRetry(f.fn, { sleep: noSleep, timeoutMs: 20 });
  assert.equal(r.ok, true);
  assert.equal(f.calls(), 2);
});

test('시간 초과 두 번 — timedOut 실패', async () => {
  const f = fakeFetch(['hang', 'hang']);
  const r = await fetchClaudeWithRetry(f.fn, { sleep: noSleep, timeoutMs: 20 });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.failure.timedOut, true);
});

test('네트워크 실패 뒤 성공', async () => {
  const f = fakeFetch(['throw', 200]);
  const r = await fetchClaudeWithRetry(f.fn, { sleep: noSleep });
  assert.equal(r.ok, true);
  assert.equal(f.calls(), 2);
});

test('재시도 전 대기 시간을 지킨다', async () => {
  const waits: number[] = [];
  const f = fakeFetch([503, 200]);
  await fetchClaudeWithRetry(f.fn, { sleep: async (ms) => { waits.push(ms); }, retryDelayMs: 800 });
  assert.deepEqual(waits, [800]);
});
