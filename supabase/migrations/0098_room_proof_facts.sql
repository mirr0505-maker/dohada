-- 🚀 0098: 방 판정 재료 집계 — room_proof_facts(challenge_id)
--
-- 왜: 방 화면은 그 방의 인증 **전체**를 받아 성공·완주·다짐·기부 완주자 수를 앱에서 판정했다.
--     PostgREST 는 한 번에 최대 행 수(기본 1,000)까지만 돌려주므로, 누적 인증이 그보다 많은 방은
--     오래된 인증이 잘려 판정 숫자가 틀어졌다. 큰 방은 방을 열 때마다 수천 행을 받기도 했다.
--
-- 무엇: 판정에 필요한 **재료만** 멤버별로 묶어 JSON 한 덩어리로 돌려준다 (행이 1개라 행 수 제한과 무관).
--   user_id         작성자
--   dates           인증한 날(local_date, 작성자 기준 시간대) 중복 제거 목록 'YYYY-MM-DD'
--   proof_count     총 인증 수 (count 형은 하루 여러 번도 각각 센다)
--   last_at         마지막 인증 시각 — '오늘 인증했나' 표시용
--   cheers_received 그 멤버 인증들이 받은 응원 수 — 방 헤더 '함께 만든 변화' 합계용
--
-- 판정 자체는 여기서 하지 않는다 — 단일 진실원천은 mobile/lib/stats.ts (판정 SQL 복제 금지 원칙).
--
-- 권한: 인증 열람 정책(proofs_member_read 0034 + proofs_open_read 0005)과 같은 기준을 함수 첫머리에서 확인한다.
--   = 이 방의 멤버(포기자 포함) 이거나, 누구나(open) 방. 아니면 빈 배열.
--   SECURITY DEFINER 라 RLS 를 행마다 다시 타지 않는다 (큰 방에서 행마다 권한 함수를 부르던 비용 제거).
--   숨김 인증(hidden)은 방 화면에서 빠지던 것과 같게 뺀다. 차단 사용자 제외는 지금처럼 앱이 한다.

create or replace function public.room_proof_facts(p_challenge_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (public.is_viewer_of(p_challenge_id) or public.is_open_challenge(p_challenge_id)) then
    return '[]'::jsonb;
  end if;

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'user_id',         f.user_id,
      'dates',           f.dates,
      'proof_count',     f.proof_count,
      'last_at',         f.last_at,
      'cheers_received', f.cheers_received
    )), '[]'::jsonb)
    from (
      select
        p.user_id,
        array_agg(distinct coalesce(p.local_date, (p.created_at at time zone 'Asia/Seoul')::date)::text) as dates,
        count(*)::int                         as proof_count,
        max(p.created_at)                     as last_at,
        coalesce(sum(c.cnt), 0)::int          as cheers_received
      from public.proofs p
      left join lateral (
        select count(*) as cnt from public.cheers ch where ch.proof_id = p.id
      ) c on true
      where p.challenge_id = p_challenge_id
        and p.hidden = false
      group by p.user_id
    ) f
  );
end;
$$;

alter function public.room_proof_facts(uuid) owner to postgres;

-- 로그인 사용자만 (0095 와 같은 원칙 — 방 화면은 로그인 뒤에만 연다)
revoke execute on function public.room_proof_facts(uuid) from anon, public;
grant execute on function public.room_proof_facts(uuid) to authenticated;
