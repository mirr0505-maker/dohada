-- 0107_light_map.sql
-- 🚀 불빛 지도 — 광장 「하다 구경」에 "어느 동네에서 하다가 켜져 있나"를 불빛으로 보여 준다
--
--   ① 내 동네(user_home_regions) — 사용자당 시군구 하나. 본인만 읽고 쓴다.
--      users 컬럼으로 넣지 않는 이유: users 행은 같은 방 동료가 읽을 수 있고,
--      RLS 는 행만 고르지 컬럼은 못 가린다(0068~0070 교훈) → 동네가 동료에게 새어 나간다. 그래서 본인 전용 테이블.
--   ② challenges.region_code — 개설자가 "내 동네에 불빛 켜기"를 켠 순간의 내 동네 코드 스냅샷. 끄면 null. 기본 null(꺼짐).
--      나중에 내 동네를 바꿔도 이미 켠 하다의 불빛은 옮겨지지 않는다(켤 때 동의한 동네에만 머문다).
--   ③ 지역 코드 = 행정구역 표준 코드 앞 5자리(시도 2 + 시군구 3, 예 '11440'). 형식 검사는 숫자 5자리만.
--   ④ browse_lights() — 지도용 집계. 진행 중인 하다만, (동네·종류·불빛 크기)별 개수. 인원 수 자체는 내려주지 않는다.
--   ⑤ browse_challenges — 지역 접두 필터(p_region_prefix) + 반환에 region_code 추가.
--      본문은 운영 정의(pg_get_functiondef 로 확인, 0050 본문과 같음)를 그대로 옮겼다. 끝난 하다 노출(0055 의도)·최신순 고정 유지.
--      구 시그니처 (int) 를 지우지 않으면 오버로드 2개 → PostgREST 가 모호해져 호출이 깨진다 → drop 후 재생성.
--      구버전 앱은 { p_limit } 만 보내는데, 새 인자가 default null 이라 그대로 맞는다.
--   ⑥ set_challenge_light / set_challenge_browse_visible — 개설자 전용 토글.
--      0070 으로 challenges 직접 UPDATE 권한이 회수돼 있어 SECURITY DEFINER RPC 로 연다(set_recruit_lock 과 같은 결).
--   ⑦ 탈퇴(익명화 + ban, 하드삭제 아님)는 cascade 가 안 걸린다 → users.deleted_at 이 찍히는 순간 내 동네 행을 지우는 트리거.
--      delete-account EF 를 고치지 않아도 되고, 배포 순서와 무관하게 동작한다.
--
-- 재실행 안전 — if not exists / create or replace / drop if exists.

begin;

-- ═════════════════════════════════════════════
-- 1. challenges.region_code — 불빛 켠 하다의 동네(스냅샷)
-- ═════════════════════════════════════════════
alter table public.challenges add column if not exists region_code text;

alter table public.challenges drop constraint if exists challenges_region_code_format;
alter table public.challenges add constraint challenges_region_code_format
  check (region_code is null or region_code ~ '^\d{5}$');

-- 불빛 켠 하다만 색인 (대부분 null 이라 부분 인덱스)
create index if not exists idx_challenges_region_code
  on public.challenges (region_code) where region_code is not null;

-- ═════════════════════════════════════════════
-- 2. user_home_regions — 내 동네 (본인 전용)
-- ═════════════════════════════════════════════
create table if not exists public.user_home_regions (
  user_id     uuid primary key references public.users(id) on delete cascade,
  region_code text not null check (region_code ~ '^\d{5}$'),
  updated_at  timestamptz not null default now()
);

alter table public.user_home_regions enable row level security;

drop policy if exists home_regions_self_select on public.user_home_regions;
create policy home_regions_self_select on public.user_home_regions
  for select using (user_id = auth.uid());

drop policy if exists home_regions_self_insert on public.user_home_regions;
create policy home_regions_self_insert on public.user_home_regions
  for insert with check (user_id = auth.uid());

drop policy if exists home_regions_self_update on public.user_home_regions;
create policy home_regions_self_update on public.user_home_regions
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists home_regions_self_delete on public.user_home_regions;
create policy home_regions_self_delete on public.user_home_regions
  for delete using (user_id = auth.uid());

-- 로그인 사용자만 (테이블 생성 시 기본 grant 를 받으므로 anon·public 회수)
revoke all on public.user_home_regions from anon, public;
grant select, insert, update, delete on public.user_home_regions to authenticated;

-- ═════════════════════════════════════════════
-- 3. 탈퇴 시 내 동네 삭제 + 켜 둔 불빛 끄기 — users.deleted_at 이 처음 찍힐 때
-- ═════════════════════════════════════════════
create or replace function public.clear_home_region_on_account_delete()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  delete from public.user_home_regions where user_id = new.id;
  -- 탈퇴한 사람이 켜 둔 불빛도 끈다 — 하다는 남아도(동료 박제 보존) 그 사람의 동네 흔적은 남기지 않는다.
  update public.challenges set region_code = null
   where creator_id = new.id and region_code is not null;
  return new;
