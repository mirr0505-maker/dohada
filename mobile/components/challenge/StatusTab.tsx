// 🚀 챌린지방 - 현황 탭 (멤버별 인증률 + 연속)
// v4: 카드 = 아바타 + 닉네임 + 연속 일수 + 인증률 % + 진행률 바. 본인 강조.
import React, { useMemo } from 'react';
import { View, Text, FlatList, StyleSheet, Image, Pressable } from 'react-native';
import { User, Heart, Globe, Handshake, Calendar, Lock, Users, BarChart3, Check, Flame, Landmark, HeartHandshake, type LucideIcon } from 'lucide-react-native';
import { colors, fontFamily, fontSize, fontWeight, radius, shadow } from '@/lib/tokens';
import { computeStreak, goalStatus, memberPassedDays, isRecruiting, recruitCloseAtMs } from '@/lib/stats';
import type { MemberPause, ProofLike } from '@/lib/stats';   // 🚀 0078: 잠시 멈춤 구간 (멤버별) · 0098: 판정용 인증 모양
import { RosterSection } from './RosterSection';   // 🚀 §10.4: 주최자 성공·완주 명단
import { BrowseSettingsCard } from './BrowseSettingsCard';   // 🚀 0107: 하다 구경·불빛 설정
import { displayTitle, formatWon } from '@/lib/format';
import { HostBadge } from '@/components/HostBadge';
import { HostMark, HostAvatarRing } from '@/components/HostMark';
import type { DbChallenge, MemberWithToday } from '@/lib/types';

// 🚀 방 타입 배지 — 둘러보기 KIND_BADGE 와 동일한 아이콘 언어 (User/Heart/Globe/Handshake)
const KIND_INFO: Record<string, { Icon: LucideIcon; label: string }> = {
  solo:    { Icon: User,      label: '나혼자' },
  cheered: { Icon: Heart,     label: '응원받기' },
  open:    { Icon: Globe,     label: '누구나' },
  closed:  { Icon: Handshake, label: '다함께' },
};

function KindBadge({ kind }: { kind: string }) {
  const info = KIND_INFO[kind] ?? KIND_INFO.closed;
  return (
    <View style={styles.infoKindTag}>
      <info.Icon size={12} color={colors.accent} strokeWidth={2} />
      <Text style={styles.infoKindTagText}>{info.label}</Text>
    </View>
  );
}

type Props = {
  challenge: DbChallenge;
  members: MemberWithToday[];
  proofs: ProofLike[];   // 🚀 0098: 판정용 전체 목록(피드 페이지 아님) — 멤버별 연속·진행 계산
  myUserId: string | undefined;
  pauses?: MemberPause[];    // 🚀 0078: 이 방의 멈춤 구간 전체 — 멤버별 분모에서 멈춘 만큼 빼준다 (없으면 종전 동작)
  completerCount?: number;   // 🚀 0075: 이 하다의 완주자 수 (완주 매칭 기부 약정이 있을 때만 표시) — db.ts 가 계산
  betSlot?: React.ReactNode;   // 🎯 나와의 내기 카드 (도전자 본인에게만, 부모가 구성) — 없으면 미노출
  pledgeSlot?: React.ReactNode;   // 💛 다짐 카드 (무현금 사회적 스테이크, 멤버 본인 — 부모가 구성)
  onRecruitLock?: (locked: boolean) => void;   // 🚀 0043: 개설자 모집 잠금/해제 (누구나 방 전용)
  onBrowseSettingsChanged?: () => void;   // 🚀 0107: 하다 구경·불빛 설정을 바꾼 뒤 방 데이터 새로고침
};

