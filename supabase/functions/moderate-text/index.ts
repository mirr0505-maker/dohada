// 🚀 콘텐츠 검수 (텍스트/다짐) — Claude Haiku 4.5
//
// 입력: { mode: "text" | "pledge", content: string }
// 출력: { verdict: "allow" | "block", reason: string | null, category: string | null }
//
//   text   — 일반 UGC(댓글·기록·완주이야기·대화). [Phase 3 배선 — 모드만 미리 둠]
//   pledge — 다짐(무현금 사회적 스테이크). 엄격. 명시적 금액은 API 전에 즉시 차단(이중 방어 1차).
//
// 순수 판정 로직은 _shared/moderation/moderation.ts 에 두고(자동 테스트 의무 영역),
// 여기선 Claude 호출만 담당 (결제 _shared 패턴과 동일).
//
// 환경변수: ANTHROPIC_API_KEY  — supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
// 배포: supabase functions deploy moderate-text
//       (--no-verify-jwt 안 씀. 로그인 사용자만 호출 가능하게 JWT 검증 ON.)
//
// @ts-nocheck — Deno globals

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  containsMoneyAmount, parseModerationVerdict, buildSystemPrompt,
  type ModerationMode,
} from '../_shared/moderation/moderation.ts';
import { fetchClaudeWithRetry } from '../_shared/moderation/claudeRetry.ts';
import { consumeRateLimit, RATE_LIMITED_MESSAGE } from '../_shared/rateLimit.ts';

const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY');

const MODEL = 'claude-haiku-4-5';

// 검수 입력 상한 — 앱의 가장 긴 입력(완주 이야기 여러 칸 합계 ≈6,500자)보다 넉넉하게
const MAX_CONTENT_LENGTH = { text: 8000, pledge: 500 } as const;

// 🚀 0103: 사용자별 속도 제한 (글·댓글·대화·다짐 검수 합산). 가장 빠른 대화도 분당 10~15개라 정상 사용은 안 닿는다
const RATE_PER_MINUTE = 30;
const RATE_PER_DAY = 600;

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return json({ error: 'Method Not Allowed' }, 405);
  }

  if (!ANTHROPIC_API_KEY) {
    return json({ error: 'ANTHROPIC_API_KEY not configured' }, 500);
  }

  // 로그인 사용자만 — 게이트웨이 JWT 검증은 공개 anon 키로도 통과하므로 실제 사용자인지 여기서 확인한다
  const authHeader = req.headers.get('Authorization') ?? '';
  const authClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return json({ error: 'Unauthorized' }, 401);

  let body: { mode?: ModerationMode; content?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const mode: ModerationMode = body.mode === 'pledge' ? 'pledge' : 'text';
  const content = (body.content ?? '').trim();

  if (!content) {
    return json({ verdict: 'block', reason: '내용이 비어있어요.', category: null });
  }
  if (content.length > MAX_CONTENT_LENGTH[mode]) {
    return json({ verdict: 'block', reason: '글이 너무 길어요. 조금 줄여서 다시 올려주세요.', category: null });
  }

  // 다짐 빠른 차단: 명시적 금액이 보이면 Claude 호출 없이 즉시 block (이중 방어의 1차)
  if (mode === 'pledge' && containsMoneyAmount(content)) {
    return json({
      verdict: 'block',
      reason: '다짐에는 금액(돈)을 넣을 수 없어요. 마음만 가볍게 걸어요.',
      category: 'money',
    });
  }

  // 🚀 0103: 사용자별 속도 제한 — 도배 계정이 글마다 Claude 를 부르는 비용을 묶는다 (금액 빠른 차단 뒤라 그건 무료로 남김)
  if (!(await consumeRateLimit(user.id, 'moderate-text', RATE_PER_MINUTE, RATE_PER_DAY))) {
    return json({ verdict: 'block', reason: RATE_LIMITED_MESSAGE, category: 'rate_limited' });
  }

  // Claude API 호출 — 시간 제한 10초 + 일시 오류(429·5xx·시간 초과) 1회 재시도
  const call = await fetchClaudeWithRetry((signal) => fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: {
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 300,
      system: buildSystemPrompt(mode),
      messages: [{ role: 'user', content }],
    }),
  }));

  if (!call.ok) {
    console.error('[moderate-text] Claude API error', JSON.stringify(call.failure), 'attempts', call.attempts);
    // 재시도해도 실패하면 안전 측 block (fail-closed). 사용자가 다시 시도 가능.
    return json({
      verdict: 'block',
      reason: '검수 시스템 일시 오류. 잠시 후 다시 시도해주세요.',
      category: null,
    }, 200);
  }

  const data = await call.res.json();
  const text: string = data?.content?.[0]?.text ?? '';
  return json(parseModerationVerdict(text));
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