end $$;
alter function public.clear_home_region_on_account_delete() owner to postgres;

drop trigger if exists trg_clear_home_region_on_account_delete on public.users;
create trigger trg_clear_home_region_on_account_delete
  after update of deleted_at on public.users
  for each row
  when (new.deleted_at is not null and old.deleted_at is null)
  execute procedure public.clear_home_region_on_account_delete();

-- ═════════════════════════════════════════════
-- 4. browse_lights() — 지도용 불빛 집계
-- ═════════════════════════════════════════════
-- 노출 조건은 browse_challenges 운영 정의와 같다(구경 노출 · 미포기 · 미성년 개설자 제외) + 불빛 켠 하다 + 진행 중.
-- 불빛 크기 5단계 = 함께하는 사람 수(포기 안 한 challenge_members 행 — users 조인 아님, RLS 과소집계 함정 회피):
--   1~9 → 1, 10~99 → 2, 100~999 → 3, 1000~4999 → 4, 5000+ → 5. 인원 수는 내려주지 않고 단계만.
-- 하다 단위가 아니라 (동네·종류·크기)로 묶어 돌려준다 → 최대 229 × 4 × 5 행이라 PostgREST 1,000행 잘림을 피한다.
create or replace function public.browse_lights()
returns table (region_code text, kind text, size_step int, light_count int)
language sql security definer stable set search_path = public as $$
  select lit.region_code, lit.kind, lit.size_step, count(*)::int
  from (
    select
      c.region_code,
      c.kind,
      case
        when member_total.n >= 5000 then 5
        when member_total.n >= 1000 then 4
        when member_total.n >= 100  then 3
        when member_total.n >= 10   then 2
        else 1
      end as size_step
    from public.challenges c
    cross join lateral (
      select count(*) as n
        from public.challenge_members cm
       where cm.challenge_id = c.id and cm.gave_up_at is null
    ) member_total
    where c.browse_visible = true
      and c.gave_up_at is null
      and c.region_code is not null
      -- 진행 중만: 판정(완주·성공)이 아니라 지도 표시용 거친 필터라 KST 날짜로 충분하다.
      and c.end_date >= (now() at time zone 'Asia/Seoul')::date
      -- 미성년 가드(부분): browse_challenges 와 같다 — 본인인증으로 만 19세 미만이 확정된 개설자 제외.
      and not exists (
        select 1 from public.user_verifications uv
         where uv.user_id = c.creator_id
           and uv.birth_date > ((now() at time zone 'Asia/Seoul')::date - interval '19 years')::date
      )
  ) lit
  group by lit.region_code, lit.kind, lit.size_step
  order by lit.region_code, lit.kind, lit.size_step;
$$;
alter function public.browse_lights() owner to postgres;
revoke execute on function public.browse_lights() from anon, public;
grant execute on function public.browse_lights() to authenticated;

-- ═════════════════════════════════════════════
-- 5. browse_challenges — 지역 접두 필터 + region_code 반환
-- ═════════════════════════════════════════════
-- 구 시그니처 제거 (반환 모양이 바뀌어 create or replace 불가 + 오버로드 모호성 방지)
drop function if exists public.browse_challenges(int);

create or replace function public.browse_challenges(p_limit int default 60, p_region_prefix text default null)
returns table (
  id uuid, kind text, title text, description text, intro_image_url text,
  goal_type text, target_count int, frequency text,
  start_date date, end_date date,
  category_id int, category_name text, category_emoji text, category_is_impact boolean,
  reference_count int, created_at timestamptz,
  votes jsonb, my_votes text[],
  region_code text
)
language sql security definer stable set search_path = public as $$
  select
    c.id, c.kind, c.title, c.description,
    case when c.browse_image_visible then c.intro_image_url else null end,
    c.goal_type, c.target_count, c.frequency,
    c.start_date, c.end_date,
    c.category_id, cat.name, cat.emoji, cat.is_impact,
    c.reference_count, c.created_at,
    coalesce((
      select jsonb_object_agg(t.vote_type, t.cnt)
        from (select vote_type, count(*) as cnt
                from public.challenge_votes
               where challenge_id = c.id
               group by vote_type) t
    ), '{}'::jsonb),
    coalesce((
      select array_agg(vote_type)
        from public.challenge_votes
       where challenge_id = c.id and user_id = auth.uid()
    ), '{}'::text[]),
    c.region_code
  from public.challenges c
  left join public.categories cat on cat.id = c.category_id
  where c.browse_visible = true
    and c.gave_up_at is null
    -- 종료된 방(end_date < 오늘)도 노출하는 것이 의도된 스펙 (0055 — 히스토리를 둘러보고 영감을 얻는 라이브러리)
    -- 미성년 가드(부분): 결제 본인인증에서 만 19세 미만으로 '확정된' 개설자만 제외.
    -- 미인증 유저는 연령 미상이라 못 거름 → 실질 미성년 보호는 browse_visible opt-out + 익명화가 담당.
    and not exists (
      select 1 from public.user_verifications uv
       where uv.user_id = c.creator_id
         and uv.birth_date > ((now() at time zone 'Asia/Seoul')::date - interval '19 years')::date
    )
    -- 🚀 지역 필터: 시도 2자리 또는 시군구 5자리 접두. 숫자 2~5자리가 아니면 필터 없음(null 취급).
    and (p_region_prefix is null
         or p_region_prefix !~ '^\d{2,5}$'
         or c.region_code like p_region_prefix || '%')
  order by c.created_at desc                         -- 최신순 고정 (참조수·평가수 desc 정렬 금지 — 줄세우기 방지)
  limit greatest(1, least(p_limit, 100));
