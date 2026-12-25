import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import { getMacroTargets } from './macroStorage';
import { getOnboardingData } from './onboardingStorage';
import { getPreviewSetup } from './previewSetup';
import { clearOnboardingPreviewEntry } from './onboardingPreviewEntry';

const KEY = '@fitsy/onboardingStep';
const GOAL_RETURN_KEY = '@fitsy/onboardingGoalReturnTo';
export type GoalReturnTo = '/welcome/tried' | '/welcome/response' | '/welcome/value-payoff' | '/welcome/goal-payoff' | '/welcome/height' | '/macro-setup' | '/macro-setup?fromOnboarding=1';
const STEPS = ['promise', 'tried', 'response', 'value-payoff', 'goal-payoff', 'location-permission', 'value-abundance', 'how-it-works', 'target-setup', 'macros-intro', 'goal', 'height', 'weight', 'age', 'sex', 'activity', 'tuning', 'preview', 'signin', 'trial', 'trial-reminder', 'payment', 'out-of-area'] as const;
type Step = typeof STEPS[number];
export function hasChosenWelcomeGoal(goal: Awaited<ReturnType<typeof getOnboardingData>>['goal']): boolean {
  return goal === 'lose_fat' || goal === 'build_muscle' || goal === 'performance';
}
export function useOnboardingStep(step?: Step): void {
  useFocusEffect(useCallback(() => { if (step) void AsyncStorage.setItem(KEY, step); }, [step]));
}
export async function getOnboardingResume(): Promise<`/welcome/${Step}` | '/macro-setup' | null> {
  const step = await AsyncStorage.getItem(KEY);
  if (step === 'macro-setup') return (await getMacroTargets()) ? null : '/macro-setup';
  // Earlier versions asked about prior approaches before collecting location.
  if ((step === 'tried' || step === 'response') && !(await getPreviewSetup()).data.area) return '/welcome/location-permission';
  if (step === 'promise') return '/welcome/location-permission';
  // Older releases collected a target mode before asking for a goal. A
  // saved goal checkpoint from that route needs to return to target setup.
  if (step === 'goal' && !(await AsyncStorage.getItem(GOAL_RETURN_KEY))) {
    const data = await getOnboardingData();
    if (data.targetMode) {
      await rememberGoalReturnTo('/welcome/height');
    }
  }
  if ((step === 'tried' || step === 'response') && !hasChosenWelcomeGoal((await getOnboardingData()).goal)) {
    await rememberGoalReturnTo(`/welcome/${step}`);
    return '/welcome/goal';
  }
  // Earlier onboarding asked about prior approaches before the goal choice.
  // A resumed payoff must collect that choice before showing a goal-specific graph.
  if ((step === 'value-abundance' || step === 'value-payoff' || step === 'goal-payoff') && !hasChosenWelcomeGoal((await getOnboardingData()).goal)) {
    await rememberGoalReturnTo('/welcome/goal-payoff');
    return '/welcome/goal';
  }
  if (step && ['how-it-works', 'target-setup', 'macros-intro', 'height', 'weight', 'age', 'sex', 'activity', 'tuning', 'preview'].includes(step) && !hasChosenWelcomeGoal((await getOnboardingData()).goal)) {
    await rememberGoalReturnTo('/welcome/height');
    return '/welcome/goal';
  }
  if (step === 'value-abundance' || step === 'value-payoff') return '/welcome/goal-payoff';
  // The old flow showed nutrition trust before targets; the new flow follows them.
  if (step === 'how-it-works' && !(await getMacroTargets())) return '/welcome/height';
  // Manual entry is gone: a checkpoint on the old empty-fields screen restarts at the questions.
  if (step === 'tuning' && !(await getMacroTargets()) && (await getOnboardingData()).targetMode === 'known') return '/welcome/height';
  return step && STEPS.includes(step as Step) ? `/welcome/${step as Step}` : null;
}
export async function rememberGoalReturnTo(destination: GoalReturnTo): Promise<void> {
  await AsyncStorage.setItem(GOAL_RETURN_KEY, destination);
}

export async function rememberMacroSetup(): Promise<void> {
  await AsyncStorage.setItem(KEY, 'macro-setup');
}

export async function takeGoalReturnTo(): Promise<GoalReturnTo | null> {
  const saved = await AsyncStorage.getItem(GOAL_RETURN_KEY);
  await AsyncStorage.removeItem(GOAL_RETURN_KEY);
  if (saved === '/welcome/value-payoff') return '/welcome/goal-payoff';
  if (saved === '/welcome/target-setup') return '/welcome/height';
  return saved === '/welcome/tried' || saved === '/welcome/response' || saved === '/welcome/goal-payoff' || saved === '/welcome/height' || saved === '/macro-setup' || saved === '/macro-setup?fromOnboarding=1' ? saved : null;
}

export async function clearGoalReturnTo(): Promise<void> {
  await AsyncStorage.removeItem(GOAL_RETURN_KEY);
}

export async function clearOnboardingResume(): Promise<void> {
  await AsyncStorage.removeItem(KEY);
  await AsyncStorage.removeItem(GOAL_RETURN_KEY);
  await clearOnboardingPreviewEntry();
}
