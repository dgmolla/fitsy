import React, { useState, useCallback, useRef } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WelcomeScreen } from '@/components/WelcomeScreen';
import { SourcesAffordance } from '@/components/SourcesAffordance';
import { router, useLocalSearchParams, useFocusEffect, useNavigation } from 'expo-router';
import { saveMacroTargets } from '@/lib/macroStorage';
import { queueSavedProfileToServer, deliverQueuedProfile } from '@/lib/profileSync';
import { ScrollPicker, rangeValues } from '@/components/ScrollPicker';
import { useTheme, type ThemeColors } from '@/lib/theme';
import { applySuggestionFilter, type SuggestionFilter } from '@/lib/macroSuggestions';
import { calculateDailyMacros, dailyToPerMealMacros, macrosToStored } from '@/lib/macroCalculator';
import { getOnboardingData, type Goal } from '@/lib/onboardingStorage';
import { calculateSuggestedCalories } from '@/lib/onboardingRecommendations';
import { FONTS } from '@/lib/brand';
import { clearOnboardingResume, hasChosenWelcomeGoal, rememberGoalReturnTo, rememberMacroSetup } from '@/lib/onboardingResume';
import { settleSetupMacros, settledSetupChoices } from '@/lib/macroSetupSettlement';
import { getPurchasedContinuation } from '@/lib/paywallIntent';
import { openPurchasedDestination } from '@/lib/paywallJourney';
import { syncPaywallVerdictForCheckout } from '@/lib/teaserGate';
import { withinMs } from '@/lib/async';
import { BOOT_VERDICT_CAP_MS } from '@/lib/usePurchases';

interface MacroValues {
  protein: number;
  carbs: number;
  fat: number;
}

const PICKER_VALUES = {
  protein: settledSetupChoices(rangeValues(50, 300, 5), 'protein'),
  carbs: settledSetupChoices(rangeValues(50, 600, 5), 'carbs'),
  fat: settledSetupChoices(rangeValues(20, 150, 2), 'fat'),
};

type DietStyleId = SuggestionFilter['id'] | 'recommended' | 'custom';

const DIET_STYLES: { id: DietStyleId; label: string }[] = [
  { id: 'recommended', label: 'Recommended' },
];

