// 🚀 하다 구경·불빛 설정 (0107) — 개설자 전용, 포기하지 않은 하다의 현황 탭에 두 스위치.
//   A "하다 구경에 보이기"(browse_visible) · B "내 동네에 불빛 켜기"(region_code). A 가 꺼지면 B 는 비활성.
//   바꾼 뒤엔 모집 잠금과 같이 부모가 방 데이터를 다시 불러온다(onChanged). 실패하면 Alert 후 원상복구.
import React, { useEffect, useState } from 'react';
import { View, Text, Switch, StyleSheet, Alert } from 'react-native';
import { setChallengeBrowseVisible, setChallengeLight, fetchMyHomeRegion, saveMyHomeRegion } from '@/lib/db';
import { regionLabel } from '@/lib/regions';
import { reportError } from '@/lib/sentry';
import { haptic } from '@/lib/haptics';
import { RegionPickerSheet } from '@/components/plaza/RegionPickerSheet';
import { colors, fontFamily, fontSize, fontWeight, radius, shadow } from '@/lib/tokens';
import type { DbChallenge } from '@/lib/types';

type Props = {
  challenge: DbChallenge;
  myUserId: string | undefined;
  onChanged?: () => void;
};

const NO_HOME_REGION_ERROR = 'no home region';   // set_challenge_light 가 내 동네 없을 때 내는 예외 문구 (0107)

export function BrowseSettingsCard({ challenge, myUserId, onChanged }: Props) {
  // 화면 즉시 반영용 로컬 값 — 방 데이터가 새로 오면 다시 맞춘다
  const [browseVisible, setBrowseVisible] = useState(challenge.browse_visible !== false);
  const [lightRegion, setLightRegion] = useState<string | null>(challenge.region_code ?? null);
  const [busy, setBusy] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [myRegionCode, setMyRegionCode] = useState<string | null>(null);

  useEffect(() => { setBrowseVisible(challenge.browse_visible !== false); }, [challenge.browse_visible]);
  useEffect(() => { setLightRegion(challenge.region_code ?? null); }, [challenge.region_code]);

  const isCreator = myUserId != null && myUserId === challenge.creator_id;
  if (!isCreator || challenge.gave_up_at) return null;

  const onToggleBrowse = async (next: boolean) => {
    if (busy) return;
    haptic.tap();
    setBrowseVisible(next);
    setBusy(true);
    try {
      await setChallengeBrowseVisible(challenge.id, next);
      onChanged?.();
    } catch (e: any) {
      setBrowseVisible(!next);
      reportError(e, { where: 'status/setChallengeBrowseVisible' });
      Alert.alert('설정을 바꾸지 못했어요', e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  // 불빛 켜기/끄기 — 켤 때 내 동네가 없으면(서버 'no home region') 고르기 시트부터
  const applyLight = async (on: boolean) => {
    const previous = lightRegion;
    setBusy(true);
    try {
      const region = await setChallengeLight(challenge.id, on);
      setLightRegion(region);
      onChanged?.();
    } catch (e: any) {
      setLightRegion(previous);
      if (on && String(e?.message ?? '').includes(NO_HOME_REGION_ERROR)) {
        setPickerVisible(true);
        return;
      }
      reportError(e, { where: 'status/setChallengeLight' });
      Alert.alert('불빛을 바꾸지 못했어요', e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  const onToggleLight = async (next: boolean) => {
    if (busy) return;
    haptic.tap();
    if (!next) { await applyLight(false); return; }
    // 내 동네를 미리 알아두면 시트에 지금 값(체크)을 보여줄 수 있다 — 실패해도 켜기는 서버가 판단
    if (myUserId) fetchMyHomeRegion(myUserId).then(setMyRegionCode).catch(() => {});
    await applyLight(true);
  };

  // 시트에서 고른 동네를 저장한 뒤 불빛을 켠다. 고르지 않고 닫으면 꺼진 채
  const onPickRegion = async (regionCode: string) => {
    setPickerVisible(false);
    if (!myUserId) return;
    try {
      await saveMyHomeRegion(myUserId, regionCode);
      setMyRegionCode(regionCode);
    } catch (e: any) {
      reportError(e, { where: 'status/saveMyHomeRegion' });
      Alert.alert('내 동네를 저장하지 못했어요', '잠시 후 다시 시도해주세요.');
      return;
    }
    await applyLight(true);
  };

  const lightOn = lightRegion != null;

  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>하다 구경에 보이기</Text>
          <Text style={styles.desc}>끄면 광장의 하다 구경과 지도에서 이 하다가 보이지 않아요.</Text>
        </View>
        <Switch
          value={browseVisible}
          onValueChange={onToggleBrowse}
          disabled={busy}
          trackColor={{ false: colors.line, true: colors.brand }}
          thumbColor={colors.surface}
          accessibilityRole="switch"
          accessibilityLabel="하다 구경에 보이기"
        />
      </View>

      <View style={styles.divider} />

      <View style={[styles.row, !browseVisible && styles.rowDisabled]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>내 동네에 불빛 켜기</Text>
          {lightOn && browseVisible ? (
            <Text style={styles.state}>{regionLabel(lightRegion)} 에 켜져 있어요</Text>
          ) : null}
          <Text style={styles.desc}>
            {browseVisible
              ? `하다 제목과 내 동네(시군구)가 지도에 익명으로 보여요.${challenge.kind === 'open' ? ' 누구나 하다는 불빛을 누르면 제목이 보여요.' : ''}`
              : '하다 구경에 보이기를 켜야 불빛도 보여요'}
          </Text>
        </View>
        <Switch
          value={lightOn && browseVisible}
          onValueChange={onToggleLight}
          disabled={busy || !browseVisible}
          trackColor={{ false: colors.line, true: colors.brand }}
          thumbColor={colors.surface}
          accessibilityRole="switch"
          accessibilityLabel="내 동네에 불빛 켜기"
          accessibilityState={{ disabled: busy || !browseVisible }}
        />
      </View>

      <RegionPickerSheet
        visible={pickerVisible}
        initialRegionCode={myRegionCode}
        onPick={onPickRegion}
        onClose={() => setPickerVisible(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // 모집 잠금 카드(StatusTab recruitCard)와 같은 카드 결
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: 14,
    marginBottom: 16,
    ...shadow.sm,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowDisabled: { opacity: 0.5 },
  divider: { height: 1, backgroundColor: colors.primary50, marginVertical: 12 },
  label: { fontSize: fontSize.base, color: colors.primary, fontFamily: fontFamily.bold, fontWeight: fontWeight.bold },
  state: { fontSize: fontSize.xs, color: colors.brandInk, fontFamily: fontFamily.medium, fontWeight: fontWeight.medium, marginTop: 2 },
  desc: { fontSize: fontSize.xs, color: colors.primary500, fontFamily: fontFamily.regular, marginTop: 2 },
});
