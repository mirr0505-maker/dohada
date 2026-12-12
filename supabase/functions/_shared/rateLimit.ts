// 🚀 사용자별 호출 속도 제한 (0103 consume_rate_limits) — EF 공용
//
// 제한 장치 자체가 고장(DB 오류)이면 통과시킨다 — 이건 비용 방어 장치라서,
//   고장 때문에 모든 사용자의 글쓰기·업로드가 멈추는 쪽이 더 나쁘다. (검수 자체는 그대로 진행된다.)
//
// @ts-nocheck — Deno globals

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

export const RATE_LIMITED_MESSAGE = '너무 빠르게 올리고 있어요. 잠시 후 다시 시도해주세요.';

export async function consumeRateLimit(
  userId: string, bucket: string, perMinute: number, perDay: number,
): Promise<boolean> {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data, error } = await admin.rpc('consume_rate_limits', {
    p_user: userId, p_bucket: bucket, p_per_minute: perMinute, p_per_day: perDay,
  });
  if (error) {
    console.error('[rateLimit] consume failed', bucket, error.message);
    return true;
  }
  return data !== false;
}
