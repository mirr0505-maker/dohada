-- 🚀 0100: 합류 트리거·울림 집계 규모 대비 (SCALE_PLAN 6-3·6-4, 2026-12-12)
--
-- 결과(화면에 보이는 값)는 바꾸지 않는다 — 같은 답을 더 적게 읽어서 낸다.
--
-- ① enqueue_recruit_milestone (0064) — 누구나 방 합류마다 활성 멤버 전체를 셌다.
--    100명 안내를 이미 보낸 뒤에도 계속 셌다(1만 명 방이면 합류 1번 = 1만 행).
--    → 100명 안내를 보냈으면 세지 않고 끝낸다. 세더라도 100행까지만 센다.
--    → 덤: 동시에 두 명이 합류해 둘 다 옛 단계(recruit_warn_level)를 읽으면 같은 안내가 두 번 나갔다.
--       단계 갱신을 조건부 update 로 바꿔, 실제로 단계를 올린 쪽만 안내를 넣는다.
-- ② parang_posts (0066) — 30개를 보여 주려고 '울림에 나눈 글 전체'에 반응 수·댓글 수를 셌다.
--    → 인증·기록에서 각각 최근 30개만 먼저 고르고, 그중 최근 30개에만 집계를 붙인다.
--      (+ 나눈 글만 최신순으로 찾는 부분 인덱스)
-- ③ parang_feed (0060) — 완주·기부 갈래가 테이블 전체를 읽고 나서 30개로 잘랐다.
--    → 갈래마다 최근 30개로 먼저 좁힌다. (참조 갈래는 하다별 집계라 그대로 — 1인 1회라 작다)
-- parang_stats 는 0097 인덱스(cheers.user_id·created_at, challenge_references.created_at)로 해결 — 변경 없음.
--
-- 재실행 안전 — create or replace / if not exists. 반환 모양이 같아 기존 권한(0095)이 그대로 유지된다.

begin;

-- ═════════════════════════════════════════════
-- ① 50·100명 안내 트리거
-- ═════════════════════════════════════════════
create or replace function public.enqueue_recruit_milestone()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_kind text; v_creator uuid; v_title text; v_warn smallint; v_count int; v_exempt boolean;
begin
  select kind, creator_id, title, recruit_warn_level, recruit_cap_exempt
    into v_kind, v_creator, v_title, v_warn, v_exempt
    from public.challenges where id = new.challenge_id;
  if v_kind <> 'open' then return new; end if;
  -- 🚀 0064: 면제 방(=키우기로 한 하다)에 "모집을 잠그시겠어요?" 넛지는 모순 → 발송 안 함.
  if v_exempt then return new; end if;
  -- 🚀 0100: 마지막 단계(100명) 안내를 이미 보냈으면 더 셀 이유가 없다
  if v_warn >= 100 then return new; end if;

  -- 활성 멤버 수 (포기 제외) — 🚀 0100: 판정에 필요한 100명까지만 센다 (방 크기와 무관한 비용)
  select count(*) into v_count from (
    select 1 from public.challenge_members
     where challenge_id = new.challenge_id and gave_up_at is null
     limit 100
  ) as active_members;

  if v_count >= 100 then
    -- 🚀 0100: 조건부 갱신 — 동시에 합류한 다른 트랜잭션이 먼저 올렸으면 0행 → 안내 중복 없음
    update public.challenges set recruit_warn_level = 100
     where id = new.challenge_id and recruit_warn_level < 100;
    if found then
      insert into public.notification_queue (user_id, kind, challenge_id, preview, scheduled_for)
        values (v_creator, 'recruit_milestone', new.challenge_id,
          '「' || v_title || '」 100명 참가 도달 — 계속 모집할지, 지금 잠글지 결정해 주세요', now());
    end if;
  elsif v_count >= 50 then
    update public.challenges set recruit_warn_level = 50
     where id = new.challenge_id and recruit_warn_level < 50;
    if found then
      insert into public.notification_queue (user_id, kind, challenge_id, preview, scheduled_for)
        values (v_creator, 'recruit_milestone', new.challenge_id,
          '「' || v_title || '」 50명 참가 도달 — 모집을 잠그시겠어요? (다음은 100명에 한 번 더 알림)', now());
    end if;
  end if;
  return new;
end $$;
alter function public.enqueue_recruit_milestone() owner to postgres;

-- ═════════════════════════════════════════════
-- ② 울림 글 목록 — 최근 30개를 먼저 고르고 그 30개에만 집계
-- ═════════════════════════════════════════════
-- 울림에 나눈 글만, 최신순으로 바로 찾게
create index if not exists idx_proofs_parang_recent
  on public.proofs (created_at desc) where share_to_parang = true and hidden = false;
create index if not exists idx_logs_parang_recent
  on public.logs (created_at desc) where share_to_parang = true and hidden = false;

