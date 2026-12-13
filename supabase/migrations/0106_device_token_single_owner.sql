-- 🚀 0106: 푸시 토큰은 한 번에 한 계정만 — 같은 폰에서 계정을 바꾸면 알림이 두 번 오던 문제 (2026-12-13)
--
-- AS-IS
--   device_tokens 는 (user_id, expo_token) 유니크라, 한 폰의 토큰이 여러 계정에 동시에 등록될 수 있다.
--   로그아웃해도 행이 남아, 같은 폰에서 개인 계정 ↔ 조직 계정을 오가면 두 계정 앞 알림이 모두 그 폰으로 간다.
--   → 두 계정이 같은 방에 있으면 같은 알림이 2개, 내가 올린 글의 알림이 내 폰에 오기도 한다.
--   → 폰을 넘겨받은 다음 사람에게 이전 계정의 알림 내용이 보인다.
--
-- TO-BE
--   register_device_token() — 지금 로그인한 계정으로 토큰을 등록하면서, 같은 토큰의 다른 계정 행을 지운다.
--   남의 행을 지워야 해서(RLS 는 본인 행만 허용) SECURITY DEFINER. 대상 계정은 auth.uid() 에서만 도출한다.
--   로그아웃 시 본인 행 삭제는 기존 tokens_self_delete 정책(0009)으로 클라가 직접 한다.
--
-- 재실행 안전 — create or replace.

begin;

create or replace function public.register_device_token(p_token text, p_platform text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'not_authenticated'; end if;
  if p_token is null or length(p_token) = 0 then return; end if;

  -- 이 폰의 주인은 지금 로그인한 계정 하나뿐
  delete from public.device_tokens
   where expo_token = p_token and user_id <> v_me;

  insert into public.device_tokens (user_id, expo_token, platform, updated_at)
  values (v_me, p_token, p_platform, now())
  on conflict (user_id, expo_token)
  do update set platform = excluded.platform, updated_at = now();
end $$;
alter function public.register_device_token(text, text) owner to postgres;
revoke execute on function public.register_device_token(text, text) from anon, public;
grant execute on function public.register_device_token(text, text) to authenticated;

-- 이미 겹쳐 있는 토큰 정리 — 가장 최근에 쓴 계정 한 곳만 남긴다
delete from public.device_tokens t
 where exists (
   select 1 from public.device_tokens newer
    where newer.expo_token = t.expo_token
      and newer.user_id <> t.user_id
      and (newer.updated_at, newer.id) > (t.updated_at, t.id)
 );

commit;

-- 검증:
--   select expo_token from public.device_tokens group by expo_token having count(distinct user_id) > 1;  → 0행
