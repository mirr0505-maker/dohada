// 🚀 챌린지방 - 박제 탭 (v2.5 — 해냈어요 진입점 추가)
// 진행 중: 안내 카드 + 박제 자산화 4단계 잠금 노출 (가격 "추후 결정")
// 완주 후: 박제 카드 + "완주 이야기 공유" 버튼 → /done/new (해냈어요 작성)
//   결제 흐름 (종이/포토북/굿즈) 은 Phase 2.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Image, Pressable } from 'react-native';
import { router } from 'expo-router';
import { Trophy, Flag, Camera, MessageCircle, Film, FileText, Mail, BookOpen, Shirt, PenLine, type LucideIcon } from 'lucide-react-native';
import { colors, fontFamily, fontSize, fontWeight, radius, shadow } from '@/lib/tokens';
import { computeProgress, didFinishThrough, isSuccess, isFinished } from '@/lib/stats';
import type { ChallengePause, ProofLike } from '@/lib/stats';   // 🚀 0078: 잠시 멈춤 구간 · 0098: 판정용 인증 모양
import { fetchRoomPhotosPage, type RoomPhoto } from '@/lib/db';   // 🚀 0098: 박제 사진 격자 페이지
import { displayTitle } from '@/lib/format';
import { haptic } from '@/lib/haptics';
import { reportError } from '@/lib/sentry';
import type { DbChallenge } from '@/lib/types';

// 박제 자산화 4단계 — 베타 노출용. 가격은 "추후 결정" (책 단계는 베타 보류).
const ARCHIVE_TIERS: { Icon: LucideIcon; label: string; price: string; note: string }[] = [
  { Icon: FileText, label: '디지털 인증서 (PDF)', price: '무료', note: '정식 출시 예정' },
  { Icon: Mail,     label: '종이 인증서 · 우편', price: '추후 결정', note: '인쇄·우편 발송' },
  { Icon: BookOpen, label: '포토북',           price: '추후 결정', note: '30일 분량 사진 모음' },
  { Icon: Shirt,    label: '굿즈 (티셔츠·키링)', price: '추후 결정', note: '완주 기념' },
];

type Props = {
  challenge: DbChallenge;
  proofs: ProofLike[];   // 🚀 0098: 판정용 전체 목록 (피드 페이지 아님) — 완주·성공 판정과 인증샷 수
  totalProofs: number;   // 🚀 0098: 이 방 인증 총수 ("모든 인증 사진 N장")
  totalCheers: number;
  totalLogs: number;
  myUserId: string | undefined;
  subjectJoinedAt?: string | null;   // 완주 판정 주체의 합류 시각 — 늦합류자 비례 완주 (v2.8)
  subjectPauses?: ChallengePause[];  // 🚀 0078: 판정 주체의 멈춤 구간 (없으면 종전 동작 = 멈춤 미반영)
  subjectGaveUpAt?: string | null;   // 🚀 0078: 판정 주체의 포기 시각 — 포기하면 완주가 아니다
  isHost?: boolean;   // 🚀 0069: 조직 하다 주최자 — 도전자가 아니라 완주/성공 판정 대상이 아님
};

