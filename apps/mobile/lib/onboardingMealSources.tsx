import React, { useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { EDITORIAL, TEXT } from '@/lib/brand';

// Sources behind the per-meal estimates (Apple Guideline 1.4.1).
// Each maps to packages/shared/src/utils/macroTargets.ts, so cite only what the numbers use.
const DGA = 'https://www.dietaryguidelines.gov/sites/default/files/';
const SOURCES = [
  ['mifflin', 'Mifflin-St Jeor equation', 'Resting energy from age, height, weight and sex. Am J Clin Nutr, 1990.', 'https://pubmed.ncbi.nlm.nih.gov/2305711/'],
  ['activity', 'Activity multipliers', 'Scales energy by activity, 1.2 to 1.725. Ramirez-Marrero et al., 2014.', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4383286/'],
  ['amdr', 'Macronutrient ranges (Health Canada)', 'Healthy shares of calories from protein, carbs and fat.', 'https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-macronutrients.html'],
  ['dga-2020', 'US Dietary Guidelines 2020-2025', 'Macro ranges; 4 kcal per gram of protein and carbs, 9 for fat.', `${DGA}2020-12/Dietary_Guidelines_for_Americans_2020-2025.pdf`],
  ['dga-2015', 'US Dietary Guidelines 2015-2020', 'Basis for the 500 kcal deficit to lose fat.', `${DGA}2019-05/2015-2020_Dietary_Guidelines.pdf`],
] as const;

/** A quiet "How we calculate this" row that opens a native page sheet of sources. */
export function OnboardingMealSources() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable style={s.row} onPress={() => setOpen(true)} accessibilityRole="button" testID="meal-target-sources-open">
        <Text style={s.rowText}>How we calculate this</Text>
        <Ionicons name="chevron-forward" size={16} color={EDITORIAL.greenAccent} />
      </Pressable>
      <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
        <ScrollView style={s.sheet} contentContainerStyle={s.content}>
          <View style={s.header}>
            <Text style={s.title} accessibilityRole="header">How we calculate this</Text>
            <Pressable onPress={() => setOpen(false)} accessibilityRole="button" hitSlop={12} testID="meal-target-sources-close">
              <Text style={s.rowText}>Done</Text>
            </Pressable>
          </View>
          {SOURCES.map(([id, title, usedFor, url]) => (
            <Pressable key={id} style={s.card} onPress={() => Linking.openURL(url).catch(() => undefined)}
              accessibilityRole="link" testID={`meal-target-source-${id}`}>
              <View style={s.flex}>
                <Text style={s.cardTitle}>{title}</Text>
                <Text style={TEXT.bodySmall}>{usedFor}</Text>
              </View>
              <Ionicons name="open-outline" size={18} color={EDITORIAL.greenAccent} />
            </Pressable>
          ))}
          <Text style={s.footnote}>
            Fitsy defaults, not from these sources: the macro split per goal, the 250 kcal build-muscle surplus and 3.5 meals a day for snacks.
          </Text>
          <Text style={s.footnote} testID="meal-target-disclaimer">
            Estimates for general information, not medical advice. Ask a doctor or registered dietitian for personal guidance.
          </Text>
        </ScrollView>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4, paddingVertical: 8 },
  rowText: { ...TEXT.bodySmall, fontSize: 14, color: EDITORIAL.greenAccent },
  sheet: { flex: 1, backgroundColor: EDITORIAL.cream },
  header: { flexDirection: 'row', alignItems: 'center' },
  title: { ...TEXT.title, flex: 1 },
  content: { padding: 24, paddingBottom: 48, gap: 12 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16, backgroundColor: EDITORIAL.creamCard },
  flex: { flex: 1 },
  cardTitle: { ...TEXT.body, color: EDITORIAL.green, fontWeight: '600' },
  footnote: { ...TEXT.bodySmall, fontSize: 12, lineHeight: 18, color: EDITORIAL.textSoft },
});
