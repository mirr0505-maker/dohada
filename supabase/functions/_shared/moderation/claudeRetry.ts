// 🚀 검수용 Claude 호출 — 시간 제한 + 일시 오류 1회 재시도 (규모 대비 7단계)
//
// 왜: 사용자가 몰리면 Claude 가 429(요청 과다)·529(과부하)를 돌려주거나 응답이 늦어진다.
//   지금까진 한 번 실패하면 곧바로 "검수 시스템 일시 오류"로 글 작성이 막혔고, 응답이 늦으면 끝없이 기다렸다.
// 원칙: 재시도해도 안 되면 호출부가 지금처럼 막는다(fail-closed) — 검수를 건너뛰는 분기는 없다.
//
// fetch 를 주입받는 순수 로직이라 Node 테스트로 검증한다(자동 테스트 의무 영역 — AI 검수).

export const CLAUDE_TIMEOUT_MS = 10_000;     // 한 번 시도의 최대 대기
export const CLAUDE_RETRY_DELAY_MS = 800;    // 재시도 전 쉬는 시간
const MAX_ATTEMPTS = 2;                      // 최초 1회 + 재시도 1회

export type ClaudeFailure = { status?: number; timedOut?: boolean; networkError?: boolean };

// 다시 시도하면 나아질 수 있는 실패인가 — 시간 초과·네트워크·429·5xx(529 포함)만.
//   400(요청 형식)·401(키) 같은 건 다시 해도 같은 결과라 바로 실패로 돌린다.
export function isRetryableClaudeFailure(f: ClaudeFailure): boolean {
  if (f.timedOut || f.networkError) return true;
  if (f.status === undefined) return false;
  return f.status === 429 || f.status >= 500;
}

export type ClaudeCallResult =
  | { ok: true; res: Response }
  | { ok: false; failure: ClaudeFailure; attempts: number };

export async function fetchClaudeWithRetry(
  doFetch: (signal: AbortSignal) => Promise<Response>,
  opts: { timeoutMs?: number; retryDelayMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<ClaudeCallResult> {
  const timeoutMs = opts.timeoutMs ?? CLAUDE_TIMEOUT_MS;
  const retryDelayMs = opts.retryDelayMs ?? CLAUDE_RETRY_DELAY_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  let failure: ClaudeFailure = {};
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch(controller.signal);
      if (res.ok) return { ok: true, res };
      failure = { status: res.status };
      await res.text().catch(() => '');   // 연결 정리 — 본문은 쓰지 않는다
    } catch (e) {
      failure = controller.signal.aborted ? { timedOut: true } : { networkError: true };
    } finally {
      clearTimeout(timer);
    }
    if (attempt < MAX_ATTEMPTS && isRetryableClaudeFailure(failure)) {
      await sleep(retryDelayMs);
      continue;
    }
    return { ok: false, failure, attempts: attempt };
  }
  return { ok: false, failure, attempts: MAX_ATTEMPTS };
}
