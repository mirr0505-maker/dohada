-- 0102_my_home_cards.sql
-- 🚀 규모 대비 6-1: 홈·내 하다 목록을 방별 카드 요약 RPC 하나로.
--
-- AS-IS: fetchMyChallengesWithDetails / fetchMyChallenges 가 내 방들의
--   오늘 인증(전 멤버) · 멤버 전원+프로필 · 24시간 대화·기록 전부 · 내 인증 전부 를 행 단위로 받아 클라에서 셈.
--   방이 커지면 행이 방 크기만큼 늘고, PostgREST max rows(기본 1,000)에서 조용히 잘려
--   다른 방의 얼굴·연속 일수·진행 수가 틀어진다(운영 최다 사용자 인증 359개 — 곧 닿는다).
-- TO-BE: 내가 활성 멤버인 방마다 jsonb 한 줄. 행 수 = 내 방 수.
--
-- 판정(연속 일수)은 클라 JS 가 그대로 한다 — 여기선 재료(내가 인증한 날짜 목록)만 준다.
-- '오늘' 범위는 사용자 하루 기준선(0077)을 지키려고 클라가 getTodayRange() 로 넘긴다.
--
-- 기존과 일부러 달라진 것 (2026-12-12 결정):
--   ① member_count = 활성 멤버(포기 제외) 중 주최자(role='host') 제외 — 방 화면·광장과 같은 기준.
--      (기존 홈은 포기한 멤버까지 세서 9개 방 숫자가 부풀어 있었다)
--   ② today_check_count = 오늘 인증한 '사람 수'(중복 제거, 활성·비주최자, 숨김 제외).
--      (기존은 인증 글 수라 목표 횟수형 하루 다회 인증 시 분모를 넘을 수 있었다)
-- 재실행 안전 — create or replace.

create or replace function public.my_home_cards(p_today_start timestamptz, p_today_end timestamptz)
returns setof jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', c.id, 'creator_id', c.creator_id, 'title', c.title, 'description', c.description,
    'kind', c.kind, 'start_date', c.start_date, 'end_date', c.end_date, 'created_at', c.created_at,
    'goal_type', c.goal_type, 'target_count', c.target_count, 'reference_count', c.reference_count,
    'host_tier', c.host_tier, 'host_label', c.host_label, 'gave_up_at', c.gave_up_at,
    'my_role', coalesce(me.role, 'member'),
    'category_name', cat.name, 'is_impact', coalesce(cat.is_impact, false),
    'member_count', (select count(*) from public.challenge_members m
                      where m.challenge_id = c.id and m.gave_up_at is null and m.role <> 'host'),
    'today_check_count', (select count(distinct p.user_id) from public.proofs p
                            join public.challenge_members m
                              on m.challenge_id = p.challenge_id and m.user_id = p.user_id
                             and m.gave_up_at is null and m.role <> 'host'
                           where p.challenge_id = c.id and not p.hidden
                             and p.created_at >= p_today_start and p.created_at < p_today_end),
    'is_today_checked', exists (select 1 from public.proofs p
                                 where p.challenge_id = c.id and p.user_id = me.user_id
                                   and p.created_at >= p_today_start and p.created_at < p_today_end),
    'my_proof_count', (select count(*) from public.proofs p
                        where p.challenge_id = c.id and p.user_id = me.user_id),
    'my_cheers_count', (select count(*) from public.cheers ch
                          join public.proofs p on p.id = ch.proof_id
                         where p.challenge_id = c.id and p.user_id = me.user_id),
    -- 인증한 '날'은 작성자 기준 local_date(0077). 혹시 비어 있으면 작성자 시간대로 환산
    'my_dates', coalesce((select jsonb_agg(distinct coalesce(p.local_date,
                                   (p.created_at at time zone public.user_timezone(p.user_id))::date)::text)
                            from public.proofs p
                           where p.challenge_id = c.id and p.user_id = me.user_id), '[]'::jsonb),
    -- 얼굴 줄: 가입 순 앞 5명, 주최자 제외 (시간의 흐름 톤 — 인증률 정렬 금지)
    'top_members', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'nickname', t.nickname,
                                                                 'avatar_url', t.avatar_url) order by t.joined_at, t.id)
                               from (select u.id, u.nickname, u.avatar_url, m.joined_at
                                       from public.challenge_members m
                                       join public.users u on u.id = m.user_id
                                      where m.challenge_id = c.id and m.gave_up_at is null and m.role <> 'host'
                                      order by m.joined_at, u.id
                                      limit 5) t), '[]'::jsonb),
    -- 솔로 방은 나 혼자라 '새 대화·새 기록' 개념이 없다
    'has_new_chat', c.kind <> 'solo' and exists (select 1 from public.chat_messages x
                                                  where x.challenge_id = c.id and x.user_id <> me.user_id
                                                    and x.created_at >= now() - interval '24 hours'),
    'has_new_log', c.kind <> 'solo' and exists (select 1 from public.logs x
                                                 where x.challenge_id = c.id and x.user_id <> me.user_id
                                                   and x.created_at >= now() - interval '24 hours')
  )
  from public.challenge_members me
  join public.challenges c on c.id = me.challenge_id
  left join public.categories cat on cat.id = c.category_id
  where me.user_id = auth.uid() and me.gave_up_at is null
  order by c.created_at desc;
$$;

revoke execute on function public.my_home_cards(timestamptz, timestamptz) from anon, public;
grant execute on function public.my_home_cards(timestamptz, timestamptz) to authenticated;
