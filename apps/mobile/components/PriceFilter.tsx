import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { EDITORIAL, FONTS } from '@/lib/brand';
import { PRICE_LIMITS, priceLimitLabel, setPriceLimit, usePriceLimit, type PriceLimit } from '@/lib/priceLimit';
import { s as map } from './DiscoveryMap.styles';

/** The toolbar's Price control and the list of limits it opens. */
export function PriceFilterButton({ testID }: { testID: string }) {
  const limit = usePriceLimit();
  const [open, setOpen] = useState(false);
  // iOS drops every touch while the Modal fades in (about half a second), so a
  // limit tapped then did nothing. The list waits for onShow, which iOS sends
  // once the fade has finished; each opening waits for its own presentation.
  const [presented, setPresented] = useState(false);
  const on = limit !== null;
  const label = on ? priceLimitLabel(limit) : 'Price';
  const pick = (next: PriceLimit) => { setOpen(false); setPriceLimit(next); };
  return <>
    <Pressable style={[map.goals, on && s.buttonOn]} testID={testID} onPress={() => { setPresented(false); setOpen(true); }}
      accessibilityRole="button" accessibilityLabel={on ? `Price limit: ${label}` : 'Price limit'} accessibilityState={{ selected: on }}>
      {/* "Under $N" carries its own sign; a second one truncates the map's location name. */}
      {!on && <Ionicons name="logo-usd" size={14} color={EDITORIAL.green} />}
      <Text style={[map.locationText, on && s.textOn]}>{label}</Text>
    </Pressable>
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}
      onShow={() => setPresented(true)} testID="price-filter-modal">
      <Pressable style={s.backdrop} onPress={() => setOpen(false)} testID="price-filter-close"
        accessibilityRole="button" accessibilityLabel="Close price limits" />
      {presented && <View style={s.center} pointerEvents="box-none">
        <View style={s.card} testID="price-filter-list">
          <Text style={s.title} accessibilityRole="header">Price per dish</Text>
          {PRICE_LIMITS.map(option => {
            const selected = option === limit;
            return <Pressable key={option ?? 'any'} style={s.row} testID={`price-option-${option ?? 'any'}`} onPress={() => pick(option)}
              accessibilityRole="button" accessibilityLabel={priceLimitLabel(option)} accessibilityState={{ selected }}>
              <Text style={[s.rowLabel, selected && s.rowLabelOn]}>{priceLimitLabel(option)}</Text>
              {selected && <Ionicons name="checkmark" size={18} color={EDITORIAL.green} />}
            </Pressable>;
          })}
        </View>
      </View>}
    </Modal>
  </>;
}

const s = StyleSheet.create({
  buttonOn: { backgroundColor: EDITORIAL.green, borderColor: EDITORIAL.green },
  textOn: { color: EDITORIAL.cream },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.3)' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20 },
  card: { width: '100%', maxWidth: 360, borderRadius: 28, backgroundColor: EDITORIAL.cream, borderWidth: 1,
    borderColor: EDITORIAL.border, paddingHorizontal: 22, paddingTop: 22, paddingBottom: 10 },
  title: { fontFamily: FONTS.frauncesDisplay, fontSize: 22, color: EDITORIAL.text, letterSpacing: -0.5, marginBottom: 12 },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderTopWidth: 1, borderTopColor: EDITORIAL.border },
  rowLabel: { fontFamily: FONTS.nunitoSans, fontSize: 15, color: EDITORIAL.text },
  rowLabelOn: { fontFamily: FONTS.nunitoSansSemiBold, fontWeight: '700', color: EDITORIAL.green },
});
