import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, type StyleProp, type TextStyle, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { EDITORIAL, FONTS, TEXT } from '@/lib/brand';
import { HealthSourcesSheet } from './HealthSourcesSheet';

type Props = {
  /** Prefix test id; sheet uses `${testID}-sheet`. */
  testID: string;
  /** Optional label override (Profile Settings uses a longer title). */
  label?: string;
  /** Show medical disclaimer inside the sheet. */
  includeDisclaimer?: boolean;
  style?: StyleProp<TextStyle>;
  /** When true, render as a full-width settings-style row instead of an inline link. */
  asRow?: boolean;
};

/**
 * Visible "Sources" control next to calorie/macro targets.
 * Opens an in-app sheet with tappable citations (Apple Guideline 1.4.1).
 */
export function SourcesAffordance({
  testID,
  label = 'Sources',
  includeDisclaimer = false,
  style,
  asRow = false,
}: Props) {
  const [open, setOpen] = useState(false);

  return (
    <View>
      {asRow ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          testID={testID}
          onPress={() => setOpen(true)}
          style={s.row}
        >
          <View style={s.rowIcon}>
            <Ionicons name="book-outline" size={18} color={EDITORIAL.greenAccent} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.rowEyebrow}>SAFETY</Text>
            <Text style={s.rowTitle}>{label}</Text>
          </View>
          <Ionicons name="chevron-forward" size={14} color={EDITORIAL.creamDeep} />
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          testID={testID}
          onPress={() => setOpen(true)}
          hitSlop={8}
        >
          <Text style={[s.link, style]}>{label}</Text>
        </Pressable>
      )}
      {open ? (
        <HealthSourcesSheet
          visible
          onClose={() => setOpen(false)}
          includeDisclaimer={includeDisclaimer}
          testID={`${testID}-sheet`}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  link: {
    ...TEXT.bodySmall,
    fontSize: 13,
    lineHeight: 18,
    color: EDITORIAL.greenAccent,
    textDecorationLine: 'underline',
    fontFamily: FONTS.nunitoSansSemiBold,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: EDITORIAL.cream,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: EDITORIAL.border,
    padding: 14,
    marginBottom: 12,
  },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: EDITORIAL.greenAccentTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowEyebrow: {
    fontFamily: FONTS.nunitoSansSemiBold,
    fontSize: 9,
    fontWeight: '700',
    color: EDITORIAL.textSoft,
    letterSpacing: 1,
    marginBottom: 2,
  },
  rowTitle: {
    fontFamily: FONTS.nunitoSansSemiBold,
    fontSize: 16,
    fontWeight: '700',
    color: EDITORIAL.text,
    letterSpacing: -0.3,
  },
});