export function ArchiveTab({ challenge, proofs, totalProofs, totalCheers, totalLogs, myUserId, subjectJoinedAt = null, subjectPauses = [], subjectGaveUpAt = null, isHost = false }: Props) {
  // 🚀 0078: 박제·"완주 이야기 공유" 자격은 **완주(끝까지 감, didFinishThrough)** 로 가른다.
  //   100일 중 92일을 걸은 사람도 박제하고 이야기를 남길 수 있어야 한다 — 이번 변경의 핵심.
  //   목표 임계 달성(성공, isSuccess)은 별도로 **표시만** 한다 (트로피/깃발·축하 문구).
  //   진행 중       → 박제 안내 placeholder
  //   완주 못한 종료 → 인증 타임라인은 그대로 노출 (회고) + 격려 메시지, 공유 버튼 X
  //   완주          → 박제 카드 + "완주 이야기 공유" 버튼 (성공 여부와 무관)
  // 판정·통계 주체 — cheered 방은 도전 주체가 개설자 1명 (응원자는 인증 의무 없음).
  // 응원자 본인 인증 기준으로 판정하면 항상 미달 톤이 되므로 도전자(개설자) 기준 사용.
  const subjectUserId = challenge.kind === 'cheered' ? challenge.creator_id : myUserId;
  const subjectProofs = useMemo(
    () => proofs.filter(p => p.user_id === subjectUserId),
    [proofs, subjectUserId],
  );
  const finished  = isFinished(challenge);
  // 완주 = 포기 X + 종료일 지남 + 인증 1회 이상 (count 유형은 조기 달성도 완주)
  const finishedThrough = didFinishThrough(challenge, subjectProofs, subjectJoinedAt, subjectGaveUpAt);
  // 성공 = 개설 시 정한 임계 달성 — 축하 톤·트로피 표시용 (박제 자격과 무관)
  const succeeded = isSuccess(challenge, subjectProofs, subjectJoinedAt, subjectPauses);
  const progress  = useMemo(() => computeProgress(challenge), [challenge]);
  const showArchive = finished || finishedThrough;

  // 🚀 0098: 사진 격자는 판정 목록이 아니라 자체 페이지로 — 오래된 순, 스크롤 끝에서 이어 받기.
  //   (판정 목록엔 사진이 없고, 큰 방의 사진 전체를 한 번에 받지 않기 위해)
  const [photos, setPhotos] = useState<RoomPhoto[]>([]);
  const [photosNextAfter, setPhotosNextAfter] = useState<string | null>(null);
  const loadingPhotosRef = useRef(false);
  const loadPhotos = useCallback(async (after?: string) => {
    if (loadingPhotosRef.current) return;
    loadingPhotosRef.current = true;
    try {
      const page = await fetchRoomPhotosPage(challenge.id, { after });
      setPhotos(prev => {
        const base = after ? prev : [];   // 첫 페이지면 새로 시작
        const seen = new Set(base.map(p => p.id));
        return [...base, ...page.photos.filter(p => !seen.has(p.id))];
      });
      setPhotosNextAfter(page.nextAfter);
    } catch (e: any) {
      reportError(e, { where: 'ArchiveTab/fetchRoomPhotosPage', challengeId: challenge.id });
    } finally {
      loadingPhotosRef.current = false;
    }
  }, [challenge.id]);
  useEffect(() => {
    if (showArchive) loadPhotos();
  }, [showArchive, loadPhotos]);

  if (!showArchive) {   // 🚀 0041: count 유형은 조기 달성 시에도 박제 노출 (종료 안 기다림)
    return (
      <FlatList
        data={[]}
        keyExtractor={() => '_'}
        renderItem={() => null}
        contentContainerStyle={{ paddingBottom: 32 }}
        ListHeaderComponent={
          <View style={styles.placeholder}>
            <Trophy size={56} color={colors.gold} strokeWidth={1.6} />
            <Text style={styles.placeholderTitle}>박제는 하다 종료 후</Text>
            <Text style={styles.placeholderDesc}>
              {displayTitle(challenge.title)} 이(가) 끝나면{'\n'}
              여기에 모든 추억이 박제됩니다.
            </Text>
            <View style={styles.previewCard}>
              <Text style={styles.previewLabel}>박제될 항목</Text>
              <View style={{ gap: 8 }}>
                <View style={styles.previewRow}>
                  <Camera size={15} color={colors.sub} strokeWidth={1.8} />
                  <Text style={styles.previewItem}>모든 인증 사진 ({totalProofs}장)</Text>
                </View>
                <View style={styles.previewRow}>
                  <MessageCircle size={15} color={colors.sub} strokeWidth={1.8} />
                  <Text style={styles.previewItem}>동료들의 응원 ({totalCheers}번)</Text>
                </View>
                <View style={styles.previewRow}>
                  <Film size={15} color={colors.sub} strokeWidth={1.8} />
                  <Text style={styles.previewItem}>기록 (Vlog) ({totalLogs}개)</Text>
                </View>
                <View style={styles.previewRow}>
                  <Trophy size={15} color={colors.gold} strokeWidth={1.8} />
                  <Text style={styles.previewItem}>완주 인증 (하다 끝까지 함께한 분들)</Text>
                </View>
              </View>
            </View>
            <ArchiveTiersCard />
          </View>
        }
      />
    );
  }

  // ─── 완주 후 박제 화면 ───
  return (
    <FlatList
      data={photos}
      keyExtractor={p => p.id}
      numColumns={3}
      contentContainerStyle={styles.archiveBody}
      onEndReached={() => { if (photosNextAfter) loadPhotos(photosNextAfter); }}
      onEndReachedThreshold={0.5}
      ListHeaderComponent={
        <View style={styles.hero}>
          {/* 트로피는 완주(끝까지 감) 기준 — 목표에 조금 못 닿아도 끝까지 간 여정은 트로피다 */}
          {finishedThrough
            ? <Trophy size={64} color={colors.gold} strokeWidth={1.5} />
            : <Flag size={64} color={colors.sub} strokeWidth={1.5} />}
          <Text style={styles.heroTitle}>{displayTitle(challenge.title)}</Text>
          <Text style={styles.heroMeta}>
            {challenge.start_date} ~ {challenge.end_date}
          </Text>
          <View style={styles.statsRow}>
            <View style={styles.statItem}>
              <Text style={styles.statNum}>
                {challenge.goal_type === 'count' ? (challenge.target_count ?? 0) : progress.totalDays}
              </Text>
              <Text style={styles.statLabel}>
                {challenge.goal_type === 'count'
                  ? (succeeded ? '개 달성' : '개 목표')
                  : (finishedThrough ? '일 완주' : '일 하다')}
              </Text>
            </View>
            <View style={styles.statItem}>
              <Text style={styles.statNum}>{subjectProofs.length}</Text>
              <Text style={styles.statLabel}>인증샷</Text>
            </View>
            <View style={styles.statItem}>
              <Text style={styles.statNum}>{totalCheers}</Text>
              <Text style={styles.statLabel}>응원</Text>
            </View>
            <View style={styles.statItem}>
              <Text style={styles.statNum}>{totalLogs}</Text>
              <Text style={styles.statLabel}>기록</Text>
            </View>
          </View>

          {finishedThrough ? (
            <>
              {/* 끝까지 갔지만 목표 임계엔 못 닿은 경우 — 정직하게 밝히되 격려 톤 ('실패' 단어 금지) */}
              <Text style={styles.heroMessage}>
                {succeeded
                  ? '그냥, 하다.\n더 나은 나, 더 나은 세상.'
                  : '끝까지 걸었어요.\n목표엔 조금 못 닿았지만, 걸어온 길은 그대로 남아요.'}
              </Text>
              {/* 완주 이야기 작성은 도전 주체만 — cheered 방 응원자·조직 주최자(0069)는 축하 톤만 보고 작성 X */}
              {myUserId === subjectUserId && !isHost && (
                <>
                  <Pressable
                    style={styles.shareBtn}
                    onPress={() => {
                      haptic.tap();
                      router.push(`/done/new?challengeId=${challenge.id}` as any);
                    }}
                  >
                    <PenLine size={16} color={colors.surface} strokeWidth={2} />
                    <Text style={styles.shareBtnText}>완주 이야기 공유하기</Text>
                  </Pressable>
                  <Text style={styles.shareBtnHint}>
                    줄세우기 X · 서로에게 용기를 주는 증언
                  </Text>
                </>
              )}
            </>
          ) : (
            <View style={styles.failBox}>
              <Text style={styles.failTitle}>하다가 종료되었어요</Text>
              {/* 🚀 0069: 주최자는 도전자가 아니라 완주 기준을 적용받지 않는다 — '못 닿았다' 격려는 오판 */}
              <Text style={styles.failDesc}>
                {isHost
                  ? '주최한 하다가 마무리됐어요.\n동료들이 남긴 인증·기록은 그대로 박제됩니다.'
                  : '끝까지 가진 못했지만, 시작한 것 자체가 한 걸음이에요.\n남긴 인증·기록은 그대로 박제됩니다.'}
              </Text>
            </View>
          )}

          <ArchiveTiersCard />

          <Text style={styles.sectionTitle}>인증 타임라인</Text>
        </View>
      }
      renderItem={({ item }) => (
        <View style={styles.thumbWrap}>
          <Image source={{ uri: item.photo_url }} style={styles.thumb} />
        </View>
      )}
      ListEmptyComponent={
        <Text style={styles.emptyText}>저장된 인증 사진이 없어요.</Text>
      }
    />
  );
}

