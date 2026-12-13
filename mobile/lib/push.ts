// 🚀 Expo Push Token 등록 + 알림 설정 prefs
// EPN (Expo Push Service) 사용 → APNs 인증서 셋업 불필요.
// 첫 로그인 시 호출 → device_tokens 에 upsert + notification_prefs row ensure.
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { supabase, isSupabaseConfigured } from './supabase';
import { ensurePermission } from './notifications';

export type NotificationPrefs = {
  chat_enabled: boolean;
  comment_enabled: boolean;
  cheer_batch_enabled: boolean;
  proof_log_enabled: boolean;   // 동료 인증·기록 업로드 알림 (0027)
  daily_enabled: boolean;
};

// 🚀 알림 kind → 챌린지방 딥링크 (헤더 알림함 행 탭 시 사용)
//   대화·공지 → 대화 탭 / 기록·기록 댓글·좋아요 → 기록 탭 / 인증·인증 댓글·응원 → 인증 탭
//   proofId/logId 가 있으면 해당 카드로 스크롤 포커스, 댓글 알림은 댓글 시트까지 자동 오픈
export function notificationRoute(
  kind: string | undefined,
  challengeId: string | null,
  target?: { proofId?: string | null; logId?: string | null; giftOrderId?: string | null },
): string {
  // ☕ 응원 한잔 — 수령/상세 화면으로 직행 (주문 ID 없으면 방 인증 탭 폴백)
  if (kind === 'gift' || kind === 'gift_received' || kind === 'gift_donated' || kind === 'gift_refund') {
    if (target?.giftOrderId) return `/gift/${target.giftOrderId}`;
    return challengeId ? `/room/${challengeId}?tab=proof` : '/(tabs)/home';
  }
  // 🚀 0081: 하다에 매이지 않는 알림(운영자가 사람을 직접 승격한 경우 등)은 challengeId 가 없다.
  //   아래 분기가 전부 `/room/${challengeId}` 를 만들어 /room/null 로 깨지므로 여기서 한 번에 막는다.
  if (!challengeId) return '/(tabs)/home';
  if (kind === 'chat' || kind === 'creator_notice') return `/room/${challengeId}?tab=chat`;
  // 🚀 0043: 모집 임계 넛지·자동마감 안내 → 현황 탭 (개설자 모집 잠금 토글이 있는 곳)
  if (kind === 'recruit_milestone' || kind === 'recruit_autoclosed') return `/room/${challengeId}?tab=status`;
  // 🚀 0064: 유명인 승격 안내 → 승격을 만든 그 하다의 현황 탭
  // 🚀 0074: 무대 지정 안내 → 주최자 배지가 보이는 그 하다의 현황 탭
  // 🚀 0081: 하다 없이(운영자 직접 지정) 승격되면 challengeId 가 없다 → 방 대신 홈으로 (/room/null 방지)
  if (kind === 'host_promoted' || kind === 'host_assigned') {
    return challengeId ? `/room/${challengeId}?tab=status` : '/(tabs)/home';
  }
  if (kind === 'log' || kind === 'log_comment' || kind === 'log_like_batch') {
    if (!target?.logId) return `/room/${challengeId}?tab=log`;
    return `/room/${challengeId}?tab=log&logId=${target.logId}${kind === 'log_comment' ? '&comments=1' : ''}`;
  }
  // proof · comment · cheer_batch
  if (!target?.proofId) return `/room/${challengeId}?tab=proof`;
  return `/room/${challengeId}?tab=proof&proofId=${target.proofId}${kind === 'comment' ? '&comments=1' : ''}`;
}

// 이 기기에 등록해 둔 토큰 — 로그아웃 때 지울 행을 찾는 데 쓴다
let registeredToken: string | null = null;

// 디바이스의 Expo Push Token 을 받아 device_tokens 에 등록
export async function registerExpoPushToken(userId: string): Promise<void> {
  if (!isSupabaseConfigured) return;
  if (Platform.OS === 'web') return;       // 웹은 EPN 미지원

  const granted = await ensurePermission();
  if (!granted) return;

  const projectId =
    (Constants.expoConfig?.extra as any)?.eas?.projectId
    ?? (Constants as any).easConfig?.projectId;
  if (!projectId) {
    console.warn('[push] projectId 없음 — Expo Push Token 등록 불가');
    return;
  }

  try {
    const res = await Notifications.getExpoPushTokenAsync({ projectId });
    const token = res?.data;
    if (!token) return;

    registeredToken = token;

    // 🚀 0106: 같은 폰 토큰이 다른 계정에 남아 있으면 지우고 등록한다 (한 폰 = 한 계정).
    //   안 그러면 계정을 바꿔 쓴 폰에 두 계정의 알림이 모두 와서 같은 알림이 두 번 뜬다.
    const { error } = await supabase.rpc('register_device_token', {
      p_token: token,
      p_platform: Platform.OS,
    });
    if (error) {
      // 0106 미적용 환경 대비 — 기존 방식으로라도 등록해 푸시가 끊기지 않게
      await supabase.from('device_tokens').upsert(
        {
          user_id: userId,
          expo_token: token,
          platform: Platform.OS,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,expo_token' },
      );
    }
  } catch (e) {
    console.warn('[push] 토큰 등록 실패', e);
  }
}

// 🚀 로그아웃 직전 호출 — 이 기기의 토큰을 내 계정에서 뗀다 (로그아웃한 폰에 알림이 계속 오지 않게).
//   세션이 살아 있을 때 불러야 한다(본인 행만 지울 수 있는 RLS). 실패해도 로그아웃은 막지 않는다.
export async function unregisterExpoPushToken(): Promise<void> {
  if (!isSupabaseConfigured || !registeredToken) return;
  try {
    await supabase.from('device_tokens').delete().eq('expo_token', registeredToken);
  } catch (e) {
    console.warn('[push] 토큰 해제 실패', e);
  }
  registeredToken = null;
}

// notification_prefs row 가 없으면 default(true) 로 생성
export async function ensureNotificationPrefs(userId: string): Promise<void> {
  if (!isSupabaseConfigured) return;
  await supabase
    .from('notification_prefs')
    .upsert(
      { user_id: userId },
      { onConflict: 'user_id', ignoreDuplicates: true },
    );
}

export async function fetchNotificationPrefs(userId: string): Promise<NotificationPrefs> {
  const { data, error } = await supabase
    .from('notification_prefs')
    .select('chat_enabled, comment_enabled, cheer_batch_enabled, proof_log_enabled, daily_enabled')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return {
    chat_enabled:        data?.chat_enabled        ?? true,
    comment_enabled:     data?.comment_enabled     ?? true,
    cheer_batch_enabled: data?.cheer_batch_enabled ?? true,
    proof_log_enabled:   data?.proof_log_enabled   ?? true,
    daily_enabled:       data?.daily_enabled       ?? true,
  };
}

export async function updateNotificationPrefs(
  userId: string,
  patch: Partial<NotificationPrefs>,
): Promise<void> {
  const { error } = await supabase
    .from('notification_prefs')
    .upsert(
      { user_id: userId, ...patch, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
  if (error) throw error;
}
