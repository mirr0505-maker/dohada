// 🚀 내 동네 고르기 시트 — 1단계 시도 17곳 → 2단계 그 시도의 시군구(가나다순) → 누르면 onPick.
//   고르기만 한다. 저장(saveMyHomeRegion)은 부모 몫. 시군구가 하나뿐인 시도(세종)는 시도만 눌러도 바로 선택.
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Modal, Pressable, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, Check } from 'lucide-react-native';
import { SIDO_LIST, findSido, findSigungu, sigunguOfSido } from '@/lib/regions';
import { haptic } from '@/lib/haptics';
import { colors, fontFamily, fontSize, fontWeight, radius, spacing } from '@/lib/tokens';

type Props = {
  visible: boolean;
  initialRegionCode: string | null;
  onPick: (regionCode: string) => void;
  onClose: () => void;
};

// 시도 목록은 가나다순으로 보여준다 (SIDO_LIST 순서는 지도 터치 영역용이라 화면 목록엔 맞지 않다)
// 한글 음절은 유니코드 순서가 곧 가나다순이라 단순 비교로 충분하다
const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const SIDO_SORTED = [...SIDO_LIST].sort(byName);
const ROW_MIN_HEIGHT = 48;   // Android 글자 배율 대응 — 고정 height 대신 minHeight

export function RegionPickerSheet({ visible, initialRegionCode, onPick, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const initialSigungu = findSigungu(initialRegionCode);
  // null = 1단계(시도 고르기). 시도 코드 = 2단계(그 시도의 시군구 고르기)
  const [sidoCode, setSidoCode] = useState<string | null>(null);

  // 열릴 때마다 1단계(시도)부터. 지금 내 동네는 체크 표시로만 알려준다
  useEffect(() => {
    if (visible) setSidoCode(null);
  }, [visible]);

  const sigunguList = useMemo(() => (sidoCode ? sigunguOfSido(sidoCode).sort(byName) : []), [sidoCode]);

  const onPressSido = (code: string) => {
    haptic.tap();
    const onlyOne = sigunguOfSido(code);
    if (onlyOne.length === 1) {   // 세종처럼 시군구가 하나뿐이면 바로 선택
      onPick(onlyOne[0].code);
      return;
    }
    setSidoCode(code);
  };

  const onPressSigungu = (code: string) => {
    haptic.tap();
    onPick(code);
  };

  const selectedSido = findSido(sidoCode);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: spacing['6'] + insets.bottom }]} onPress={() => {}}>
          <View style={styles.handle} />
          <View style={styles.header}>
            {selectedSido ? (
              <Pressable
                onPress={() => { haptic.tap(); setSidoCode(null); }}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel="시도 다시 고르기"
                style={styles.backBtn}
              >
                <ChevronLeft size={20} color={colors.sub} strokeWidth={2} />
              </Pressable>
            ) : null}
            <Text style={styles.title}>{selectedSido ? `내 동네 고르기 · ${selectedSido.name}` : '내 동네 고르기'}</Text>
            <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="닫기">
              <Text style={styles.close}>닫기</Text>
            </Pressable>
          </View>
          <Text style={styles.note}>내 동네는 나만 볼 수 있어요</Text>

          <ScrollView contentContainerStyle={styles.list}>
            {selectedSido
              ? sigunguList.map((sigungu) => {
                  const isCurrent = sigungu.code === initialRegionCode;
                  return (
                    <Pressable
                      key={sigungu.code}
                      style={styles.row}
                      onPress={() => onPressSigungu(sigungu.code)}
                      accessibilityRole="button"
                      accessibilityLabel={`${selectedSido.name} ${sigungu.name}`}
                      accessibilityState={{ selected: isCurrent }}
                    >
                      <Text style={[styles.rowText, isCurrent && styles.rowTextCurrent]}>{sigungu.name}</Text>
                      {isCurrent ? <Check size={16} color={colors.brandInk} strokeWidth={2.4} /> : null}
                    </Pressable>
                  );
                })
              : SIDO_SORTED.map((sido) => {
                  const isCurrent = sido.code === initialSigungu?.sidoCode;
                  return (
                    <Pressable
                      key={sido.code}
                      style={styles.row}
                      onPress={() => onPressSido(sido.code)}
                      accessibilityRole="button"
                      accessibilityLabel={sido.name}
                      accessibilityState={{ selected: isCurrent }}
                    >
                      <Text style={[styles.rowText, isCurrent && styles.rowTextCurrent]}>{sido.name}</Text>
                      {isCurrent ? <Check size={16} color={colors.brandInk} strokeWidth={2.4} /> : null}
                    </Pressable>
                  );
                })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl,
    maxHeight: '75%',
  },
  handle: {
    alignSelf: 'center', width: 36, height: 4, borderRadius: 2,
    backgroundColor: colors.primary100, marginTop: 10, marginBottom: 4,
  },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: spacing['2'],
    paddingHorizontal: spacing['5'], paddingTop: spacing['3'],
  },
  backBtn: { marginLeft: -spacing['1'] },
  title: { flex: 1, fontSize: fontSize.lg, color: colors.ink, fontFamily: fontFamily.bold, fontWeight: fontWeight.bold },
  close: { fontSize: fontSize.base, color: colors.primary500, fontFamily: fontFamily.medium },
  note: {
    fontSize: fontSize.sm, color: colors.faint, fontFamily: fontFamily.regular,
    paddingHorizontal: spacing['5'], paddingTop: spacing['1'], paddingBottom: spacing['3'],
    borderBottomWidth: 1, borderBottomColor: colors.primary100,
  },
  list: { paddingHorizontal: spacing['5'], paddingTop: spacing['1'] },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    minHeight: ROW_MIN_HEIGHT, paddingVertical: spacing['3'],
    borderBottomWidth: 1, borderBottomColor: colors.primary50,
  },
  rowText: { fontSize: fontSize.md, color: colors.ink, fontFamily: fontFamily.medium, fontWeight: fontWeight.medium },
  rowTextCurrent: { color: colors.brandInk, fontFamily: fontFamily.bold, fontWeight: fontWeight.bold },
});