$$;
alter function public.browse_challenges(int, text) owner to postgres;
revoke execute on function public.browse_challenges(int, text) from anon, public;
grant execute on function public.browse_challenges(int, text) to authenticated;

comment on function public.browse_challenges(int, text) is
  '익명 하다 구경 라이브러리 (신원 누수 차단). 포기방·만 19세 미만 개설자 방 제외 (종료방은 기획 의도에 따라 포함). '
  'p_region_prefix = 행정구역 코드 접두(시도 2자리/시군구 5자리) 필터.';

-- ═════════════════════════════════════════════
-- 6. set_challenge_light — 개설자가 "내 동네에 불빛 켜기" 토글
-- ═════════════════════════════════════════════
-- on: 지금 내 동네 코드를 하다에 복사(스냅샷)해 돌려준다. 내 동네가 없으면 예외.
-- off: null.
create or replace function public.set_challenge_light(p_challenge_id uuid, p_on boolean)
returns text language plpgsql security definer set search_path = public
as $$
declare v_creator uuid; v_region text;
begin
  select creator_id into v_creator from public.challenges where id = p_challenge_id;
  if v_creator is null then raise exception 'challenge not found'; end if;
  if v_creator <> auth.uid() then raise exception 'not creator' using errcode = '42501'; end if;

  if p_on then
    select region_code into v_region from public.user_home_regions where user_id = auth.uid();
    if v_region is null then raise exception 'no home region'; end if;
  else
    v_region := null;
  end if;

  update public.challenges set region_code = v_region where id = p_challenge_id;
  return v_region;
end $$;
alter function public.set_challenge_light(uuid, boolean) owner to postgres;
revoke execute on function public.set_challenge_light(uuid, boolean) from anon, public;
grant execute on function public.set_challenge_light(uuid, boolean) to authenticated;

-- ═════════════════════════════════════════════
-- 7. set_challenge_browse_visible — 개설자가 구경 노출 켜기/끄기
-- ═════════════════════════════════════════════
create or replace function public.set_challenge_browse_visible(p_challenge_id uuid, p_visible boolean)
returns boolean language plpgsql security definer set search_path = public
as $$
declare v_creator uuid;
begin
  select creator_id into v_creator from public.challenges where id = p_challenge_id;
  if v_creator is null then raise exception 'challenge not found'; end if;
  if v_creator <> auth.uid() then raise exception 'not creator' using errcode = '42501'; end if;

  update public.challenges set browse_visible = p_visible where id = p_challenge_id;
  return p_visible;
end $$;
alter function public.set_challenge_browse_visible(uuid, boolean) owner to postgres;
revoke execute on function public.set_challenge_browse_visible(uuid, boolean) from anon, public;
grant execute on function public.set_challenge_browse_visible(uuid, boolean) to authenticated;

commit;

-- PostgREST 가 새 시그니처를 바로 보도록 스키마 캐시 새로고침
notify pgrst, 'reload schema';

-- 검증:
--   1) select p.oid::regprocedure from pg_proc p where p.proname = 'browse_challenges';
--      → browse_challenges(integer,text) 1행만 (구 (integer) 오버로드 없음)
--   2) select has_function_privilege('anon', 'public.browse_lights()', 'execute');                         → false
--      select has_function_privilege('authenticated', 'public.browse_challenges(int, text)', 'execute');   → true
--      (set_challenge_light(uuid,boolean) · set_challenge_browse_visible(uuid,boolean) 도 같은 결과)
--   3) 앱(authenticated)에서 남의 user_home_regions 조회 → 0행 / 내 행 upsert → 성공
--   4) 내 동네 없이 set_challenge_light(<내 하다>, true) → 'no home region' 예외
--      내 동네 저장 후 → 코드 반환 + challenges.region_code 에 복사. 남의 하다 → 'not creator'(42501)
--   5) select * from public.browse_lights();  → 진행 중 + 불빛 켠 하다만, (동네·종류·크기)별 개수
--   6) 구버전 호출: rpc('browse_challenges', { p_limit: 60 }) → 전과 같은 목록(+ region_code 열)
--      rpc('browse_challenges', { p_region_prefix: '11' }) → 서울 불빛 하다만
--   7) 탈퇴(delete-account) 후 select count(*) from public.user_home_regions where user_id = '<그 id>'; → 0