export function StatusTab({ challenge, members, proofs, myUserId, pauses = [], completerCount = 0, betSlot, pledgeSlot, onRecruitLock, onBrowseSettingsChanged }: Props) {

  // 🚀 0043: 누구나 방 모집 상태 — 모집 중 / 수동 잠금 / 기간 50% 자동 마감.
  // "모집 마감" 은 신규 합류만 막음(종료 아님). 잠금 토글은 개설자 본인만, 다시 열기는 50% 경과 전까지만.
  const isOpenKind = challenge.kind === 'open';
  const isCreator = myUserId != null && myUserId === challenge.creator_id;
  const recruiting = isRecruiting(challenge);
  const manualLocked = !!challenge.recruit_locked;
  const beforeMidpoint = Date.now() < recruitCloseAtMs(challenge.start_date, challenge.end_date);
  // 🚀 0074: 조직 하다는 캡(기간 50% 자동 마감) 면제 → 잠금을 언제든 다시 열 수 있다(DB set_recruit_lock 과 동일 기준).
  const canReopen = beforeMidpoint || challenge.host_tier === 'org';

  // 멤버별 통계 (인증 / 목표)
  // 🚀 0078: 분자·분모를 stats.goalStatus 단일 소스에 맡긴다 —
  //   합류일 기준 비례(v2.8) + **그 멤버의 멈춤 인정일** + 성공 임계(success_threshold)가 한 번에 반영된다.
  //   count 유형도 같은 함수가 분자(총 인증 수)·분모(목표 개수×임계)를 낸다.
  const rows = useMemo(() => {
    const isCount = challenge.goal_type === 'count';
    const isCheered = challenge.kind === 'cheered';
    return members.map(m => {
      // 🚀 cheered(응원받기) = 도전자(개설자)만 도전 — 응원 동료는 인증 주체가 아님.
      // 인증률(0%)로 표시하면 '실패하는 도전자'처럼 보이므로 '응원 중' 으로 구분.
      const isCheerer = isCheered && m.id !== challenge.creator_id;
      // 🚀 0069: 조직 하다 주최자 — 방을 열었을 뿐 도전자가 아님. 응원자와 같은 이유로 인증률에서 분리.
      const isHost = m.role === 'host';
      const myProofs = proofs.filter(p => p.user_id === m.id);
      const myPauses = pauses.filter(p => p.user_id === m.id);
      const streak = computeStreak(myProofs);
      const todayChecked = m.today_checked;
      // 분자 = 인정 인증 수 (goalStatus 단일 소스 — local_date 기준 + 멈춤일 제외)
      const { current } = goalStatus(challenge, myProofs, m.joined_at, myPauses);
      if (isCount) {
        // 🚀 0041: count 유형 — 분모는 목표 개수(고정). 일일 의무가 없어 '경과일' 개념이 없다.
        const target = challenge.target_count ?? 0;
        const rate = Math.min(100, Math.round((current / Math.max(1, target)) * 100));
        return { member: m, isCheerer, isHost, isCount: true, uniqDays: current, myDays: target, rate, streak, todayChecked };
      }
      // 🚀 분모 = '지금까지 지나간 날'(멈춤 인정일 제외). 전체 목표가 아니다 —
      //   전체를 분모로 두면 100일 하다 15일째에 모두가 15% 로 보여 방이 죽어 보인다(비교 압박·조용한 SNS).
      //   성공 임계는 종료 시 성공 판정에서만 쓰고, 진행바는 '얼마나 지키고 있나'를 뜻한다.
      const myDays = memberPassedDays(challenge, m.joined_at, myPauses);
      const rate = Math.min(100, Math.round((current / Math.max(1, myDays)) * 100));
      return { member: m, isCheerer, isHost, isCount: false, uniqDays: current, myDays, rate, streak, todayChecked };
    });
  }, [members, proofs, pauses, challenge]);

  // 시간의 흐름 정렬 — 가입 순 (members 가 이미 joined_at asc).
  // 본인만 맨 위로 옮김. 인증률 desc 정렬 X (비교 압박 회피, v3.5 조용한 SNS).
  const sorted = useMemo(() => {
    // 🚀 0069: 조직 하다 주최자는 도전자 명단이 아니라 그 위에 따로 선다 — 아래 정렬은 도전자끼리만.
    const host = rows.find(r => r.isHost);
    const challengers = rows.filter(r => !r.isHost);
    const ordered = (() => {
      // 🚀 cheered(응원받기) = 도전자(개설자)가 방의 주인공 → 최상단 고정, 그 다음 본인(응원자), 나머지.
      if (challenge.kind === 'cheered') {
        const creator = challengers.find(r => r.member.id === challenge.creator_id);
        const me = (myUserId && myUserId !== challenge.creator_id) ? challengers.find(r => r.member.id === myUserId) : undefined;
        const rest = challengers.filter(r => r.member.id !== challenge.creator_id && r.member.id !== myUserId);
        return [...(creator ? [creator] : []), ...(me ? [me] : []), ...rest];
      }
      const me = challengers.find(r => r.member.id === myUserId);
      if (me) {
        const rest = challengers.filter(r => r.member.id !== myUserId);
        return [me, ...rest];
      }
      return challengers;
    })();
    return [...(host ? [host] : []), ...ordered];
  }, [rows, myUserId, challenge]);

  // 🚀 §10.4: 조직·모임 주최자(role='host')에게만 성공·완주 명단 — 사은품 대상 확인용
  const viewerIsHost = !!myUserId && members.some(m => m.id === myUserId && m.role === 'host');

  return (
    <FlatList
      data={sorted}
      keyExtractor={r => r.member.id}
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <>
        {viewerIsHost && <RosterSection challenge={challenge} members={members} proofs={proofs} pauses={pauses} />}
        {betSlot}
        {pledgeSlot}
        <View style={styles.infoCard}>
          <View style={styles.infoCardHeader}>
            <KindBadge kind={challenge.kind} />
            <View style={styles.infoPeriodRow}>
              <Calendar size={12} color={colors.faint} strokeWidth={1.8} />
              <Text style={styles.infoPeriod}>
                {formatDate(challenge.start_date)} ~ {formatDate(challenge.end_date)}
              </Text>
            </View>
          </View>
          <Text style={styles.infoTitle}>{displayTitle(challenge.title)}</Text>
          {/* 🚀 0058: 명사·조직이 연 하다면 주최자 정체(신뢰 표식) — canonical 위치 */}
          <HostBadge hostTier={challenge.host_tier} hostLabel={challenge.host_label} />
          {/* 🚀 0075: 완주 매칭 기부 — 조직이 "완주자 1명당 N원" 을 약정한 하다. 앱은 약정과 완주 수를 표시만 한다.
              ⚠️ 카피의 주어는 주최자다 — 앱의 보증이 아니고(표시광고법), 송금도 조직이 오프라인으로 직접 한다.
              org 강등 시 자동으로 사라지도록 host_tier 도 함께 본다 (0075: 강등은 컬럼을 지우지 않는다). */}
          {challenge.host_tier === 'org' && challenge.sponsor_amount_per_completer ? (
            <View style={styles.sponsorCard}>
              <View style={styles.sponsorHeader}>
                <HeartHandshake size={13} color={colors.doneInk} strokeWidth={1.8} />
                <Text style={styles.sponsorLabel}>완주 매칭 기부</Text>
              </View>
              <Text style={styles.sponsorText}>
                {/* '에서' = 기관 주격 — 표시명 받침 유무와 무관하게 자연스럽다 ('환경부에서'·'유니세프에서') */}
                {challenge.host_label?.trim() ? `「${challenge.host_label.trim()}」에서 ` : '주최자가 '}
                완주자 1명당 {formatWon(challenge.sponsor_amount_per_completer)}을{' '}
                {challenge.sponsor_beneficiary?.trim() ? `「${challenge.sponsor_beneficiary.trim()}」에 ` : ''}
                기부하기로 했어요
              </Text>
              <Text style={styles.sponsorProgress}>
                지금까지 {completerCount}명 완주 · {formatWon(challenge.sponsor_amount_per_completer * completerCount)}
              </Text>
              <Text style={styles.sponsorNote}>주최자가 약속한 내용이에요 · 하다가 대신 전달하지 않아요</Text>
            </View>
          ) : null}
          {/* 🚀 안내문 (나홀로 제외) — 합류 전 미리보기와 동일한 소개를 방 안에서도 보존 */}
          {challenge.intro_image_url ? (
            <Image source={{ uri: challenge.intro_image_url }} style={styles.infoIntroImage} resizeMode="cover" />
          ) : null}
          {challenge.description && challenge.description.trim() !== '' ? (
            <View style={styles.infoMessageWrap}>
              <Text style={styles.infoMessageLabel}>안내문</Text>
              <Text style={styles.infoMessageText}>{challenge.description}</Text>
            </View>
          ) : null}
          {challenge.invitation_message && challenge.invitation_message.trim() !== '' ? (
            <View style={styles.infoMessageWrap}>
              <Text style={styles.infoMessageLabel}>초대 편지글</Text>
              <Text style={styles.infoMessageText}>{challenge.invitation_message}</Text>
            </View>
          ) : null}
        </View>

        {/* 🚀 0043: 누구나 방 모집 상태 + 개설자 잠금 토글 (open 전용) */}
        {isOpenKind && (
          <View style={styles.recruitCard}>
            <View style={{ flex: 1 }}>
              <View style={styles.recruitStateRow}>
                {recruiting
                  ? <Users size={15} color={colors.done} strokeWidth={1.8} />
                  : <Lock size={15} color={colors.sub} strokeWidth={1.8} />}
                <Text style={styles.recruitState}>
                  {recruiting
                    ? '모집 중'
                    : manualLocked
                      ? '모집 잠금'
                      : '모집 마감 (기간 절반 경과)'}
                </Text>
              </View>
              <Text style={styles.recruitDesc}>
                {recruiting
                  ? '누구나 합류할 수 있어요'
                  : '새 합류를 받지 않고 지금 멤버끼리 진행해요'}
              </Text>
            </View>
            {isCreator && recruiting && (
              <Pressable style={styles.recruitBtn} onPress={() => onRecruitLock?.(true)} hitSlop={6}>
                <Text style={styles.recruitBtnText}>모집 잠그기</Text>
              </Pressable>
            )}
            {isCreator && manualLocked && canReopen && (
              <Pressable style={[styles.recruitBtn, styles.recruitBtnReopen]} onPress={() => onRecruitLock?.(false)} hitSlop={6}>
                <Text style={[styles.recruitBtnText, styles.recruitBtnReopenText]}>다시 열기</Text>
              </Pressable>
            )}
            {isCreator && !recruiting && !canReopen && (
              <Text style={styles.recruitFixed}>기간 절반{'\n'}경과로 고정</Text>
            )}
          </View>
        )}
        {/* 🚀 0107: 하다 구경·불빛 설정 (개설자 전용, 포기 전 — 조건은 카드 안에서) */}
        <BrowseSettingsCard challenge={challenge} myUserId={myUserId} onChanged={onBrowseSettingsChanged} />
        </>
      }
      renderItem={({ item }) => (
        <StatusCard
          row={item}
          isMine={item.member.id === myUserId}
        />
      )}
      ListEmptyComponent={
        <View style={styles.empty}>
          <BarChart3 size={48} color={colors.faint} strokeWidth={1.5} />
          <Text style={styles.emptyText}>아직 멤버가 없어요.</Text>
        </View>
      }
    />
  );
}

