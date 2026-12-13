// 🚀 flush-notifications — 조용 알림 4원칙의 cron 처리기
//
// 호출:
//   - Supabase Dashboard > Database > Cron Jobs 에서 매 1분 호출
//   - 또는 외부 cron (e.g. cron-job.org) 으로 https://{project}.functions.supabase.co/flush-notifications 호출
//
// 4원칙:
//   1. 묶음 + 지연 — cheer_batch / log_like_batch 은 scheduled_for 가 1시간 미래.
//      이 시간이 되면 같은 (user_id, kind) 그룹을 한 건으로 합쳐 발송 (글이 달라도 한 건).
//   2. 즉시 — chat / comment / log_comment 은 scheduled_for = now(). 즉시 처리.
//   3. 조용한 시간 (22-6시, **받는 사람의 기준 시간대** users.timezone/0077) —
//      그 시간에 fall 한 알림은 그 사람의 아침 6시로 미룬다. 해외 거주자도 현지 밤에만 조용하다.
//   4. 일별 상한 — 묶음 알림(응원·좋아요)만, 받는 사람 현지 하루 DAILY_CAP 건. 초과는 푸시만 생략(벨엔 보임).
//      (P1-8 보정: 그룹화된 묶음은 N건이라도 발송 1건으로 카운트 — DB count_capped_sent(0099) 가 집계)
//
// 규모 대비 (0099, 2026-12-12):
//   - 선점(claim/lease): claim_pending_notifications 가 보낼 행에 claimed_at 을 찍고 가져간다
//     (for update skip locked → 겹친 실행이 같은 행을 못 집음 = 이중 발송 방지).
//     실행이 죽어 sent_at 이 안 찍힌 행은 5분 뒤 다시 집힌다. 한 실행 안에서 BATCH 씩 반복(시간 예산 내).
//   - 일시적 발송 실패(네트워크·타임아웃·429·5xx)는 선점을 풀어 다음 실행에 재시도. 죽은 토큰(DeviceNotRegistered)은 삭제.
//   - 활성 멤버 50명 초과 방은 인증·기록·대화 알림 자체가 만들어지지 않는다(DB 트리거 is_crowd_room 에서 처리).
//   - 보관: 보낸 지 60일 지난 알림은 매 실행 끝에 prune_notification_queue 로 지운다.
//
// 인증 (P1-7 보강):
//   FLUSH_NOTIFICATIONS_SECRET 환경 변수와 Authorization 헤더 (Bearer ...) 일치 필수.
//   미일치 시 401. cron 호출 시 헤더에 동일 secret 포함시키도록 대시보드에서 설정.
//
// ⚠️ 배포는 반드시 --no-verify-jwt 로:
//     supabase functions deploy flush-notifications --no-verify-jwt --project-ref <ref>
//   게이트웨이 JWT 검증을 끄고 위 "자체 secret 인증"을 쓴다. 이 플래그를 빠뜨리면
//   cron(net.http_post)이 보내는 secret-Bearer 가 게이트웨이에서 JWT 형식 아님(401)으로 막혀
//   함수가 한 번도 안 돌고 → 푸시 전부 안 나감(알림함만 살아남음). (2026-06-13~15 실장애)
//
// 환경변수 (supabase secrets):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  (자동 주입)
//   FLUSH_NOTIFICATIONS_SECRET              (수동 설정 필요)

// @ts-nocheck — Deno 글로벌

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const EPN_ENDPOINT = 'https://exp.host/--/api/v2/push/send';
const DEFAULT_TIMEZONE = 'Asia/Seoul';   // users.timezone 이 없거나 이상하면 이걸로 (0077 기본값과 동일)
const QUIET_START_HOUR = 22;             // 이 시각부터
const QUIET_END_HOUR = 6;                // 이 시각까지가 조용한 시간 (받는 사람 현지 기준)
const DAILY_CAP = 20;   // 묶음 알림(응원·좋아요) 1일 푸시 천장 (2026-06-20: 5→20 상향)
// 🚀 하루 상한은 "묶음(응원·좋아요)" 알림에만 적용한다.
//   댓글·대화·인증·기록 등 즉시 사회적 알림은 상한 면제 → 낮에도 항상 즉시 푸시.
//   (구버전은 모든 kind 를 상한에 넣어, 새벽 6시 백로그 flush 가 그날 상한 5건을 다 먹으면
//    낮에 생긴 알림이 전부 "내일 6시"로 밀리는 굶김 루프가 있었음. 2026-06-20 수정)
const CAPPED_KINDS = new Set(['cheer_batch', 'log_like_batch']);

