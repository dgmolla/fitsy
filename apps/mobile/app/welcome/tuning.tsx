import { requireWelcomeGoal } from '@/lib/requireWelcomeGoal';
import { useOnboardingStep } from '@/lib/onboardingResume';
import React, { useCallback, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { WelcomeScreen } from '@/components/WelcomeScreen';
import { EDITORIAL, TEXT } from '@/lib/brand';
import { getOnboardingData, saveOnboardingField } from '@/lib/onboardingStorage';
import { getMacroTargets, getMacroTargetSource, saveMacroTargets, type StoredMacroTargets } from '@/lib/macroStorage';
import { calculateMacros } from '@/lib/macroCalculator';
import { MealTargetSources } from '@/components/MealTargetSources';
import { useRouteContinuation } from '@/lib/useRouteContinuation';
import { isCompleteTarget, macroCalories, parseTarget, settleTargetEdit } from '@/lib/macroEnergy';

const FIELDS = [['calories', 'Calories', 'kcal'], ['protein', 'Protein', 'g'], ['carbs', 'Carbs', 'g'], ['fat', 'Fat', 'g']] as const;
const empty: StoredMacroTargets = { calories: '', protein: '', carbs: '', fat: '' };
const asStrings = (values: ReturnType<typeof calculateMacros>): StoredMacroTargets => ({
  calories: String(values.calories), protein: String(values.protein), carbs: String(values.carbs), fat: String(values.fat),
});

const basisOf = (d: Awaited<ReturnType<typeof getOnboardingData>>) => JSON.stringify([d.targetMode, d.goal, d.heightCm, d.weightKg, d.birthday, d.sex, d.activity]);

function PlanReadyScreen() {
  useOnboardingStep('tuning');
  const { begin } = useRouteContinuation();
  const [targets, setTargets] = useState(empty);
  const [data, setData] = useState<Awaited<ReturnType<typeof getOnboardingData>>>({});
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const lastEdited = useRef<keyof StoredMacroTargets>('calories');
  const manuallyEdited = useRef(false);
  const hadAllocation = useRef(false);
  const caloriesEdited = useRef(false);
  // Store the profile basis separately from edited targets. Back must not
  // silently replace manual edits unless the underlying answers changed.
  useFocusEffect(useCallback(() => {
    let cancelled = false;
    void Promise.all([getOnboardingData(), getMacroTargets(), getMacroTargetSource()]).then(([d, saved, source]) => {
      if (cancelled) return;
      setData(d);
      const reusable = !!saved && (d.targetMode === 'known' || d.targetBasis === basisOf(d));
      manuallyEdited.current = reusable && source === 'manual';
      const nextTargets = reusable ? saved! : d.targetMode === 'known' ? empty : asStrings(calculateMacros(d));
      hadAllocation.current = isCompleteTarget(nextTargets);
      caloriesEdited.current = nextTargets.calories !== '';
      setTargets(nextTargets);
      setReady(true);
    });
    return () => { cancelled = true; };
  }, []));

  // Validate the same settled values that Continue saves. A native decimal
  // keyboard need not blur the last input before the footer can be pressed.
  const settled = hadAllocation.current && !isCompleteTarget(targets) ? targets
    : settleTargetEdit(targets, lastEdited.current, data.goal ?? 'maintain', true, !caloriesEdited.current);
  const valid = FIELDS.every(([key]) => parseTarget(settled[key]) !== null
    && Number.isInteger(Number(settled[key]))
    && Number(settled[key]) >= (key === 'calories' ? 1 : 0) && Number(settled[key]) <= (key === 'calories' ? 4000 : 500))
    && Number(settled.calories) === macroCalories({ protein: Number(settled.protein), carbs: Number(settled.carbs), fat: Number(settled.fat) });
  const entered = { protein: parseTarget(targets.protein), carbs: parseTarget(targets.carbs), fat: parseTarget(targets.fat) };
  const incomplete = Object.values(entered).some(value => value === null);
  const enteredEnergy = macroCalories({ protein: entered.protein ?? 0, carbs: entered.carbs ?? 0, fat: entered.fat ?? 0 });
  const calorieShortfall = incomplete && parseTarget(targets.calories) !== null
    && enteredEnergy > Number(targets.calories);
  async function proceed() {
    if (!ready || !valid || busy) return;
    const isCurrent = begin();
    setBusy(true);
    try {
      if (!await saveMacroTargets(settled, 'complete', data.targetMode === 'known' || manuallyEdited.current ? 'manual' : 'automatic')) throw new Error('Account changed while saving targets');
      await saveOnboardingField('targetBasis', basisOf(data));
      await saveOnboardingField('targetChoiceInProgress', false);
      if (!isCurrent()) return;
      router.push('/welcome/how-it-works');
    } catch { if (isCurrent()) Alert.alert('Could not save targets', 'Please try again.'); }
    finally { if (isCurrent()) setBusy(false); }
  }

  return (
    <WelcomeScreen progress={0.53} title={"What works\nfor one meal?"} subtitle={data.targetMode === 'known' ? 'Your numbers guide the search. You can edit them anytime.' : 'Estimated from your answers, with room for snacks. Tap any number to make it yours.'}
      onContinue={proceed} canContinue={ready && valid && !busy} continueLabel="Use these meal targets">
      <View style={s.grid}>
        {FIELDS.map(([key, label, unit]) => (
          <View key={key} style={s.cell}>
            <Text style={s.label}>{label} / meal</Text>
            <View style={s.inputRow}>
              <TextInput style={s.input} keyboardType="decimal-pad" value={targets[key]} editable={ready && !busy} selectTextOnFocus
                onChangeText={value => { lastEdited.current = key; manuallyEdited.current = true; if (key === 'calories') caloriesEdited.current = true; setTargets(previous => ({ ...previous, [key]: value.replace(/[^0-9.]/g, '') })); }}
                onBlur={() => setTargets(previous => {
                  const next = hadAllocation.current && !isCompleteTarget(previous)
                    ? previous : settleTargetEdit(previous, key, data.goal ?? 'maintain', true, !caloriesEdited.current);
                  hadAllocation.current ||= isCompleteTarget(next);
                  return next;
                })}
                accessibilityLabel={`${label} per meal`} testID={`meal-target-${key}`} placeholder="0" maxLength={7} />
              <Text style={s.unit}>{unit}</Text>
            </View>
          </View>
        ))}
      </View>
      {calorieShortfall && <Text style={s.note} accessibilityLiveRegion="polite">Calories must cover the macros you entered.</Text>}
      <Text style={s.note}>{data.targetMode === 'known'
        ? 'Fitsy ranks dishes against these meal targets. Nutrition estimates and portion sizes can vary. Not medical advice.'
        : 'Estimates based on the Mifflin-St Jeor equation and dietary guidelines. Not medical advice. Nutrition estimates and portion sizes can vary.'}</Text>
      <MealTargetSources />
    </WelcomeScreen>
  );
}
const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 24 },
  cell: { width: '47%', padding: 14, backgroundColor: EDITORIAL.creamCard, borderRadius: 16 },
  label: { ...TEXT.bodySmall, fontSize: 12 },
  inputRow: { flexDirection: 'row', alignItems: 'center' },
  input: { ...TEXT.headline, fontSize: 30, flex: 1, minHeight: 52 },
  unit: { ...TEXT.bodySmall },
  note: { ...TEXT.bodySmall, fontSize: 12, lineHeight: 18, marginTop: 8 },
});

export default requireWelcomeGoal(PlanReadyScreen, '/welcome/target-setup');
