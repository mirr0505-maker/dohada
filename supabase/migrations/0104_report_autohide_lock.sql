-- 0104_report_autohide_lock.sql
-- 🚀 규모 대비 8-b: 신고 3건 자동 숨김(0047)이 동시 신고에 걸리지 않던 문제.
--
-- AS-IS: 신고 트리거가 그 대상의 신고 수를 세서 3건 이상이면 숨긴다. 그런데 세 명이 거의 동시에 신고하면
--   각 트랜잭션은 아직 커밋 안 된 다른 신고를 못 봐 1·2건으로 센다 → 3건이 다 들어와도 안 숨겨질 수 있다
--   (문제 글이 퍼질 때 신고가 몰리는 게 보통이라, 안전망이 정확히 필요한 순간에 빠진다).
-- TO-BE: 세기 전에 '그 대상'에만 트랜잭션 잠금(advisory lock)을 건다 → 같은 대상 신고는 한 줄로 서고,
--   잠금을 얻은 뒤의 count 는 앞 신고가 커밋된 뒤라(READ COMMITTED, 문장마다 새 스냅샷) 3번째에서 반드시 숨긴다.
--   다른 대상의 신고끼리는 서로 기다리지 않는다. 잠금은 커밋/롤백 때 자동 해제.
-- 본문은 0047 그대로 + 잠금 한 줄. 트리거(trg_report_autohide)는 그대로 이 함수를 부른다.
-- 재실행 안전 — create or replace.

create or replace function public.apply_report_autohide()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  -- 같은 대상(target_type + target_id) 신고만 직렬화
  perform pg_advisory_xact_lock(hashtextextended('report_autohide:' || new.target_type || ':' || new.target_id::text, 0));

  select count(*) into v_count from public.reports
    where target_type = new.target_type and target_id = new.target_id;
  if v_count >= 3 then
    if    new.target_type = 'proof'       then update public.proofs             set hidden = true where id = new.target_id;
    elsif new.target_type = 'comment'     then update public.comments           set hidden = true where id = new.target_id;
    elsif new.target_type = 'log_comment' then update public.log_comments       set hidden = true where id = new.target_id;
    elsif new.target_type = 'log'         then update public.logs               set hidden = true where id = new.target_id;
    elsif new.target_type = 'story'       then update public.completion_stories set hidden = true where id = new.target_id;
    elsif new.target_type = 'chat'        then update public.chat_messages      set hidden = true where id = new.target_id;
    end if;
  end if;
  return new;
end $$;
alter function public.apply_report_autohide() owner to postgres;