const BATCH = 500;                 // 한 번에 선점할 알림 수
const TIME_BUDGET_MS = 40_000;     // 이만큼 지나면 다음 배치를 안 집는다 — 매 1분 cron 이 겹치지 않게
const ID_CHUNK = 100;              // .in(...) 한 번에 넣는 id 수 — id 목록이 URL 에 실려 길이 한도를 넘지 않게
const CAP_RPC_CHUNK = 500;         // count_capped_sent 한 번에 넣는 수신자 수 — 응답 1,000행 상한 아래로
const EPN_CHUNK = 100;             // EPN 한 번에 100개 권장
const EPN_CONCURRENCY = 4;         // EPN 요청 동시 개수
const EPN_TIMEOUT_MS = 10_000;     // EPN 요청 하나가 이보다 오래 걸리면 끊고 재시도 대상으로

Deno.serve(async (req) => {
  // 🚀 P1-7: Authorization 검증 — secret 미일치 시 401
  const expected = Deno.env.get('FLUSH_NOTIFICATIONS_SECRET');
  if (!expected) {
    console.error('[flush] FLUSH_NOTIFICATIONS_SECRET not configured');
    return new Response(JSON.stringify({ error: 'server misconfigured' }), { status: 500 });
  }
  const authHeader = req.headers.get('authorization') ?? '';
  const presented = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (presented !== expected) {
    return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // 🚀 0043: 도전 기간 50% 지난 누구나 방의 "모집 자동 마감" 안내를 큐에 1회 적재.
  //   마감 동작 자체는 날짜 파생이라 cron 불필요하지만, 개설자 안내 알림만 여기서 발생시킨다.
  //   (scheduled_for=now() 로 들어가 아래 일반 발송 플로우가 같은 실행에서 이어서 처리)
  const { error: acErr } = await supabase.rpc('notify_recruit_autoclose');
  if (acErr) console.error('[flush] autoclose notify failed', acErr);

  // 조용시간은 전역이 아니라 **받는 사람마다** 다르다 — processBatch 에서 수신자 시간대로 판정한다.
  // (구버전은 KST 22-6 을 전역으로 봐서, 런던 사용자는 현지 낮 알림이 통째로 보류됐다 밤에 몰려 왔다)

  // 1. 보낼 차례가 된 알림을 BATCH 씩 선점 → 처리. 다 비우거나 시간 예산을 넘기면 멈춘다.
  const startedMs = Date.now();
  const totals = { processed: 0, sent: 0, quiet_rescheduled: 0, batches: 0 };
  let claimFailed = false;
  while (true) {
    const { data: claimed, error: cErr } = await supabase.rpc('claim_pending_notifications', { p_limit: BATCH });
    if (cErr) {
      console.error('[flush] claim failed', cErr);
      claimFailed = true;
      break;
    }
    const pending = claimed ?? [];
    if (pending.length === 0) break;
    totals.batches += 1;

    const result = await processBatch(supabase, pending);
    totals.processed += result.processed;
    totals.sent += result.sent;
    totals.quiet_rescheduled += result.quietRescheduled;

    if (result.stop) break;                                     // 조회 실패·일시적 발송 실패 → 다음 실행에 맡긴다
    if (pending.length < BATCH) break;                          // 더 보낼 게 없다
    if (Date.now() - startedMs > TIME_BUDGET_MS) break;         // 다음 cron 과 겹치지 않게
  }

  // 2. 보낸 지 60일 지난 알림 정리 (0099) — 실패해도 이번 실행은 성공으로 둔다
  const { data: pruned, error: prErr } = await supabase.rpc('prune_notification_queue');
  if (prErr) console.error('[flush] prune failed', prErr);

  if (claimFailed && totals.batches === 0) {
    return new Response(JSON.stringify({ error: 'internal_error' }), { status: 500 });
  }
  return new Response(JSON.stringify({ ...totals, pruned: pruned ?? 0 }), { status: 200 });
});

// 🚀 배치 하나 처리: 조용시간 미루기 → 수신자 정보 조회 → 메시지 조립 → EPN 발송 → sent 마킹 / 선점 해제
//   stop=true 면 호출부가 루프를 멈춘다(조회 실패 또는 일시적 발송 실패 — 바로 다시 집어 두드리지 않게).
async function processBatch(supabase, pending: any[]): Promise<{ processed: number; sent: number; quietRescheduled: number; stop: boolean }> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // 1. 수신자별 기준 시간대(0077) 로드 → 지금 그 사람의 밤(22-6시)인 알림만 아침 6시로 미룬다
  const allUserIds = [...new Set(pending.map(p => p.user_id))];
  const tzRes = await selectInChunks(supabase, 'users', 'id, timezone', 'id', allUserIds);
  if (tzRes.error) {
    console.error('[flush] users timezone fetch failed — batch released', tzRes.error);
    await releaseClaims(supabase, pending.map(p => p.id));
    return { processed: 0, sent: 0, quietRescheduled: 0, stop: true };
  }
  const tzByUser = new Map<string, string>();
  for (const u of tzRes.data) tzByUser.set(u.id, u.timezone || DEFAULT_TIMEZONE);

  const quietRows = [];
  const awake = [];
  for (const row of pending) {
    const tz = tzByUser.get(row.user_id) ?? DEFAULT_TIMEZONE;
    if (isQuietHour(nowMs, tz)) quietRows.push(row);
    else awake.push(row);
  }
  // 깨어날 시각도 사람마다 다르다 → 같은 시각끼리 묶어 한 번씩 update.
  // 선점도 함께 푼다(claimed_at=null) — 그 시각이 되면 다시 집히도록.
  if (quietRows.length > 0) {
    const byWakeUp = new Map<string, string[]>();
    for (const row of quietRows) {
      const tz = tzByUser.get(row.user_id) ?? DEFAULT_TIMEZONE;
      const wakeUpIso = new Date(next6amUtcMs(nowMs, tz)).toISOString();
      const ids = byWakeUp.get(wakeUpIso) ?? [];
      ids.push(row.id);
      byWakeUp.set(wakeUpIso, ids);
    }
    for (const [wakeUpIso, ids] of byWakeUp) {
      const { error } = await updateInChunks(supabase, 'notification_queue', { scheduled_for: wakeUpIso, claimed_at: null }, 'id', ids);
      // 실패해도 선점이 5분 뒤 풀려 다시 판정된다(그때도 밤이면 다시 미룸)
      if (error) console.error('[flush] quiet reschedule failed', error);
    }
  }
  if (awake.length === 0) {
    return { processed: 0, sent: 0, quietRescheduled: quietRows.length, stop: false };
  }

  // 2. user 별 prefs / device_tokens / 오늘 상한 소비량 일괄 fetch
  //    🚀 P1-8: 카운팅을 "그룹 단위" 로 — cheer_batch/log_like_batch 같은 묶음은
  //    N row 라도 push 1건. 같은 (user_id, kind, proof_id|log_id) 가 같은 발송이므로
  //    distinct 집계로 보정. 집계는 DB(count_capped_sent, 0099)가 수신자 현지 자정 기준으로 한다.
  const userIds = [...new Set(awake.map(p => p.user_id))];
  const [prefsRes, tokensRes, capRes] = await Promise.all([
    selectInChunks(supabase, 'notification_prefs', '*', 'user_id', userIds),
    selectInChunks(supabase, 'device_tokens', '*', 'user_id', userIds),
    fetchCappedCounts(supabase, userIds, tzByUser, nowMs),
  ]);
  if (prefsRes.error || tokensRes.error || capRes.error) {
    // 끄기 설정·상한을 모르는 채로 보내면 안 된다 → 이 배치는 통째로 다음 실행에
    console.error('[flush] recipient lookup failed — batch released', prefsRes.error ?? tokensRes.error ?? capRes.error);
    await releaseClaims(supabase, awake.map(p => p.id));
    return { processed: 0, sent: 0, quietRescheduled: quietRows.length, stop: true };
  }
  const prefsByUser = new Map<string, any>();
  for (const p of prefsRes.data) prefsByUser.set(p.user_id, p);
  const tokensByUser = new Map<string, string[]>();
  for (const t of tokensRes.data) {
    const arr = tokensByUser.get(t.user_id) ?? [];
    arr.push(t.expo_token);
    tokensByUser.set(t.user_id, arr);
  }
  const sentTodayByUser = capRes.counts;

  // 3. 묶음 / 즉시 분리해 messages 조립
  type EpnMessage = { to: string; title: string; body: string; data?: any; sound?: 'default' | null };
  const messages: EpnMessage[] = [];
  const messageGroupIdx: number[] = [];   // messages[i] 가 속한 발송 그룹 (sendGroups 의 인덱스)
  const sendGroups: string[][] = [];      // 실제로 푸시를 보내는 그룹별 큐 행 id
  const toMarkSent: string[] = [];        // 보낼 것 없이 끝나는 행(끄기·상한·토큰 없음) + 발송 확정 행
  const dailyLeft = new Map<string, number>();
  for (const uid of userIds) {
    dailyLeft.set(uid, Math.max(0, DAILY_CAP - (sentTodayByUser.get(uid) ?? 0)));
  }

  // 묶음 그룹: (user_id, kind) — 같은 실행에서 나가는 응원(또는 좋아요)은 글이 달라도 푸시 한 건.
  //   (구버전은 글마다 따로 보내, 인증 3개에 응원을 받으면 똑같은 문구의 푸시가 3개 연달아 왔다 — 2026-12-13)
  const grouped: Record<string, typeof awake[number][]> = {};
  for (const row of awake) {
    const key = CAPPED_KINDS.has(row.kind)
      ? `${row.user_id}|${row.kind}`
      : row.id;       // 즉시는 그룹 X (개별 처리)
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(row);
  }

  for (const key of Object.keys(grouped)) {
    const rows = grouped[key];
    const head = rows[0];
    const tokens = tokensByUser.get(head.user_id) ?? [];
    const prefs = prefsByUser.get(head.user_id) ?? { chat_enabled: true, comment_enabled: true, cheer_batch_enabled: true };

    // prefs 토글 체크
    const enabled = checkPref(head.kind, prefs);
    if (!enabled) {
      toMarkSent.push(...rows.map(r => r.id));     // 끄기 상태는 sent 로 마킹 (큐에 쌓이지 않게)
      continue;
    }
    // 🚀 일별 상한 — 묶음(응원·좋아요)에만 적용. 즉시 알림(댓글·대화·인증·기록)은 면제 → 낮에도 항상 푸시.
    //   초과 묶음은 더 이상 "내일 6시"로 미루지 않고 푸시만 생략(벨엔 그대로) → 굶김 루프 제거.
    const isCapped = CAPPED_KINDS.has(head.kind);
    if (isCapped && (dailyLeft.get(head.user_id) ?? 0) <= 0) {
      toMarkSent.push(...rows.map(r => r.id));      // 푸시 생략, 알림함엔 계속 보임
      continue;
    }

    // 메시지 조립
    const { title, body } = composeMessage(head.kind, rows);
    if (tokens.length === 0) {
      // device token 없어도 큐는 sent 로 (in-app 만 보임)
      toMarkSent.push(...rows.map(r => r.id));
      continue;
    }
    const groupIdx = sendGroups.length;
    sendGroups.push(rows.map(r => r.id));
    for (const tok of tokens) {
      messages.push({
        to: tok,
        title,
        body,
        sound: null,                                   // 무음 (진동만)
        badge: 1,                                      // 🚀 뱃지 강제 마킹 (홈화면 앱 로고 숫자 표시 활성화)
        data: {
          kind: head.kind,
          challenge_id: head.challenge_id,
          proof_id: head.proof_id,
          log_id: head.log_id,
        },
      });
      messageGroupIdx.push(groupIdx);
    }
    if (isCapped) {
      // 상한 예산은 묶음 알림이 실제 발송될 때만 소비
      const left = dailyLeft.get(head.user_id) ?? 0;
      dailyLeft.set(head.user_id, left - 1);
    }
  }

  // 4. EPN 발송 → 그룹별 결과 판정
  //   그룹의 메시지 중 하나라도 접수(ok)됐거나 영구 실패면 sent 로 마킹(영구 실패를 계속 돌리지 않게).
  //   전부 일시적 실패면 선점을 풀어 다음 실행에 재시도.
  const { outcomes, deadTokens } = await sendToExpo(messages);
  const groupSettled = new Array(sendGroups.length).fill(false);
  let accepted = 0;
  outcomes.forEach((outcome, i) => {
    if (outcome === 'ok') accepted += 1;
    if (outcome !== 'retry') groupSettled[messageGroupIdx[i]] = true;
  });
  const toRelease: string[] = [];
  sendGroups.forEach((ids, g) => {
    if (groupSettled[g]) toMarkSent.push(...ids);
    else toRelease.push(...ids);
  });

  // 5. sent_at 마킹
  if (toMarkSent.length > 0) {
    const { error } = await updateInChunks(supabase, 'notification_queue', { sent_at: nowIso }, 'id', toMarkSent);
    // 실패하면 선점이 5분 뒤 풀려 같은 알림이 한 번 더 나갈 수 있다 — 드문 경우라 감수한다
    if (error) console.error('[flush] mark sent failed', error);
  }
  // 6. 일시적 실패 행은 선점 해제 → 다음 실행이 다시 집는다
  if (toRelease.length > 0) {
    console.error(`[flush] EPN retryable failure — ${toRelease.length} rows released`);
    await releaseClaims(supabase, toRelease);
  }
  // 7. 기기에서 지워진 토큰(DeviceNotRegistered) 정리
  if (deadTokens.length > 0) {
    const { error } = await deleteInChunks(supabase, 'device_tokens', 'expo_token', deadTokens);
    if (error) console.error('[flush] dead token delete failed', error);
  }

  return {
    processed: toMarkSent.length,
    sent: accepted,
    quietRescheduled: quietRows.length,
    // EPN 이 흔들리는 중이면 이번 실행에선 더 두드리지 않는다(풀린 행을 바로 다시 집는 루프 방지)
    stop: toRelease.length > 0,
  };
}