// ─── 박제 자산화 4단계 잠금 노출 (v2.5) ─────────────────
// 가격은 "추후 결정". 베타에 가격 못박지 않음.
function ArchiveTiersCard() {
  return (
    <View style={styles.tiersCard}>
      <Text style={styles.tiersLabel}>완주하면 남길 수 있어요</Text>
      <View style={{ gap: 10, marginTop: 8 }}>
        {ARCHIVE_TIERS.map(t => (
          <View key={t.label} style={styles.tierRow}>
            <View style={styles.tierEmoji}>
              <t.Icon size={22} color={colors.gold} strokeWidth={1.8} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.tierLabel}>{t.label}</Text>
              <Text style={styles.tierNote}>{t.note}</Text>
            </View>
            <Text style={[
              styles.tierPrice,
              t.price === '무료' && { color: colors.accent700 },
            ]}>
              {t.price}
            </Text>
          </View>
        ))}
      </View>
      <Text style={styles.tiersFootnote}>
        디지털 인증서를 제외한 상품은 정식 출시 시점에 가격이 결정돼요.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  placeholder: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: 32,
    alignItems: 'center',
    gap: 12,
  },
  placeholderTitle: {
    fontSize: fontSize.lg,
    color: colors.primary,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
    textAlign: 'center',
  },
  placeholderDesc: {
    fontSize: fontSize.sm,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 8,
  },
  previewCard: {
    marginTop: 16,
    padding: 16,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    width: '100%',
    gap: 8,
    ...shadow.sm,
  },
  previewLabel: {
    fontSize: fontSize.sm,
    color: colors.primary500,
    fontFamily: fontFamily.medium,
    fontWeight: fontWeight.semibold,
    marginBottom: 4,
  },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  previewItem: {
    fontSize: fontSize.sm,
    color: colors.primary,
    fontFamily: fontFamily.regular,
    lineHeight: 20,
  },

  // v2.5 — 4단계 상품 잠금 카드
  tiersCard: {
    marginTop: 16,
    padding: 16,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    width: '100%',
    borderWidth: 1,
    borderColor: colors.accent100,
    ...shadow.sm,
  },
  tiersLabel: {
    fontSize: fontSize.sm,
    color: colors.accent700,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
  },
  tierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  tierEmoji: {
    width: 28,
    alignItems: 'center',
  },
  tierLabel: {
    fontSize: fontSize.sm,
    color: colors.primary,
    fontFamily: fontFamily.medium,
    fontWeight: fontWeight.semibold,
  },
  tierNote: {
    fontSize: fontSize.xs,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
    marginTop: 1,
  },
  tierPrice: {
    fontSize: fontSize.sm,
    color: colors.primary500,
    fontFamily: fontFamily.medium,
    fontWeight: fontWeight.medium,
  },
  tiersFootnote: {
    fontSize: fontSize.xs,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
    marginTop: 12,
    lineHeight: 16,
  },

  // v2.5 — 완주 이야기 공유 버튼 (완주 후)
  shareBtn: {
    marginTop: 16,
    paddingVertical: 14,
    paddingHorizontal: 24,
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...shadow.sm,
  },
  shareBtnText: {
    fontSize: fontSize.base,
    color: colors.surface,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
    letterSpacing: -0.2,
  },
  shareBtnHint: {
    fontSize: fontSize.xs,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
    marginTop: 6,
    textAlign: 'center',
  },

  // 실패 분기 박스 (P-③)
  failBox: {
    marginTop: 16,
    padding: 16,
    backgroundColor: colors.primary50,
    borderRadius: radius.lg,
    width: '100%',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.primary100,
  },
  failTitle: {
    fontSize: fontSize.base,
    color: colors.primary700,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
    marginBottom: 6,
  },
  failDesc: {
    fontSize: fontSize.sm,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
    textAlign: 'center',
    lineHeight: 20,
  },

  // 완주 후
  archiveBody: { paddingBottom: 48 },
  hero: {
    alignItems: 'center',
    padding: 24,
    gap: 8,
  },
  heroTitle: {
    fontSize: fontSize['2xl'],
    color: colors.primary,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
    textAlign: 'center',
  },
  heroMeta: {
    fontSize: fontSize.sm,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
    marginBottom: 12,
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
    paddingVertical: 12,
    paddingHorizontal: 8,
    backgroundColor: colors.accent50,
    borderRadius: radius.lg,
  },
  statItem: { flex: 1, alignItems: 'center' },
  statNum: {
    fontSize: fontSize.xl,
    color: colors.primary,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
  },
  statLabel: {
    fontSize: fontSize.xs,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
    marginTop: 2,
  },
  heroMessage: {
    fontSize: fontSize.base,
    color: colors.accent700,
    fontFamily: fontFamily.medium,
    fontWeight: fontWeight.semibold,
    textAlign: 'center',
    lineHeight: 22,
    marginTop: 16,
  },
  sectionTitle: {
    fontSize: fontSize.base,
    color: colors.primary,
    fontFamily: fontFamily.bold,
    fontWeight: fontWeight.bold,
    alignSelf: 'flex-start',
    marginTop: 16,
    marginBottom: 8,
  },
  thumbWrap: {
    flex: 1 / 3,
    padding: 4,
  },
  thumb: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: radius.md,
    backgroundColor: colors.primary100,
  },
  emptyText: {
    fontSize: fontSize.sm,
    color: colors.primary500,
    fontFamily: fontFamily.regular,
    textAlign: 'center',
    paddingVertical: 32,
  },
});
