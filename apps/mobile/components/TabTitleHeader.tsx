import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EDITORIAL, FONTS } from '@/lib/brand';

/** One title pattern for tab screens: the restaurant menu's headline type with a quiet subtitle line. */
export function TabTitleHeader({ title, subtitle, right }: { title: string; subtitle?: string; right?: React.ReactNode }) {
  return (
    <View style={s.row}>
      <View style={s.text}>
        <Text style={s.title} accessibilityRole="header">{title}</Text>
        {subtitle ? <Text style={s.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 12, gap: 12 },
  text: { flex: 1 },
  title: { fontFamily: FONTS.frauncesDisplay, fontSize: 28, letterSpacing: -0.6, lineHeight: 32, color: EDITORIAL.text },
  subtitle: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 12.5, fontWeight: '600', color: EDITORIAL.textSoft, marginTop: 3 },
});