function snapToStep(v: number, step: number): number {
  return Math.round(v / step) * step;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeCalories(v: MacroValues): number {
  return v.protein * 4 + v.carbs * 4 + v.fat * 9;
}

// Snap centralized daily recommendations to the editable picker ranges.
function recommendedSplit(cal: number, goal: Goal): MacroValues {
  const daily = calculateDailyMacros(cal, goal);
  return settleSetupMacros({
    protein: clamp(snapToStep(daily.protein, 5), 50, 300),
    carbs: clamp(snapToStep(daily.carbs, 5), 50, 600),
    fat: clamp(snapToStep(daily.fat, 2), 20, 150),
  });
}

export default function MacroSetupScreen() {
  const { colors } = useTheme();
  const navigation = useNavigation();
  const { fromOnboarding } = useLocalSearchParams<{ fromOnboarding?: string }>();

  const [values, setValues] = useState<MacroValues>(() => settleSetupMacros({ protein: 150, carbs: 200, fat: 66 }));
  const [suggestedCal, setSuggestedCal] = useState(2000);
  const [goal, setGoal] = useState<Goal | null>(null);
  const [activeFilter, setActiveFilter] = useState<DietStyleId>('recommended');
  const [loaded, setLoaded] = useState(false);
  // True once the user has hand-edited a macro (or picked Custom). Guards the
  // on-focus recompute from clobbering their manual targets. A ref, not state,
  // so the focus callback reads the latest value without re-registering.
  const customizedRef = useRef(false);

  const totalCalories = computeCalories(values);

  // Recompute the suggestion every time the screen regains focus — not just on
  // first mount. Onboarding inputs upstream (weight, sex, age, activity, goal)
  // can change after this screen first rendered (e.g. the user taps back, edits
  // weight, returns); a mount-only effect left the targets stale. We always
  // refresh the displayed suggested kcal, and re-apply the recommended split
  // unless the user has customized their macros.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      setLoaded(false);
      getOnboardingData().then(async (data) => {
        if (!active) return;
        if (!data.goal || !hasChosenWelcomeGoal(data.goal)) {
          setLoaded(false);
          void rememberGoalReturnTo(fromOnboarding ? '/macro-setup?fromOnboarding=1' : '/macro-setup').then(() => {
            if (active) router.replace('/welcome/goal');
          });
          return;
        }
        const cal = snapToStep(calculateSuggestedCalories(data), 25);
        if (!fromOnboarding) await rememberMacroSetup();
        if (!active) return;
        setSuggestedCal(cal);
        setGoal(data.goal);
        if (!customizedRef.current) setValues(recommendedSplit(cal, data.goal));
        setLoaded(true);
      });
      return () => {
        active = false;
      };
    }, [fromOnboarding]),
  );

  function applyDietStyle(filterId: DietStyleId) {
    if (filterId === 'custom') {
      customizedRef.current = true;
      setActiveFilter('custom');
      return;
    }

    if (filterId === 'recommended') {
      customizedRef.current = false;
      if (!goal) return;
      setValues(recommendedSplit(suggestedCal, goal));
      setActiveFilter('recommended');
      return;
    }

    customizedRef.current = false;
    const split = applySuggestionFilter(filterId, String(suggestedCal));
    const protein = clamp(snapToStep(parseInt(split.protein, 10), 5), 50, 300);
    const carbs = clamp(snapToStep(parseInt(split.carbs, 10), 5), 50, 600);
    const fat = clamp(snapToStep(parseInt(split.fat, 10), 2), 20, 150);
    setValues(settleSetupMacros({ protein, carbs, fat }));
    setActiveFilter(filterId);
  }

  function updateMacro(key: keyof MacroValues, v: number) {
    customizedRef.current = true;
    setValues((prev) => settleSetupMacros({ ...prev, [key]: v }));
    setActiveFilter('custom');
  }

  async function continueAfterSetup() {
    if (fromOnboarding) { router.push('/welcome/how-it-works'); return; }
    const selected = await getPurchasedContinuation();
    if (selected) {
      let verdict: Awaited<ReturnType<typeof syncPaywallVerdictForCheckout>> = 'unknown';
      try { verdict = await withinMs(syncPaywallVerdictForCheckout(), BOOT_VERDICT_CAP_MS) ?? 'unknown'; }
      catch { /* Retry from subscription-check when the account verdict fails. */ }
      if (!navigation.isFocused()) return;
      if (verdict === 'active' && await openPurchasedDestination(navigation, { resumeOnly: true, isCurrent: () => navigation.isFocused() })) return;
      router.replace(verdict === 'expired' ? '/welcome/resubscribe'
        : verdict === 'never_subscribed' ? '/welcome/payment' : '/welcome/subscription-check');
      return;
    }
    if (navigation.isFocused()) router.push('/(tabs)/search');
  }

  async function handleSave() {
    if (!goal) return;
    try {
      const cal = computeCalories(values);
      const mealTargets = macrosToStored(dailyToPerMealMacros({ ...values, calories: cal }));
      if (!await saveMacroTargets(mealTargets, 'complete', activeFilter === 'recommended' && !customizedRef.current ? 'automatic' : 'manual')) throw new Error('Account changed while saving targets');
      if (!fromOnboarding) {
        await clearOnboardingResume();
        await queueSavedProfileToServer();
        deliverQueuedProfile(); // sync to server (onboarding syncs at payment)
      }
      await continueAfterSetup();
    } catch {
      Alert.alert('Save failed', 'Could not save your macro targets. Please try again.');
    }
  }

  async function handleSkip() {
    try {
      if (!fromOnboarding) await clearOnboardingResume();
      await continueAfterSetup();
    } catch {
      Alert.alert('Could not continue', 'Please try again.');
    }
  }

  const s = createStyles(colors);

  if (!loaded || !goal) return <SafeAreaView style={s.container} />;

  const content = (
    <View style={s.contentWrap}>
      {!fromOnboarding && (
        <View style={s.header}>
          <Text style={s.title}>Set your macro targets</Text>
          <Text style={s.subtitle}>
            We recommend ~{suggestedCal} kcal/day based on your profile.
            We'll find restaurants based on your targets.
          </Text>
        </View>
      )}

        <View style={s.pickerSection}>
          {/* Diet style pills */}
          <View style={s.dietRow}>
            {DIET_STYLES.map((ds) => {
              const active = activeFilter === ds.id;
              return (
                <Pressable
                  key={ds.id}
                  testID={`macro-diet-${ds.id}`}
                  style={[s.dietPill, active && s.dietPillActive]}
                  onPress={() => applyDietStyle(ds.id)}
                >
                  <Text style={[s.dietLabel, active && s.dietLabelActive]}>{ds.label}</Text>
                </Pressable>
              );
            })}
          </View>

          {/* Three pickers side by side */}
          <View style={s.pickerRow}>
            <View style={s.pickerCol}>
              <Text style={s.pickerLabel}>Protein</Text>
              <ScrollPicker
                values={PICKER_VALUES.protein}
                value={values.protein}
                unit="g"
                onChange={(v) => updateMacro('protein', v)}
                itemHeight={40}
                visibleItems={5}
              />
            </View>
            <View style={s.pickerCol}>
              <Text style={s.pickerLabel}>Carbs</Text>
              <ScrollPicker
                values={PICKER_VALUES.carbs}
                value={values.carbs}
                unit="g"
                onChange={(v) => updateMacro('carbs', v)}
                itemHeight={40}
                visibleItems={5}
              />
            </View>
            <View style={s.pickerCol}>
              <Text style={s.pickerLabel}>Fat</Text>
              <ScrollPicker
                values={PICKER_VALUES.fat}
                value={values.fat}
                unit="g"
                onChange={(v) => updateMacro('fat', v)}
                itemHeight={40}
                visibleItems={5}
              />
            </View>
          </View>

          {/* Live calories */}
          <View style={s.calorieBar}>
            <Text style={s.calorieLabel}>Daily total</Text>
            <Text style={s.calorieValue}>{totalCalories} kcal</Text>
          </View>
          <SourcesAffordance testID="macro-setup-sources" />
        </View>

        <View style={{ flex: 1 }} />

        {/* Actions */}
        <View style={s.actions}>
          <Pressable testID="macro-setup-save" style={s.saveButton} onPress={handleSave} accessibilityRole="button">
            <Text style={s.saveText}>Save & Continue</Text>
          </Pressable>
          <Pressable testID="macro-setup-skip" style={s.skipButton} onPress={handleSkip} accessibilityRole="button" hitSlop={8}>
            <Text style={s.skipText}>Skip for now</Text>
          </Pressable>
        </View>
    </View>
  );

  if (fromOnboarding) {
    return (
      <WelcomeScreen
        step={6}
        totalSteps={9}
        title="Set your macro targets"
        subtitle={`We recommend ~${suggestedCal} kcal/day based on your profile. We'll find restaurants based on your targets.`}
        onContinue={handleSave}
        canContinue={true}
        hideFooter={true}
      >
        {content}
      </WelcomeScreen>
    );
  }

  return (
    <SafeAreaView style={s.container}>
      <View style={s.inner}>
        {content}
      </View>
    </SafeAreaView>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    inner: { flex: 1, paddingHorizontal: 24, paddingTop: 24, paddingBottom: 16 },
    contentWrap: { flex: 1, gap: 16 },
    header: { gap: 6 },
    title: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 26, fontWeight: '700', color: colors.textPrimary },
    subtitle: { fontFamily: FONTS.nunitoSans, fontSize: 14, color: colors.textSecondary, lineHeight: 20 },

    pickerSection: { gap: 20 },

    dietRow: { flexDirection: 'row', marginBottom: 8 },
    dietPill: {
      alignItems: 'center',
      paddingVertical: 6,
      paddingHorizontal: 14,
      borderRadius: 20,
      borderWidth: 1.5,
      borderColor: colors.border,
      backgroundColor: colors.bgCard,
    },
    dietPillActive: { borderColor: colors.accent, backgroundColor: colors.accentBg },
    dietLabel: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 12, fontWeight: '600', color: colors.textPrimary },
    dietLabelActive: { color: colors.accent },

    pickerRow: { flexDirection: 'row', gap: 4, height: 40 * 5 + 16, marginTop: 12, marginBottom: 20 },
    pickerCol: { flex: 1, alignItems: 'center', gap: 4 },
    pickerLabel: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 11, fontWeight: '700', color: colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.8 },

    calorieBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.accentBg,
      borderRadius: 14,
      paddingVertical: 12,
      paddingHorizontal: 20,
    },
    calorieLabel: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 15, fontWeight: '600', color: colors.textPrimary },
    calorieValue: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 22, fontWeight: '800', color: colors.accent },

    actions: { gap: 10, alignItems: 'center' },
    saveButton: {
      width: '100%',
      height: 52,
      backgroundColor: colors.accent,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    saveText: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 17, fontWeight: '700', color: colors.accentOnAccent },
    skipButton: { paddingVertical: 6 },
    skipText: { fontFamily: FONTS.nunitoSans, fontSize: 15, color: colors.textTertiary },
  });
}
