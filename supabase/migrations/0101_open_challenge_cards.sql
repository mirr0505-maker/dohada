-- 0101_open_challenge_cards.sql
-- 🚀 규모 대비 6-2: 광장 "지금 합류할 수 있는 하다" 목록을 카드 요약 RPC 하나로.
--
-- AS-IS: fetchOpenChallenges 가 누구나(open) 방 50개를 가져오면서 방마다
--   challenge_members(전원) + challenge_votes(전원) 를 통째로 임베드 → 클라에서 세기.
--   멤버 1,000명 방이 몇 개만 있어도 광장 한 번 열 때 수만 행이 내려온다.
-- TO-BE: 서버에서 센 숫자(인원·평가 4종·내 평가·내가 참여 중인지)만 카드당 한 줄로.
--
-- 기존 동작과 같게 유지하는 것:
--   ① 대상 = kind='open' + 종료(gave_up_at) 아님 + (로그인했으면) 내가 개설한 방 제외, 최신순 50개
--      — 모집 마감(isRecruiting)·이미 참여 중 제외는 지금처럼 클라에서 거른다(판정 단일 소스 = stats.ts)
--   ② 개설자 닉네임은 지금 RLS(users_self_read = 본인 또는 같은 하다 동료)가 보여주던 경우에만.
--      나머지는 null → 클라가 '도전자' 폴백 (기존과 동일)
--   ③ 인원 = 활성 멤버 중 조직 주최자(role='host') 제외 (방 화면 memberCount 와 같은 기준)
--   ④ 평가: 누구나 방은 votes_open_read(0007) 로 원래 누구나 읽을 수 있어 집계 노출에 새 권한 없음
-- 무대 RPC(stage_challenges, 0090)와 같은 모양(setof jsonb). 50행 상한이라 max rows 무관.
-- 재실행 안전 — create or replace.

create or replace function public.open_challenge_cards(p_limit int default 50)
returns setof jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', c.id, 'creator_id', c.creator_id, 'title', c.title, 'description', c.description,
    'intro_image_url', c.intro_image_url, 'kind', c.kind,
    'start_date', c.start_date, 'end_date', c.end_date, 'created_at', c.created_at,
    'host_tier', c.host_tier, 'host_label', c.host_label,
    'recruit_locked', c.recruit_locked, 'recruit_cap_exempt', c.recruit_cap_exempt, 'gave_up_at', c.gave_up_at,
    'creator_nickname', case when public.shares_challenge_with(c.creator_id)
                             then (select u.nickname from public.users u where u.id = c.creator_id) end,
    'category', case when cat.id is null then null
                  else jsonb_build_object('emoji', cat.emoji, 'name', cat.name, 'is_impact', cat.is_impact) end,
    'subcategory', case when sub.id is null then null else jsonb_build_object('name', sub.name) end,
    'member_count', (select count(*) from public.challenge_members m
                      where m.challenge_id = c.id and m.gave_up_at is null and m.role <> 'host'),
    'is_joined', exists (select 1 from public.challenge_members m
                          where m.challenge_id = c.id and m.user_id = auth.uid() and m.gave_up_at is null),
    'votes', coalesce((select jsonb_object_agg(v.vote_type, v.n)
                         from (select vote_type, count(*) as n from public.challenge_votes
                                where challenge_id = c.id group by vote_type) v), '{}'::jsonb),
    'my_votes', coalesce((select jsonb_agg(vote_type) from public.challenge_votes
                           where challenge_id = c.id and user_id = auth.uid()), '[]'::jsonb)
  )
  from public.challenges c
  left join public.categories cat on cat.id = c.category_id
  left join public.subcategories sub on sub.id = c.subcategory_id
  where c.kind = 'open'
    and c.gave_up_at is null
    and (auth.uid() is null or c.creator_id <> auth.uid())
  order by c.created_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 50);
$$;

revoke execute on function public.open_challenge_cards(int) from anon, public;
grant execute on function public.open_challenge_cards(int) to authenticated;