// 🚀 EPN 발송 — 100개씩, 4묶음 동시, 요청당 10초 타임아웃.
//   메시지별 결과: ok(접수) / permanent(4xx — 다시 보내도 안 됨) / retry(네트워크·타임아웃·429·5xx).
//   ※ 2단계 영수증(receipts API) 조회는 하지 않는다 — 범위 밖. 접수(ticket) 단계 오류만 본다.
async function sendToExpo(messages: any[]): Promise<{ outcomes: ('ok' | 'permanent' | 'retry')[]; deadTokens: string[] }> {
  const outcomes: ('ok' | 'permanent' | 'retry')[] = new Array(messages.length).fill('retry');
  const deadTokens = new Set<string>();
  const mark = (idxs: number[], outcome: 'ok' | 'permanent' | 'retry') => { for (const i of idxs) outcomes[i] = outcome; };

  async function sendChunk(idxs: number[]) {
    const body = idxs.map(i => messages[i]);
    let res: Response;
    try {
      res = await fetch(EPN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(EPN_TIMEOUT_MS),
      });
    } catch (e) {
      console.error('[flush] EPN POST failed', e);
      mark(idxs, 'retry');
      return;
    }
    if (res.status === 429 || res.status >= 500) {
      console.error('[flush] EPN retryable status', res.status, await res.text().catch(() => ''));
      mark(idxs, 'retry');
      return;
    }
    if (!res.ok) {
      console.error('[flush] EPN rejected request', res.status, await res.text().catch(() => ''));
      mark(idxs, 'permanent');
      return;
    }
    mark(idxs, 'ok');
    // 접수 응답의 tickets 는 보낸 메시지 순서와 1:1
    let json: any = null;
    try { json = await res.json(); } catch (e) { console.error('[flush] EPN ticket parse failed', e); return; }
    const tickets = Array.isArray(json?.data) ? json.data : [];
    tickets.forEach((ticket: any, k: number) => {
      if (ticket?.status !== 'error') return;
      const msg = body[k];
      if (!msg) return;
      if (ticket.details?.error === 'DeviceNotRegistered') deadTokens.add(msg.to);
      else console.error('[flush] EPN ticket error', ticket.details?.error ?? ticket.message);
    });
  }

  const indexChunks = chunk(messages.map((_, i) => i), EPN_CHUNK);
  for (const wave of chunk(indexChunks, EPN_CONCURRENCY)) {
    await Promise.all(wave.map(sendChunk));
  }
  return { outcomes, deadTokens: [...deadTokens] };
}