function formatDate(dateStr: string): string {
  if (!dateStr) return '';
  return dateStr.replace(/-/g, '.');
}

function StatusCard({
  row, isMine,
}: {
  row: { member: MemberWithToday; isCheerer: boolean; isHost: boolean; isCount: boolean; uniqDays: number; myDays: number; rate: number; streak: number; todayChecked: boolean };
  isMine: boolean;
}) {
  const { member, isCheerer, isHost, isCount, uniqDays, myDays, rate, streak, todayChecked } = row;
  const gaveUp = !!member.gave_up_at;
  return (
    <View style={[styles.card, isMine && styles.cardMine, gaveUp && styles.cardGaveUp]}>
      <View style={styles.avatarWrap}>
        <HostAvatarRing hostTier={member.host_tier} earlyTier={member.early_tier} size={48}>
          {member.avatar_url ? (
            <Image source={{ uri: member.avatar_url }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, styles.avatarFallback]}>
              <Text style={{ fontSize: 18 }}>{member.nickname?.slice(0, 1) || '🐰'}</Text>
            </View>
          )}
        </HostAvatarRing>
        {todayChecked && !gaveUp && !isHost && (
          <View style={styles.checkBadge}>
            <Check size={11} color={colors.surface} strokeWidth={3} />
          </View>
        )}
      </View>

      <View style={{ flex: 1, gap: 4 }}>
        <View style={styles.row}>
          <Text style={styles.name} numberOfLines={1}>
            {member.nickname}{isMine ? ' (나)' : ''}
          </Text>
          <HostMark hostTier={member.host_tier} />
          {gaveUp ? (
            <Text style={styles.gaveUpTag}>포기</Text>
          ) : isHost ? (
            <View style={styles.hostTag}>
              <Landmark size={11} color={colors.doneInk} strokeWidth={2} />
              <Text style={styles.hostTagText}>주최</Text>
            </View>
          ) : isCheerer ? (
            <View style={styles.cheererTag}>
              <Heart size={11} color={colors.accent700} strokeWidth={2} />
              <Text style={styles.cheererTagText}>응원</Text>
            </View>
          ) : !isCount && streak > 0 ? (
            <View style={styles.streakWrap}>
              <Flame size={13} color={colors.accent} strokeWidth={2} />
              <Text style={styles.streak}>{streak}</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.subtext}>
          {gaveUp
            ? '그만뒀어요'
            : isHost
              ? '이 하다를 열고 지켜보고 있어요'
              : isCheerer
              ? '응원으로 함께하고 있어요'
              : isCount
                ? `${uniqDays}/${myDays}개 달성`
                : `${uniqDays}/${myDays}일${isMine && !todayChecked ? '  · 오늘 인증 전' : ''}`}
        </Text>
        {/* 응원 동료·주최자는 인증률 바 없음 — 도전 주체가 아니므로 (비교 압박·실패 표시 회피) */}
        {!gaveUp && !isCheerer && !isHost && (
          <View style={styles.track}>
            <View
              style={[
                styles.fill,
                { width: `${rate}%`, backgroundColor: isMine ? colors.accent : colors.done },
              ]}
            />
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, gap: 10 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: 14,
    ...shadow.sm,
  },
  cardMine: {
    borderWidth: 2,
    borderColor: colors.accent,
    backgroundColor: colors.accent50,
  },
  cardGaveUp: {
    opacity: 0.5,
    backgroundColor: colors.primary50,
  },
  gaveUpTag: {
    fontSize: fontSize.xs,
    color: colors.primary500,
    fontFamily: fontFamily.medium,
    fontWeight: fontWeight.medium,
    paddingHorizontal: 8,
    paddingVertical: 2,
    backgroundColor: colors.primary100,
    borderRadius: radius.pill,
  },
  // 🚀 0064: 크기를 아바타(48) 로 못 박지 않는다 — 금빛 링이 붙으면 56 이 되고, 인증 배지는 그 바깥 모서리에 붙어야 한다
  avatarWrap: { position: 'relative' },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary50 },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  checkBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.done,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.surface,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: {
    flex: 1,
    fontSize: fontSize.base,
    color: colors.primary,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
  },
  streakWrap: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  streak: {
    fontSize: fontSize.sm,
    color: colors.accent,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
  },
  cheererTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 2,
    backgroundColor: colors.accent50,
    borderRadius: radius.pill,
  },
  cheererTagText: {
    fontSize: fontSize.xs,
    color: colors.accent700,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
  },
  // 🚀 0069: 주최 태그 — HostBadge(org) 와 같은 sage 톤 (기관=차분한 색, 도전자 accent 와 구분)
  hostTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 2,
    backgroundColor: colors.tintSage,
    borderRadius: radius.pill,
  },
  hostTagText: {
    fontSize: fontSize.xs,
    color: colors.doneInk,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
  },
  subtext: {
    fontSize: fontSize.xs,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
  },
  track: {
    height: 6,
    backgroundColor: colors.primary100,
    borderRadius: 3,
    overflow: 'hidden',
  },
  fill: { height: 6, borderRadius: 3 },
  empty: { paddingVertical: 64, alignItems: 'center', gap: 12 },
  emptyText: {
    fontSize: fontSize.base, color: colors.primary500,
    fontFamily: fontFamily.regular, textAlign: 'center',
  },
  infoCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: 16,
    marginBottom: 16,
    gap: 10,
    ...shadow.sm,
  },
  recruitCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: 14,
    marginBottom: 16,
    ...shadow.sm,
  },
  recruitStateRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  recruitState: {
    fontSize: fontSize.base,
    color: colors.primary,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
  },
  recruitDesc: {
    fontSize: fontSize.xs,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
    marginTop: 2,
  },
  recruitBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
  },
  recruitBtnText: {
    fontSize: fontSize.sm,
    color: colors.surface,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
  },
  recruitBtnReopen: {
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.accent,
  },
  recruitBtnReopenText: {
    color: colors.accent,
  },
  recruitFixed: {
    fontSize: fontSize.xs,
    color: colors.primary300,
    fontFamily: fontFamily.medium,
    textAlign: 'center',
  },
  infoCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  infoKindTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: colors.accent50,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  infoKindTagText: {
    fontSize: fontSize.xs,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
    color: colors.accent,
  },
  infoPeriodRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  infoPeriod: {
    fontSize: fontSize.xs,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
  },
  infoTitle: {
    fontSize: fontSize.lg,
    color: colors.primary,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
    lineHeight: 24,
  },
  infoIntroImage: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radius.lg,
    backgroundColor: colors.primary100,
    marginTop: 6,
  },
  // 🚀 0075: 매칭 기부 카드 — HostBadge(org)·주최 태그와 같은 sage 톤 (기관=차분한 색). 광고 배너처럼 튀지 않게.
  sponsorCard: {
    marginTop: 6,
    padding: 12,
    backgroundColor: colors.tintSage,
    borderRadius: radius.lg,
    gap: 4,
  },
  sponsorHeader: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  sponsorLabel: {
    fontSize: fontSize.xs,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
    color: colors.doneInk,
  },
  sponsorText: {
    fontSize: fontSize.sm,
    color: colors.primary,
    fontFamily: fontFamily.regular,
    lineHeight: 20,
  },
  sponsorProgress: {
    fontSize: fontSize.sm,
    color: colors.doneInk,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
  },
  sponsorNote: {
    fontSize: fontSize.xs,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
  },
  infoMessageWrap: {
    marginTop: 6,
    padding: 10,
    backgroundColor: colors.primary50,
    borderRadius: radius.lg,
    borderLeftWidth: 3,
    borderLeftColor: colors.accent,
  },
  infoMessageLabel: {
    fontSize: fontSize.xs,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
    color: colors.primary,
    marginBottom: 4,
  },
  infoMessageText: {
    fontSize: fontSize.sm,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
    lineHeight: 18,
  },
});
