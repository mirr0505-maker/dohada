-- 0094_bet_room_adult_gate.sql
-- 🚀 내기 설정된 방(challenges.bet_tier is not null) 합류 = 성인 본인인증(is_adult_verified, 0032) 필수 — DB 에서도 확인
--
-- 왜: 지금까지는 앱(joinChallenge, mobile/lib/invite.ts)만 이 조건을 확인했다.
--     합류 경로 두 곳(직접 insert = members_self_insert / 코드 방 = join_member_only)에 같은 조건을 둔다.
--
--   ① challenge_bet_join_allowed(p_challenge_id) — SECURITY DEFINER 헬퍼
--      ⚠️ RLS 정책 안의 challenges 서브쿼리는 호출자 권한이라, 비멤버가 못 읽는 closed 방에서 조건이 무력해진다
--         (0051→0052 와 같은 이유) → 반드시 헬퍼로.
--   ② members_self_insert — 0089 정의 그대로 + ① 조건 한 줄
--   ③ join_member_only — 0089 본문 그대로 + 코드 확인 뒤 ① 조건 한 줄 ('adult_required' 반환)
--      (create_challenge 는 closed 방에도 bet_tier 를 허용하므로 코드 방에도 내기가 걸릴 수 있다)
--
-- [불변] 내기 없는 방(bet_tier null)의 합류 동작은 바뀌지 않는다. 개설자 본인 등록은 create_challenge(SECURITY DEFINER) 경로라 무영향.
-- 재실행 안전 — create or replace / drop policy if exists.

begin;

-- ═════════════════════════════════════════════
-- ① 헬퍼 — 이 방에 지금 사용자가 합류해도 되는가 (내기 조건만)
-- ═════════════════════════════════════════════
create or replace function public.challenge_bet_join_allowed(p_challenge_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (
    select 1 from public.challenges where id = p_challenge_id and bet_tier is not null
  ) or public.is_adult_verified(auth.uid());
$$;
alter function public.challenge_bet_join_allowed(uuid) owner to postgres;
grant execute on function public.challenge_bet_join_allowed(uuid) to authenticated;

-- ═════════════════════════════════════════════
-- ② members_self_insert — 0089 조건 그대로 + 내기 방 성인 인증
-- ═════════════════════════════════════════════
drop policy if exists members_self_insert on public.challenge_members;
create policy members_self_insert on public.challenge_members
  for insert with check (
    user_id = auth.uid()
    and (
      not exists (select 1 from public.challenges c where c.id = challenge_id and c.kind = 'open')
      or public.is_recruiting(challenge_id)
    )
    and not public.challenge_requires_code(challenge_id)   -- 0089: 코드 방은 join_member_only 로만
    and public.challenge_bet_join_allowed(challenge_id)    -- 🚀 0094: 내기 방은 성인 인증자만
  );

-- ═════════════════════════════════════════════
-- ③ join_member_only — 0089 본문 그대로 + 내기 방 성인 인증
--   반환: 'joined' | 'already_member' | 'wrong_code' | 'ended' | 'locked' | 'gave_up' | 'not_member_only' | 'adult_required'
-- ═════════════════════════════════════════════
create or replace function public.join_member_only(p_challenge_id uuid, p_code text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  c record;
  m record;
begin
  if v_uid is null then raise exception '로그인이 필요해요.' using errcode = '42501'; end if;

  select kind, gave_up_at, end_date, recruit_locked, join_code_hash into c
    from public.challenges where id = p_challenge_id;
  if not found or c.join_code_hash is null then return 'not_member_only'; end if;

  select gave_up_at into m from public.challenge_members where challenge_id = p_challenge_id and user_id = v_uid;
  if found then
    return case when m.gave_up_at is null then 'already_member' else 'gave_up' end;
  end if;

  if c.gave_up_at is not null or c.end_date < (now() at time zone coalesce(public.user_timezone(v_uid), 'Asia/Seoul'))::date then return 'ended'; end if;
  if c.recruit_locked then return 'locked'; end if;
  if extensions.crypt(upper(btrim(coalesce(p_code, ''))), c.join_code_hash) <> c.join_code_hash then return 'wrong_code'; end if;
  if not public.challenge_bet_join_allowed(p_challenge_id) then return 'adult_required'; end if;   -- 🚀 0094

  insert into public.challenge_members (challenge_id, user_id) values (p_challenge_id, v_uid);
  return 'joined';
end $$;
alter function public.join_member_only(uuid, text) owner to postgres;
grant execute on function public.join_member_only(uuid, text) to authenticated;

commit;