// 🚀 수신자별 오늘(현지 자정 이후) 소비한 묶음 알림 그룹 수 — DB 집계(0099). POST 본문이라 URL 길이 무관.
async function fetchCappedCounts(supabase, userIds: string[], tzByUser: Map<string, string>, nowMs: number) {
  const counts = new Map<string, number>();
  for (const part of chunk(userIds, CAP_RPC_CHUNK)) {
    const since = part.map(uid => new Date(startOfLocalDayUtcMs(nowMs, tzByUser.get(uid) ?? DEFAULT_TIMEZONE)).toISOString());
    const { data, error } = await supabase.rpc('count_capped_sent', { p_user_ids: part, p_since: since });
    if (error) return { counts: null, error };
    for (const r of (data ?? [])) counts.set(r.user_id, r.n);
  }
  return { counts, error: null };
}

// ─── id 목록 조회/수정/삭제 — ID_CHUNK 개씩 나눠 보낸다 (id 가 URL 쿼리에 실려 길이 한도가 있다) ─────
async function selectInChunks(supabase, table: string, columns: string, column: string, values: string[]) {
  const rows: any[] = [];
  for (const part of chunk(values, ID_CHUNK)) {
    const { data, error } = await supabase.from(table).select(columns).in(column, part);
    if (error) return { data: null, error };
    rows.push(...(data ?? []));
  }
  return { data: rows, error: null };
}

