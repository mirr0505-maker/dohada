-- 0103_rate_limits.sql
-- 🚀 규모 대비 7단계: 사용자별 호출 속도 제한 (검수 EF · 사진 업로드 주소 발급).
--
-- 왜: 계정 하나가 스크립트로 대화를 도배하면 글마다 Claude 검수가 불려 API 비용이 그대로 새고,
--   다른 사용자의 검수까지 혼잡해진다. 업로드 주소 발급도 무제한이었다.
--
-- 구조: (사용자, 용도) 마다 한 줄. 시간 창이 지나면 그 줄을 리셋 → 테이블이 '사용자 수 × 용도 수' 이상 안 커짐(청소 불필요).
--   분당·하루 두 창을 같이 본다. 한도를 넘은 호출도 카운트는 올라간다(계속 두드리면 계속 막힘).
-- 권한: 테이블·함수 모두 service role 전용(EF 만 호출). 클라는 읽지도 쓰지도 못한다.
-- 한도 숫자는 각 EF 상수에 있다 (2026-12-12 결정: 글 검수 30/600 · 하다 검수 10/50 · 업로드 30/300).
-- 재실행 안전.

create table if not exists public.rate_limit_counters (
  user_id      uuid        not null,
  bucket       text        not null,   -- 예: 'moderate-text:min', 'moderate-text:day'
  window_start timestamptz not null,
  count        int         not null,
  primary key (user_id, bucket)
);
alter table public.rate_limit_counters enable row level security;   -- 정책 없음 = 클라 접근 0
revoke all on public.rate_limit_counters from anon, authenticated, public;

-- 한 창 소비: 창이 지났으면 1로 리셋, 아니면 +1. 소비 후 카운트를 돌려준다.
create or replace function public.consume_rate_window(p_user uuid, p_bucket text, p_window_seconds int)
returns int language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  insert into public.rate_limit_counters as r (user_id, bucket, window_start, count)
  values (p_user, p_bucket, now(), 1)
  on conflict (user_id, bucket) do update set
    count        = case when r.window_start <= now() - make_interval(secs => p_window_seconds) then 1 else r.count + 1 end,
    window_start = case when r.window_start <= now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning count into v_count;
  return v_count;
end $$;

-- 분당·하루 두 창을 함께 소비하고, 둘 다 한도 안이면 true.
create or replace function public.consume_rate_limits(p_user uuid, p_bucket text, p_per_minute int, p_per_day int)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_min int; v_day int;
begin
  v_min := public.consume_rate_window(p_user, p_bucket || ':min', 60);
  v_day := public.consume_rate_window(p_user, p_bucket || ':day', 86400);
  return v_min <= p_per_minute and v_day <= p_per_day;
end $$;

revoke execute on function public.consume_rate_window(uuid, text, int) from anon, authenticated, public;
revoke execute on function public.consume_rate_limits(uuid, text, int, int) from anon, authenticated, public;
grant execute on function public.consume_rate_limits(uuid, text, int, int) to service_role;
