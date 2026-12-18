import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { EDITORIAL, FONTS } from '@/lib/brand';

/** Danger red shared with the Profile destructive actions. */
const DANGER = '#B85450';

/** One full-width list row: label left, optional grey value and a chevron right, a hairline below. */
export function ListRow({ label, value, onPress, danger, testID }: {
  label: string;
  value?: string;
  onPress: () => void;
  danger?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.row, pressed && s.pressed]}
    >
      <Text style={[s.label, danger && s.danger]}>{label}</Text>
      {value ? <Text style={s.value} numberOfLines={1}>{value}</Text> : null}
      {!danger && <Ionicons name="chevron-forward" size={15} color={EDITORIAL.textSoft} />}
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 52,
    paddingHorizontal: 18,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: EDITORIAL.border,
  },
  pressed: { backgroundColor: EDITORIAL.creamCard },
  label: { flex: 1, fontFamily: FONTS.nunitoSans, fontSize: 16, color: EDITORIAL.text },
  danger: { color: DANGER },
  value: { fontFamily: FONTS.nunitoSans, fontSize: 16, color: EDITORIAL.textSoft, maxWidth: '55%' },
});