async function updateInChunks(supabase, table: string, patch: Record<string, unknown>, column: string, values: string[]) {
  for (const part of chunk(values, ID_CHUNK)) {
    const { error } = await supabase.from(table).update(patch).in(column, part);
    if (error) return { error };
  }
  return { error: null };
}

async function deleteInChunks(supabase, table: string, column: string, values: string[]) {
  for (const part of chunk(values, ID_CHUNK)) {
    const { error } = await supabase.from(table).delete().in(column, part);
    if (error) return { error };
  }
  return { error: null };
}

// 선점 해제 — 다음 실행이 다시 집도록. 실패해도 선점은 5분 뒤 자동으로 풀린다.
async function releaseClaims(supabase, ids: string[]) {
  const { error } = await updateInChunks(supabase, 'notification_queue', { claimed_at: null }, 'id', ids);
  if (error) console.error('[flush] release claims failed', error);
}

// ─── helpers ──────────────────────────
function checkPref(kind: string, prefs: any): boolean {
  if (kind === 'chat') return prefs.chat_enabled !== false;
  if (kind === 'comment' || kind === 'log_comment') return prefs.comment_enabled !== false;
  if (kind === 'cheer_batch' || kind === 'log_like_batch') return prefs.cheer_batch_enabled !== false;
  if (kind === 'proof' || kind === 'log') return prefs.proof_log_enabled !== false;   // 0027 토글
  return true;
}