create or replace function public.parang_posts()
returns table (
  post_type         text,
  post_id           uuid,
  challenge_id      uuid,
  title             text,
  body              text,
  photo_url         text,
  photo_urls        text[],
  author_nickname   text,
  author_avatar     text,
  author_host_tier  text,        -- 🚀 0064: 작성자 사용자 티어 (익명이면 null)
  author_early_tier text,        -- 🚀 0066: 작성자 창립 티어 (익명이면 null)
  reference_count   int,
  courage_count     int,
  comment_count     int,
  mine_couraged     boolean,
  created_at        timestamptz
)
language sql
security definer
stable
set search_path = public
as $$
  with recent as (
    -- 인증·기록 각각 최근 30개 → 합쳐서 최근 30개 (전체 정렬 결과의 상위 30개와 같다)
    select * from (
      (select 'proof'::text as post_type, p.id as post_id, p.created_at
         from public.proofs p
         join public.challenges c on c.id = p.challenge_id
         join public.users u      on u.id = p.user_id
        where p.share_to_parang = true and p.hidden = false
        order by p.created_at desc
        limit 30)
      union all
      (select 'log'::text, l.id, l.created_at
         from public.logs l
         join public.challenges c on c.id = l.challenge_id
         join public.users u      on u.id = l.user_id
        where l.share_to_parang = true and l.hidden = false
        order by l.created_at desc
        limit 30)
    ) both_kinds
    order by created_at desc
    limit 30
  )
  select * from (
    -- 인증(proof) 크로스포스트 — 0066 과 같은 컬럼·같은 익명 규칙
    select
      'proof'::text     as post_type,
      p.id              as post_id,
      p.challenge_id    as challenge_id,
      c.title           as title,
      p.caption         as body,
      p.photo_url       as photo_url,
      case
        when p.photo_urls is not null and array_length(p.photo_urls, 1) > 0 then p.photo_urls
        when p.photo_url is not null then array[p.photo_url]
        else '{}'::text[]
      end               as photo_urls,
      case when p.parang_anon then null else u.nickname   end as author_nickname,
      case when p.parang_anon then null else u.avatar_url end as author_avatar,
      case when p.parang_anon then null else u.host_tier  end as author_host_tier,
      case when p.parang_anon then null else u.early_tier end as author_early_tier,
      c.reference_count as reference_count,
      (select count(*)::int from public.parang_reactions r
         where r.target_type = 'proof' and r.target_id = p.id) as courage_count,
      (select count(*)::int from public.parang_comments cc
         where cc.target_type = 'proof' and cc.target_id = p.id and cc.hidden = false) as comment_count,
      exists (select 1 from public.parang_reactions r
         where r.target_type = 'proof' and r.target_id = p.id
           and r.user_id = auth.uid()) as mine_couraged,
      p.created_at      as created_at
    from recent rc
    join public.proofs p     on rc.post_type = 'proof' and p.id = rc.post_id
    join public.challenges c on c.id = p.challenge_id
    join public.users u      on u.id = p.user_id

    union all

    -- 기록(log) 크로스포스트
    select
      'log'::text,
      l.id,
      l.challenge_id,
      c.title,
      l.content,
      l.photo_url,
      case
        when l.photo_urls is not null and array_length(l.photo_urls, 1) > 0 then l.photo_urls
        when l.photo_url is not null then array[l.photo_url]
        else '{}'::text[]
      end,
      case when l.parang_anon then null else u.nickname   end,
      case when l.parang_anon then null else u.avatar_url end,
      case when l.parang_anon then null else u.host_tier  end,
      case when l.parang_anon then null else u.early_tier end,
      c.reference_count,
      (select count(*)::int from public.parang_reactions r
         where r.target_type = 'log' and r.target_id = l.id),
      (select count(*)::int from public.parang_comments cc
         where cc.target_type = 'log' and cc.target_id = l.id and cc.hidden = false),
      exists (select 1 from public.parang_reactions r
         where r.target_type = 'log' and r.target_id = l.id
           and r.user_id = auth.uid()),
      l.created_at
    from recent rc
    join public.logs l       on rc.post_type = 'log' and l.id = rc.post_id
    join public.challenges c on c.id = l.challenge_id
    join public.users u      on u.id = l.user_id
  ) posts
  order by created_at desc;
$$;
alter function public.parang_posts() owner to postgres;

-- ═════════════════════════════════════════════
-- ③ 울림 이벤트 피드 — 완주·기부 갈래를 먼저 30개로
-- ═════════════════════════════════════════════
create or replace function public.parang_feed()
returns table (
  event_type   text,
  challenge_id uuid,
  title        text,
  count        int,
  amount       bigint,
  created_at   timestamptz
)
language sql
security definer
stable
set search_path = public
as $$
  select * from (
    -- reference(번짐): 따라하기된 source 하다별 최근 참조 시각 + 누적 참조수 (0060 그대로)
    --   challenge_references 는 SELECT 정책이 없어 DEFINER 로만 읽힘 → 신원 안 새고 익명 유지.
    select
      'reference'::text        as event_type,
      c.id                     as challenge_id,
      c.title                  as title,
      c.reference_count        as count,
      null::bigint             as amount,
      max(cr.created_at)       as created_at
    from public.challenge_references cr
    join public.challenges c on c.id = cr.source_challenge_id
    group by c.id, c.title, c.reference_count

    union all

    -- completion(완주): 공개 완주 이야기 — 🚀 0100: 최근 30개만 (공개 최신순 인덱스 사용)
    (select
      'completion'::text       as event_type,
      cs.challenge_id          as challenge_id,
      c.title                  as title,
      null::int                as count,
      null::bigint             as amount,
      cs.created_at            as created_at
    from public.completion_stories cs
    join public.challenges c on c.id = cs.challenge_id
    where cs.visibility = 'public'
    order by cs.created_at desc
    limit 30)

    union all

    -- donation(기부 전환): 익명 — 🚀 0100: 최근 30개만
    (select
      'donation'::text         as event_type,
      null::uuid               as challenge_id,
      null::text               as title,
      null::int                as count,
      g.amount::bigint         as amount,
      g.created_at             as created_at
    from public.gift_orders g
    where g.status = 'donated'
    order by g.created_at desc
    limit 30)
  ) feed
  order by created_at desc
  limit 30;
$$;
alter function public.parang_feed() owner to postgres;

commit;
