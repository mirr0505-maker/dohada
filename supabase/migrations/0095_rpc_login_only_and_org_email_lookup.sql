-- 0095_rpc_login_only_and_org_email_lookup.sql
-- 🚀 목록·집계 RPC 는 로그인 사용자만 + 조직 메일 찾기(0088) 다듬기
--
--   ① 목록·집계 RPC 8종 — 실행 권한을 authenticated 로만 둔다.
--      앱에서 이 RPC 들은 전부 로그인 뒤 화면(광장·울림·홈·챌린지방)에서만 부른다.
--      로그인 전에 쓰는 RPC(get_invite_info · find_org_login_email · submit_org_application 등)는 건드리지 않는다.
--      ※ 함수는 생성 시 기본 권한(PUBLIC 실행 + Supabase 기본 grant)을 받으므로 anon·public 둘 다 회수한다.
--
--   ② find_org_login_email — 0088 본문 그대로 + 두 가지
--      · 거절(rejected) 신청은 결과에서 뺀다 → 대기(pending)·승인(approved)만.
--        (거절 건은 다른 조직 번호로 잘못 신청한 경우가 섞일 수 있어, 그 번호의 진짜 조직에게 남의 메일이 보이지 않게.
--         거절된 신청자가 메일을 잊었다면 화면의 "운영팀에 문의"로 안내)
--      · 조회 횟수 제한 — 같은 IP 에서 1시간에 10회까지. 넘으면 한국어 안내 예외(화면이 메시지를 그대로 보여 준다).
--        기록 테이블은 이 함수(SECURITY DEFINER)만 읽고 쓴다 — 정책·권한 없음. 하루 지난 기록은 함수가 지운다.
--      반환 모양(legal_name, masked_email)과 인자는 0088 과 같다.
-- 재실행 안전 — create or replace / if not exists.

begin;

-- ═════════════════════════════════════════════
-- ① 목록·집계 RPC — 로그인 사용자만
-- ═════════════════════════════════════════════
revoke execute on function public.parang_posts() from anon, public;
revoke execute on function public.parang_comments(text, uuid) from anon, public;
revoke execute on function public.parang_feed() from anon, public;
revoke execute on function public.parang_stats() from anon, public;
revoke execute on function public.browse_challenges(int) from anon, public;
revoke execute on function public.stage_challenges() from anon, public;
revoke execute on function public.presence_now() from anon, public;
revoke execute on function public.challenge_donation_stats(uuid) from anon, public;

grant execute on function public.parang_posts() to authenticated;
grant execute on function public.parang_comments(text, uuid) to authenticated;
grant execute on function public.parang_feed() to authenticated;
grant execute on function public.parang_stats() to authenticated;
grant execute on function public.browse_challenges(int) to authenticated;
grant execute on function public.stage_challenges() to authenticated;
grant execute on function public.presence_now() to authenticated;
grant execute on function public.challenge_donation_stats(uuid) to authenticated;

-- ═════════════════════════════════════════════
-- ② 조직 메일 찾기 — 조회 기록 테이블 (함수 전용)
-- ═════════════════════════════════════════════
create table if not exists public.org_email_lookup_attempts (
  ip         text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_org_email_lookup_attempts_ip_time
  on public.org_email_lookup_attempts (ip, created_at);

-- RLS 켜고 정책 없음 + 권한 회수 = 클라 직접 접근 불가
alter table public.org_email_lookup_attempts enable row level security;
revoke all on public.org_email_lookup_attempts from anon, authenticated, public;

-- 1시간에 IP 당 조회 상한
-- (같은 시그니처·반환 모양 유지. 기록을 남겨야 하므로 sql stable → plpgsql volatile 로 바꾼다)
create or replace function public.find_org_login_email(p_registration_no text)
returns table (legal_name text, masked_email text)
language plpgsql volatile security definer set search_path = public as $$
declare
  c_hourly_limit constant int := 10;   -- IP 당 1시간 조회 상한
  v_ip     text;
  v_recent int;
begin
  -- 호출자 IP — 앞단(Cloudflare)이 넣는 cf-connecting-ip 우선(호출자가 바꿀 수 없음),
  -- 없으면 프록시 헤더의 첫 값. 둘 다 없으면 'unknown' 한 묶음으로 센다.
  v_ip := coalesce(
    nullif(btrim(current_setting('request.headers', true)::json->>'cf-connecting-ip'), ''),
    nullif(btrim(split_part(
      coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1)), ''));
  v_ip := coalesce(v_ip, 'unknown');

  -- 하루 지난 기록 정리 (따로 cron 없이 여기서)
  delete from public.org_email_lookup_attempts where created_at < now() - interval '1 day';

  select count(*) into v_recent
    from public.org_email_lookup_attempts a
   where a.ip = v_ip and a.created_at > now() - interval '1 hour';
  if v_recent >= c_hourly_limit then
    raise exception '조회가 많아 잠시 멈췄어요. 1시간 뒤에 다시 시도해 주세요.';
  end if;

  insert into public.org_email_lookup_attempts (ip) values (v_ip);

  return query
  select a.legal_name, public.mask_email(a.contact_email)
    from public.org_applications a
   where length(regexp_replace(coalesce(p_registration_no, ''), '\D', '', 'g')) >= 5   -- 너무 짧은 입력으로 훑기 방지
     and a.status in ('pending', 'approved')                                          -- 거절 건 제외
     and regexp_replace(coalesce(a.registration_no, ''), '\D', '', 'g')
       = regexp_replace(p_registration_no, '\D', '', 'g')
   order by a.created_at asc;
end;
$$;
alter function public.find_org_login_email(text) owner to postgres;
grant execute on function public.find_org_login_email(text) to anon, authenticated;

commit;

-- 검증:
--   1) select has_function_privilege('anon', 'public.parang_posts()', 'execute');            → false (8종 모두)
--      select has_function_privilege('authenticated', 'public.parang_posts()', 'execute');   → true
--   2) select has_function_privilege('anon', 'public.find_org_login_email(text)', 'execute'); → true (로그인 전 화면)
--   3) 거절된 신청의 번호로 find_org_login_email → 0행 / 대기·승인 건은 1행 이상
--   4) 같은 IP 로 11번째 호출 → '조회가 많아 …' 예외. org_email_lookup_attempts 에 10행
--   5) 앱에서 광장·울림·홈 목록이 그대로 뜬다 (로그인 상태)