function composeMessage(kind: string, rows: any[]): { title: string; body: string } {
  if (kind === 'creator_notice') {
    return { title: '📢 개설자 공지', body: rows[0].preview ?? '새로운 공지 메시지가 도착했습니다.' };
  }
  // 묶음: 인원은 행 수가 아니라 **사람 수** (한 사람이 응원 2종류를 누르면 2행이지만 1명).
  // "지난 1시간 동안" 은 쓰지 않는다 — 밤에 받은 응원은 아침 6시에 나가므로 사실과 달라진다.
  if (kind === 'cheer_batch') {
    const n = countPeople(rows);
    return { title: 'Do : 하다 💛', body: `동료 ${n}명이 응원해줬어요` };
  }
  if (kind === 'log_like_batch') {
    const n = countPeople(rows);
    return { title: 'Do : 하다 💚', body: `동료 ${n}명이 기록에 좋아요를 눌렀어요` };
  }
  // 즉시
  const head = rows[0];
  if (kind === 'chat')        return { title: '새 대화', body: head.preview ?? '동료가 메시지를 남겼어요' };
  if (kind === 'comment')     return { title: '인증에 댓글', body: head.preview ?? '동료가 댓글을 남겼어요' };
  if (kind === 'log_comment') return { title: '기록에 댓글', body: head.preview ?? '동료가 댓글을 남겼어요' };
  if (kind === 'proof')       return { title: '📸 동료 인증', body: head.preview ?? '동료가 오늘 인증을 남겼어요' };
  if (kind === 'log')         return { title: '🎥 새 기록', body: head.preview ?? '동료가 새 기록을 남겼어요' };
  if (kind === 'recruit_milestone')  return { title: '👥 참가 인원 도달', body: head.preview ?? '참가 인원이 도달했어요' };
  if (kind === 'recruit_autoclosed') return { title: '🔒 모집 자동 마감', body: head.preview ?? '도전 기간 절반이 지나 모집이 마감됐어요' };
  if (kind === 'host_promoted')      return { title: '⭐ 유명인이 되었어요', body: head.preview ?? '1,000명이 함께한 하다를 열었어요' };
  return { title: 'Do : 하다', body: head.preview ?? '' };
}

