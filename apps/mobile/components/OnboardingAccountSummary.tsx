import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { EDITORIAL, TEXT } from '@/lib/brand';
import type { PaywallIntent } from '@/lib/paywallIntent';
import type { StoredMacroTargets } from '@/lib/macroStorage';
import { RestaurantPhoto } from './RestaurantPhoto';
import { hero } from './DiscoveryScreen.styles';

// A selected restaurant keeps the photo, gradient and light type of its preview map card;
// RestaurantPhoto draws the same placeholder that card shows when the pick has no photo.
export function OnboardingAccountSummary({ intent, targets }: { intent: PaywallIntent; targets: StoredMacroTargets | null }) {
  const name = intent.restaurantName;
  const onPhoto = !!name;
  return <View style={s.wrap}>
    <View style={[s.card, onPhoto && s.photoCard]} testID="signup-selected-restaurant">
      {name && <>
        <RestaurantPhoto uri={intent.photoUrl} name={name} style={StyleSheet.absoluteFill} />
        <LinearGradient colors={['transparent', EDITORIAL.heroGrad]} style={StyleSheet.absoluteFill} />
      </>}
      <Text style={[s.eyebrow, onPhoto && s.eyebrowOnPhoto]}>{name ? 'YOUR SELECTED RESTAURANT' : 'YOUR MEAL SEARCH'}</Text>
      <Text style={[s.name, onPhoto && s.nameOnPhoto]} testID="signup-selected-restaurant-name">{name ?? 'Meals for your goals'}</Text>
      <Text style={[s.badge, onPhoto && s.badgeOnPhoto]}>Full menus with Pro</Text>
      {(intent.query || intent.areaName) && <Text style={[s.search, onPhoto && s.searchOnPhoto]}>{[intent.query, intent.areaName].filter(Boolean).join(' · ')}</Text>}
      {targets && <View style={s.targets}><Text style={[s.note, onPhoto && s.noteOnPhoto]}>Your meal targets</Text><Text style={[s.note, onPhoto && s.noteOnPhoto]}>{targets.calories} kcal · {targets.protein}g protein · {targets.carbs}g carbs · {targets.fat}g fat</Text></View>}
    </View>
    <View style={s.reassurance}><Ionicons name="checkmark" size={19} color={EDITORIAL.greenAccent} /><Text style={s.reassuranceText}>Your search and targets stay with you.</Text></View>
  </View>;
}
const s = StyleSheet.create({
  wrap: { gap: 18 },
  card: { padding: 22, borderRadius: 24, gap: 16, backgroundColor: EDITORIAL.greenAccentTint },
  // The top padding leaves the photo visible above the copy, as on the map card.
  photoCard: { paddingTop: 96, overflow: 'hidden', backgroundColor: EDITORIAL.green },
  eyebrow: { ...TEXT.caption, color: EDITORIAL.greenAccent, fontSize: 10, letterSpacing: 1 },
  eyebrowOnPhoto: { color: 'rgba(253,251,247,0.85)' },
  name: { ...TEXT.title, fontSize: 27, lineHeight: 32 },
  nameOnPhoto: { ...hero.restName, fontSize: 27, lineHeight: 32 },
  badge: { ...TEXT.bodySmall, alignSelf: 'flex-start', color: EDITORIAL.green, borderWidth: 1, borderColor: EDITORIAL.greenAccentTint, borderRadius: 18, paddingHorizontal: 10, paddingVertical: 7 },
  badgeOnPhoto: { color: EDITORIAL.cream, borderColor: 'rgba(253,251,247,0.4)' },
  search: { ...TEXT.body, borderTopWidth: 1, borderColor: EDITORIAL.border, paddingTop: 16 },
  searchOnPhoto: { color: 'rgba(253,251,247,0.92)', borderColor: 'rgba(253,251,247,0.25)' },
  targets: { gap: 9 },
  note: { ...TEXT.bodySmall, color: EDITORIAL.textMid },
  noteOnPhoto: { color: 'rgba(253,251,247,0.78)' },
  reassurance: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  reassuranceText: { ...TEXT.bodySmall, color: EDITORIAL.greenAccent, flexShrink: 1 },
});
