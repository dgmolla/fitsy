import React, { useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EDITORIAL, TEXT } from '@/lib/brand';
import {
  MEAL_TARGET_DISCLAIMER,
  MEAL_TARGET_FITSY_DEFAULTS,
  MEAL_TARGET_SOURCES,
} from '@/lib/mealTargetSources';

export async function openSource(url: string): Promise<void> {
  try {
    await WebBrowser.openBrowserAsync(url);
  } catch {
    await Linking.openURL(url).catch(() => undefined);
  }
}

/** A quiet "How we calculate this" row that opens a native page sheet of sources. */
export function MealTargetSources() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable style={s.row} onPress={() => setOpen(true)} accessibilityRole="button"
        accessibilityLabel="How we calculate this" accessibilityHint="Opens the sources behind these estimates"
        testID="meal-target-sources-open">
        <Text style={s.rowText}>How we calculate this</Text>
        <Ionicons name="chevron-forward" size={16} color={EDITORIAL.greenAccent} />
      </Pressable>
      <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={s.sheet} edges={['bottom']}>
          <View style={s.header}>
            <Text style={s.title} accessibilityRole="header">How we calculate this</Text>
            <Pressable style={s.done} onPress={() => setOpen(false)} accessibilityRole="button"
              accessibilityLabel="Done" testID="meal-target-sources-close">
              <Text style={s.doneText}>Done</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={s.content} testID="meal-target-sources-sheet">
            <Text style={s.body}>
              Your daily calories come from your age, height, weight, sex, activity and goal.
              We split them into protein, carbs and fat, then divide by the meals in a day to get one meal.
            </Text>
            {MEAL_TARGET_SOURCES.map(source => (
              <Pressable key={source.id} style={s.card} onPress={() => { void openSource(source.url); }}
                accessibilityRole="link" accessibilityLabel={`${source.title}. Opens the source.`}
                accessibilityHint={source.usedFor} testID={`meal-target-source-${source.id}`}>
                <View style={s.cardText}>
                  <Text style={s.cardTitle}>{source.title}</Text>
                  <Text style={s.cardBody}>{source.usedFor}</Text>
                </View>
                <Ionicons name="open-outline" size={18} color={EDITORIAL.greenAccent} />
              </Pressable>
            ))}
            <Text style={s.footnote}>{MEAL_TARGET_FITSY_DEFAULTS}</Text>
            <Text style={s.footnote} testID="meal-target-disclaimer">{MEAL_TARGET_DISCLAIMER}</Text>
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4, paddingVertical: 8 },
  rowText: { ...TEXT.bodySmall, fontSize: 14, color: EDITORIAL.greenAccent },
  sheet: { flex: 1, backgroundColor: EDITORIAL.cream },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingLeft: 24, paddingRight: 12, paddingTop: 16 },
  title: { ...TEXT.title, flex: 1 },
  done: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  doneText: { ...TEXT.body, color: EDITORIAL.greenAccent },
  content: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 32, gap: 12 },
  body: { ...TEXT.body, marginBottom: 4 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, padding: 14, borderRadius: 16, backgroundColor: EDITORIAL.creamCard },
  cardText: { flex: 1, gap: 4 },
  cardTitle: { ...TEXT.body, color: EDITORIAL.green, fontWeight: '600' },
  cardBody: { ...TEXT.bodySmall },
  footnote: { ...TEXT.bodySmall, fontSize: 12, lineHeight: 18, color: EDITORIAL.textSoft },
});
