-- 0108_open_light_titles.sql
-- 🚀 누구나 불빛 눌러서 보기 — 불빛 지도에서 "누구나(open)" 불빛만 눌러 제목을 보고 합류 미리보기로 간다
--
--   ① browse_open_lights() — 지도에 켜진 누구나 하다의 id·제목·동네·불빛 크기.
--      왜 누구나만: 누구나 하다는 원래 광장 「지금 합류할 수 있는 하다」에 제목·안내문이 공개된 하다라
--      불빛에 제목을 붙여도 새로 드러나는 것이 없다. 나홀로·응원받기·다함께는 지금처럼 id·제목을 내려주지 않는다
--      (browse_lights() 의 개수 집계만 — 불빛이 어느 하다인지 알 수 없게 익명 유지).
--   ② 필터·불빛 크기 계산은 browse_lights()(0107) 와 완전히 같다 + c.kind = 'open'.
--      같아야 지도의 누구나 불빛 개수(집계)와 이 목록이 맞물려 불빛마다 제목을 붙일 수 있다.
--   ③ 최신순 500개 상한 — PostgREST 1,000행 잘림 회피. 넘치는 오래된 불빛은 그냥 못 누르는 불빛으로 남는다.
--   ④ 인원 수 자체는 내려주지 않고 단계(size_step)만 — browse_lights 와 같은 원칙.
--
-- 재실행 안전 — create or replace.

begin;

create or replace function public.browse_open_lights()
returns table (id uuid, title text, region_code text, size_step int)
language sql security definer stable set search_path = public as $$
  select
    c.id,
    c.title,
    c.region_code,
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
  where c.kind = 'open'
    and c.browse_visible = true
    and c.gave_up_at is null
    and c.region_code is not null
    -- 진행 중만 (browse_lights 와 같은 KST 거친 필터)
    and c.end_date >= (now() at time zone 'Asia/Seoul')::date
    -- 미성년 가드(부분): browse_lights 와 같다 — 본인인증으로 만 19세 미만이 확정된 개설자 제외.
    and not exists (
      select 1 from public.user_verifications uv
       where uv.user_id = c.creator_id
         and uv.birth_date > ((now() at time zone 'Asia/Seoul')::date - interval '19 years')::date
    )
  order by c.created_at desc                         -- 최신순 고정 (인원·인기순 금지)
  limit 500;
$$;
alter function public.browse_open_lights() owner to postgres;
revoke execute on function public.browse_open_lights() from anon, public;
grant execute on function public.browse_open_lights() to authenticated;

commit;

-- PostgREST 가 새 함수를 바로 보도록 스키마 캐시 새로고침
notify pgrst, 'reload schema';

-- 검증:
--   1) select has_function_privilege('anon', 'public.browse_open_lights()', 'execute');           → false
--      select has_function_privilege('authenticated', 'public.browse_open_lights()', 'execute');  → true
--   2) select * from public.browse_open_lights();  → kind='open' 이고 불빛 켠 진행 중 하다만, 최신순
--   3) 개수 대조 — 두 결과가 같아야 한다(500개 이하일 때):
--      select region_code, size_step, count(*) from public.browse_open_lights() group by 1, 2 order by 1, 2;
--      select region_code, size_step, light_count from public.browse_lights() where kind = 'open' order by 1, 2;
