jest.unmock('react-native');
jest.unmock('expo-router');
import React from 'react';
import { Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, renderRouter, waitFor } from 'expo-router/testing-library';
import { router } from 'expo-router';
import Tried from '../app/welcome/tried';
import Response from '../app/welcome/response';
import Payoff from '../app/welcome/value-payoff';
import GoalPayoff from '../app/welcome/goal-payoff';
import Targets from '../app/welcome/target-setup';
import Tuning from '../app/welcome/tuning';
import Trust from '../app/welcome/how-it-works';
import WidgetCard from '../app/welcome/widget';
import Goal from '../app/welcome/goal';
import Height from '../app/welcome/height';
import Weight from '../app/welcome/weight';
import Age from '../app/welcome/age';
import Sex from '../app/welcome/sex';
import Activity from '../app/welcome/activity';
import MacrosIntro from '../app/welcome/macros-intro';
import MacroSetup from '../app/macro-setup';
import { getOnboardingData, saveOnboardingField } from '../lib/onboardingStorage';
import { getMacroTargets, getMacroTargetSource, saveMacroTargets } from '../lib/macroStorage';
import { getOnboardingResume } from '../lib/onboardingResume';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('@supabase/supabase-js', () => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'unit-test-anon-key';
  return { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) };
});
jest.mock('@fitsy/shared', () => ({ calculateAge: () => 28 }));
jest.mock('../lib/profileSync', () => ({ syncSavedProfileToServer: jest.fn(), queueSavedProfileToServer: jest.fn(), deliverQueuedProfile: jest.fn(), replayPendingProfileSync: jest.fn() }));
jest.mock('posthog-react-native', () => {
  process.env.EXPO_PUBLIC_POSTHOG_API_KEY = 'unit-test-analytics';
  return jest.fn().mockImplementation(() => ({ capture: jest.fn() }));
});

const routes = {
  'welcome/tried': Tried, 'welcome/response': Response, 'welcome/value-payoff': Payoff,
  'welcome/target-setup': Targets, 'welcome/tuning': Tuning, 'welcome/how-it-works': Trust,
  'welcome/goal': Goal, 'welcome/height': Height, 'welcome/goal-payoff': GoalPayoff,
  'welcome/weight': Weight, 'welcome/age': Age, 'welcome/sex': Sex,
  'welcome/activity': Activity, 'welcome/macros-intro': MacrosIntro,
  'welcome/preview': () => <Text>Discovery preview</Text>, 'welcome/widget': WidgetCard,
  'welcome/location-permission': () => <Text>Choose your area</Text>,
  'macro-setup': MacroSetup,
  '(tabs)/search': () => <Text>Search for meals</Text>,
};
beforeEach(async () => {
  jest.mocked(AsyncStorage.setItem).mockImplementation((key, value) => AsyncStorage.multiSet([[key, value]]));
  await AsyncStorage.clear();
});

it.each([
  ['/welcome/tried', '/welcome/tried'],
  ['/welcome/response', '/welcome/response'],
  ['/welcome/value-payoff', '/welcome/goal-payoff'],
  ['/welcome/goal-payoff', '/welcome/goal-payoff'],
  ['/welcome/height', '/welcome/height'],
  ['/welcome/weight', '/welcome/height'],
  ['/welcome/age', '/welcome/height'],
  ['/welcome/sex', '/welcome/height'],
  ['/welcome/activity', '/welcome/height'],
  ['/welcome/tuning', '/welcome/height'],
  ['/welcome/how-it-works', '/welcome/height'],
] as const)(
  'requires a goal before the direct %s entry can continue', async (initialUrl, returnTo) => {
    const screen = renderRouter(routes, { initialUrl });
    await waitFor(() => expect(screen.getPathname()).toBe('/welcome/goal'));
    expect(screen.queryByTestId('meal-target-calories')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByTestId('goal-build_muscle')); });
    await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
    await waitFor(() => expect(screen.getPathname()).toBe(returnTo));
  },
);