// 묶음 알림에 참여한 사람 수 — actor_id 가 없는 행(구 데이터)은 각각 한 명으로 센다
function countPeople(rows: any[]): number {
  return new Set(rows.map(r => r.actor_id ?? r.id)).size;
}

// ─── 시간대 계산 (0077) ─────
// Deno 는 완전한 ICU 를 내장하므로 Intl 로 계산한다. 알 수 없는 시간대는 기본값으로 폴백.
// 포매터 생성은 비싸서 시간대별로 한 번만 만들어 둔다(배치당 수천 번 호출됨). 생성에 실패한 시간대는 캐시 안 함.
const dtfByTimezone = new Map<string, Intl.DateTimeFormat>();
function localParts(ms: number, tz: string): { y: number; mo: number; d: number; h: number; mi: number } {
  try {
    let dtf = dtfByTimezone.get(tz);
    if (!dtf) {
      dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hour12: false,
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      });
      dtfByTimezone.set(tz, dtf);
    }
    const p: Record<string, string> = {};
    for (const part of dtf.formatToParts(new Date(ms))) p[part.type] = part.value;
    // 분까지 읽는 이유: 인도(+5:30)처럼 30·45분 오프셋 시간대에서 시(hour)만 보면 오프셋이 어긋난다
    return { y: +p.year, mo: +p.month, d: +p.day, h: (+p.hour) % 24, mi: +p.minute };   // 자정을 24 로 주는 엔진 대비
  } catch {
    if (tz === DEFAULT_TIMEZONE) throw new Error('invalid default timezone');
    return localParts(ms, DEFAULT_TIMEZONE);
  }
}

// 그 시간대의 벽시계 시각(y-mo-d h시)이 가리키는 UTC 시각(ms).
// 오프셋은 시각에 따라 달라지므로(서머타임) 두 번 계산해 수렴시킨다.
function zonedMs(y: number, mo: number, d: number, h: number, tz: string): number {
  const naive = Date.UTC(y, mo - 1, d, h);
  const offsetAt = (ms: number) => {
    const p = localParts(ms, tz);
    return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - Math.floor(ms / 60_000) * 60_000;
  };
  const guess = naive - offsetAt(naive);
  return naive - offsetAt(guess);
}

// 지금이 이 사람의 밤(22시~06시)인가
function isQuietHour(nowMs: number, tz: string): boolean {
  const h = localParts(nowMs, tz).h;
  return h >= QUIET_START_HOUR || h < QUIET_END_HOUR;
}

// 이 사람 기준 다음 아침 6시의 UTC 시각(ms)
function next6amUtcMs(nowMs: number, tz: string): number {
  const { y, mo, d, h } = localParts(nowMs, tz);
  if (h < QUIET_END_HOUR) return zonedMs(y, mo, d, QUIET_END_HOUR, tz);
  const next = new Date(Date.UTC(y, mo - 1, d) + 86_400_000);   // 현지 날짜 +1일
  return zonedMs(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), QUIET_END_HOUR, tz);
}

// 이 사람 기준 오늘 0시의 UTC 시각(ms) — 일별 상한 창
function startOfLocalDayUtcMs(nowMs: number, tz: string): number {
  const { y, mo, d } = localParts(nowMs, tz);
  return zonedMs(y, mo, d, 0, tz);
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}
