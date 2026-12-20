// 🚀 불빛 지도 묶음 — 하다 구경 위에 지도 → 4분류 칩 → (내 동네 미설정 시) 안내 카드.
//   지역·숨긴 분류 상태는 아래 구경 목록도 함께 쓰므로 부모(discover)가 들고, 여기는 그리기와 내 동네 고르기만.
import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Alert } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import LightMap from './LightMap';
import LightKindChips from './LightKindChips';
import { RegionPickerSheet } from './RegionPickerSheet';
import { saveMyHomeRegion } from '@/lib/db';
import { reportError } from '@/lib/sentry';
import { haptic } from '@/lib/haptics';
import { colors, fontFamily, fontSize, fontWeight, radius, spacing } from '@/lib/tokens';
import type { BrowseLightGroup, BrowseOpenLight, ChallengeKind } from '@/lib/types';

// "나중에"를 누르면 이 기기에서 안내 카드를 다시 띄우지 않는다 (WhatsNewModal 과 같은 SecureStore 1회성 플래그)
const REGION_NUDGE_DISMISSED_KEY = 'light_region_nudge_dismissed';
const NUDGE_BUTTON_MIN_HEIGHT = 40;   // Android 글자 배율 대응 — 고정 height 대신 minHeight

type Props = {
  lights: BrowseLightGroup[];
  openLights: BrowseOpenLight[];
  onOpenLight: (challengeId: string) => void;
  hiddenKinds: ReadonlySet<ChallengeKind>;
  onToggleKind: (kind: ChallengeKind) => void;
  selectedSidoCode: string | null;
  onSelectSido: (sidoCode: string | null) => void;
  myUserId: string | undefined;
  myRegionCode: string | null | undefined;   // undefined = 아직 모름(조회 전·실패) → 안내 카드 안 띄움
  onMyRegionSaved: (regionCode: string) => void;
};

export function LightMapSection({
  lights, openLights, onOpenLight, hiddenKinds, onToggleKind, selectedSidoCode, onSelectSido, myUserId, myRegionCode, onMyRegionSaved,
}: Props) {
  // null = 아직 읽는 중 → 읽기 전엔 안내 카드를 띄우지 않는다(깜빡임 방지)
  const [nudgeDismissed, setNudgeDismissed] = useState<boolean | null>(null);
  const [pickerVisible, setPickerVisible] = useState(false);

  useEffect(() => {
    SecureStore.getItemAsync(REGION_NUDGE_DISMISSED_KEY)
      .then((value) => setNudgeDismissed(value === 'true'))
      .catch(() => setNudgeDismissed(false));
  }, []);

  const showNudge = !!myUserId && myRegionCode === null && nudgeDismissed === false;

  const dismissNudge = () => {
    haptic.tap();
    setNudgeDismissed(true);
    SecureStore.setItemAsync(REGION_NUDGE_DISMISSED_KEY, 'true').catch(() => {});   // 저장 실패해도 지금 화면에선 닫힌다
  };

  const pickRegion = async (regionCode: string) => {
    setPickerVisible(false);
    if (!myUserId) return;
    try {
      await saveMyHomeRegion(myUserId, regionCode);
      haptic.success();
      onMyRegionSaved(regionCode);
    } catch (e: any) {
      reportError(e, { where: 'discover/saveMyHomeRegion' });
      Alert.alert('내 동네를 저장하지 못했어요', '잠시 후 다시 시도해주세요.');
    }
  };

  return (
    <View style={styles.wrap}>
      <LightMap
        lights={lights}
        openLights={openLights}
        hiddenKinds={hiddenKinds}
        selectedSidoCode={selectedSidoCode}
        myRegionCode={myRegionCode ?? null}
        onSelectSido={onSelectSido}
        onOpenLight={onOpenLight}
      />
      <LightKindChips hiddenKinds={hiddenKinds} onToggle={onToggleKind} />
      <Text style={styles.openHint}>누구나 불빛은 눌러서 볼 수 있어요</Text>

      {showNudge && (
        <View style={styles.nudge}>
          <Text style={styles.nudgeText}>내 동네를 고르면 내 동네 불빛부터 보여드려요</Text>
          <View style={styles.nudgeButtons}>
            <Pressable
              style={styles.nudgeLaterBtn}
              onPress={dismissNudge}
              accessibilityRole="button"
              accessibilityLabel="나중에"
            >
              <Text style={styles.nudgeLaterText}>나중에</Text>
            </Pressable>
            <Pressable
              style={styles.nudgePickBtn}
              onPress={() => { haptic.tap(); setPickerVisible(true); }}
              accessibilityRole="button"
              accessibilityLabel="내 동네 고르기"
            >
              <Text style={styles.nudgePickText}>고르기</Text>
            </Pressable>
          </View>
        </View>
      )}

      <RegionPickerSheet
        visible={pickerVisible}
        initialRegionCode={myRegionCode ?? null}
        onPick={pickRegion}
        onClose={() => setPickerVisible(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: spacing['3'] },
  openHint: { fontSize: fontSize.xs, color: colors.faint, fontFamily: fontFamily.regular, marginTop: spacing['1'] },
  // 하다 구경 톤(브랜드 면색) — discover 의 관심 안내 카드와 같은 결
  nudge: {
    marginTop: spacing['3'], gap: spacing['2'],
    paddingHorizontal: spacing['4'], paddingVertical: spacing['3'],
    borderRadius: radius.xl, backgroundColor: colors.brandTint,
  },
  nudgeText: { fontSize: fontSize.sm, color: colors.ink, fontFamily: fontFamily.medium, fontWeight: fontWeight.medium, lineHeight: 20 },
  nudgeButtons: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing['2'] },
  nudgeLaterBtn: {
    minHeight: NUDGE_BUTTON_MIN_HEIGHT, justifyContent: 'center',
    paddingHorizontal: spacing['4'], borderRadius: radius.pill,
  },
  nudgeLaterText: { fontSize: fontSize.sm, color: colors.sub, fontFamily: fontFamily.medium, fontWeight: fontWeight.medium, includeFontPadding: false },
  nudgePickBtn: {
    minHeight: NUDGE_BUTTON_MIN_HEIGHT, justifyContent: 'center',
    paddingHorizontal: spacing['4'], borderRadius: radius.pill,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.brand,
  },
  nudgePickText: { fontSize: fontSize.sm, color: colors.brandInk, fontFamily: fontFamily.bold, fontWeight: fontWeight.bold, includeFontPadding: false },
});