it('shows exactly two payoff screens and updates the graph after changing the prior approach', async () => {
  await saveOnboardingField('goal', 'performance');
  const screen = renderRouter(routes, { initialUrl: '/welcome/tried' });
  await screen.findByTestId('tried-meal_prep');
  await act(async () => { fireEvent.press(screen.getByTestId('tried-meal_prep')); });
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  await waitFor(() => expect(screen.getPathname()).toBe('/welcome/response'));
  expect(screen.getByTestId('story-meal_prep')).toBeTruthy();
  expect(screen.getByText('Dinner out')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  expect(await screen.findByTestId('goal-progress-graph')).toBeTruthy();
  expect(screen.getByText(/When dinner isn't prepped/)).toBeTruthy();
  expect(screen.getPathname()).toBe('/welcome/goal-payoff');
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-back')); });
  expect(await screen.findByTestId('story-meal_prep')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-back')); });
  await act(async () => { fireEvent.press(screen.getByTestId('tried-calorie_apps')); });
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  expect(await screen.findByTestId('goal-progress-graph')).toBeTruthy();
  expect(screen.getByText(/beyond tracker entries/)).toBeTruthy();
  expect(screen.queryByText(/When dinner isn't prepped/)).toBeNull();
  expect((await getOnboardingData()).tried).toBe('calorie_apps');
  expect(await getOnboardingResume()).toBe('/welcome/goal-payoff');
  expect(await screen.findByText('Consistency with your training nutrition')).toBeTruthy();
  expect((await getOnboardingData()).goal).toBe('performance');
});

it('opens the five guided questions straight from the goal payoff, with no target choice', async () => {
  await saveOnboardingField('goal', 'build_muscle');
  const screen = renderRouter(routes, { initialUrl: '/welcome/goal-payoff' });
  await screen.findByTestId('goal-progress-graph');
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  await waitFor(() => expect(screen.getPathname()).toBe('/welcome/height'));
  expect(screen.queryByTestId('target-mode-known')).toBeNull();
  expect(screen.queryByText('Enter my meal targets')).toBeNull();
});

it.each(['/welcome/target-setup', '/welcome/macros-intro'])('lands the old %s link on the height question', async initialUrl => {
  await saveOnboardingField('goal', 'lose_fat');
  const screen = renderRouter(routes, { initialUrl });
  await waitFor(() => expect(screen.getPathname()).toBe('/welcome/height'));
});

it('skipping all five questions still reaches the estimated result and then the sources screen', async () => {
  await saveOnboardingField('goal', 'lose_fat');
  const screen = renderRouter(routes, { initialUrl: '/welcome/height' });
  for (const next of ['weight', 'age', 'sex', 'activity', 'tuning']) {
    const skip = await screen.findByTestId('welcome-skip');
    await act(async () => { fireEvent.press(skip); });
    await waitFor(() => expect(screen.getPathname()).toBe(`/welcome/${next}`));
  }
  const calories = await screen.findByTestId('meal-target-calories');
  await waitFor(() => expect(calories.props.value).not.toBe(''));
  expect(screen.getByText('Estimated from your answers. Tap a number to change it.')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  await waitFor(() => expect(screen.getPathname()).toBe('/welcome/how-it-works'));
  expect(screen.getByTestId('nutrition-source-published')).toBeTruthy();
  expect(await getMacroTargets()).toEqual(expect.objectContaining({ protein: '17' }));
});

it('saves typed numbers on the result screen as manual and keeps them after Back', async () => {
  await saveOnboardingField('goal', 'lose_fat');
  const screen = renderRouter(routes, { initialUrl: '/welcome/tuning' });
  await screen.findByTestId('meal-target-calories');
  const values = { calories: '647', protein: '42', carbs: '68', fat: '23' };
  await act(async () => { for (const [key, value] of Object.entries(values)) fireEvent.changeText(screen.getByTestId(`meal-target-${key}`), value); });
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  await waitFor(() => expect(screen.getPathname()).toBe('/welcome/how-it-works'));
  expect(await getMacroTargets()).toEqual(values);
  expect(await getMacroTargetSource()).toBe('manual');
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-back')); });
  expect(await screen.findByDisplayValue('647')).toBeTruthy();
});

it('keeps an automatic estimate saved and automatic when Back and Continue change nothing', async () => {
  await saveOnboardingField('goal', 'performance');
  const screen = renderRouter(routes, { initialUrl: '/welcome/tuning' });
  await screen.findByTestId('meal-target-calories');
  await waitFor(() => expect(screen.getByTestId('welcome-continue').props.accessibilityState?.disabled).not.toBe(true));
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  await waitFor(() => expect(screen.getPathname()).toBe('/welcome/how-it-works'));
  expect(await getMacroTargetSource()).toBe('automatic');
  expect((await getOnboardingData()).goal).toBe('performance');
});

it('shows estimated targets for a result screen saved with the old manual choice and no targets', async () => {
  await saveOnboardingField('goal', 'lose_fat');
  await saveOnboardingField('targetMode', 'known');
  await AsyncStorage.setItem('@fitsy/onboardingStep', 'tuning');
  const screen = renderRouter(routes, { initialUrl: '/welcome/tuning' });
  await waitFor(() => expect(screen.getByText('Estimated from your answers. Tap a number to change it.')).toBeTruthy());
  expect(screen.getPathname()).toBe('/welcome/tuning');
  await waitFor(() => expect(screen.getByTestId('welcome-continue').props.accessibilityState?.disabled).not.toBe(true));
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  await waitFor(() => expect(screen.getPathname()).toBe('/welcome/how-it-works'));
  expect(await getMacroTargetSource()).toBe('automatic');
});

it('sends a missing-goal height link to goal choice, then returns to the questions', async () => {
  const screen = renderRouter(routes, { initialUrl: '/welcome/target-setup' });
  await waitFor(() => expect(screen.getPathname()).toBe('/welcome/goal'));
  await act(async () => { fireEvent.press(screen.getByTestId('goal-build_muscle')); });
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  await waitFor(() => expect(screen.getPathname()).toBe('/welcome/height'));
  expect((await getOnboardingData()).goal).toBe('build_muscle');
});

it('requires a goal before signed-in legacy macro recommendations', async () => {
  const screen = renderRouter(routes, { initialUrl: '/macro-setup' });
  await waitFor(() => expect(screen.getPathname()).toBe('/welcome/goal'));
  expect(screen.queryByTestId('macro-setup-save')).toBeNull();
  expect(screen.getByTestId('welcome-continue').props.accessibilityState?.disabled).toBe(true);
  await act(async () => { fireEvent.press(screen.getByTestId('goal-build_muscle')); });
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  await waitFor(() => expect(screen.getPathname()).toBe('/macro-setup'));
  expect(await screen.findByTestId('macro-setup-save')).toBeTruthy();
  expect(await getOnboardingResume()).toBe('/macro-setup');
  expect(screen.getByText(/We recommend ~/)).toBeTruthy();
  expect((await getOnboardingData()).goal).toBe('build_muscle');
  await act(async () => { fireEvent.press(screen.getByTestId('macro-setup-save')); });
  await waitFor(() => expect(screen.getByText('Search for meals')).toBeTruthy());
  expect(await getMacroTargets()).toEqual({ protein: '27', carbs: '97', fat: '23', calories: '703' });
  expect(await getOnboardingResume()).toBeNull();
});

it('requires a fresh goal choice before showing macros for a legacy maintenance goal', async () => {
  await saveOnboardingField('goal', 'maintain');
  const screen = renderRouter(routes, { initialUrl: '/macro-setup' });
  await waitFor(() => expect(screen.getPathname()).toBe('/welcome/goal'));
  expect(screen.queryByTestId('macro-setup-save')).toBeNull();
  expect(screen.getByTestId('welcome-continue').props.accessibilityState?.disabled).toBe(true);
  await act(async () => { fireEvent.press(screen.getByTestId('goal-performance')); });
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  await waitFor(() => expect(screen.getPathname()).toBe('/macro-setup'));
  expect(await screen.findByTestId('macro-setup-save')).toBeTruthy();
  expect((await getOnboardingData()).goal).toBe('performance');
  await act(async () => { fireEvent.press(screen.getByTestId('macro-setup-save')); });
  expect(await getMacroTargets()).toEqual({ protein: '20', carbs: '99', fat: '18', calories: '638' });
});


it('keeps Preview Back history clean now that the widget card no longer sits between trust and preview', async () => {
  await saveOnboardingField('goal', 'lose_fat');
  const targets = { calories: '600', protein: '40', carbs: '65', fat: '20' };
  await saveMacroTargets(targets);
  const screen = renderRouter(routes, { initialUrl: '/welcome/how-it-works' });
  await screen.findByTestId('nutrition-source-published');
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-continue')); });
  await screen.findByText('Discovery preview');
  await act(async () => { router.back(); });
  await screen.findByTestId('nutrition-source-published');
  expect(await getMacroTargets()).toEqual(targets);
});
