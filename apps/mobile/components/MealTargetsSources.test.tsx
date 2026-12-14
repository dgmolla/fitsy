jest.unmock('react-native');
jest.unmock('expo-router');
import React from 'react';
import { Linking } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import {
  AsyncStorage, installPurchasedAccount, renderJourney, routes, saveMacroTargets, saveOnboardingField,
} from './OnboardingNavigationHarness';
import Tuning from '../app/welcome/tuning';
import Profile from '../app/(tabs)/profile';
import TargetSetup from '../app/welcome/target-setup';
import { FilterPopup } from './FilterPopup';
import { MacroStrip } from './DiscoveryChrome';
import { OnboardingAccountSummary } from './OnboardingAccountSummary';

const tuningRoutes = { ...routes, 'welcome/tuning': Tuning };
const profileRoutes = { ...routes, '(tabs)/profile': Profile };
const targetSetupRoutes = { ...routes, 'welcome/target-setup': TargetSetup };

it('shows a Sources affordance on the meal-target tuning screen with the Mifflin citation', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await AsyncStorage.clear();
  await saveOnboardingField('goal', 'performance');
  await saveOnboardingField('targetMode', 'known');
  const screen = renderJourney('/welcome/tuning', tuningRoutes);
  await screen.findByTestId('meal-target-calories');
  expect(screen.getByTestId('meal-targets-sources')).toBeTruthy();
  expect(screen.getByText('Sources')).toBeTruthy();

  await act(async () => { fireEvent.press(screen.getByTestId('meal-targets-sources')); });
  await waitFor(() => expect(screen.getByTestId('meal-targets-sources-sheet')).toBeTruthy());
  fireEvent.press(screen.getByTestId('meal-targets-sources-sheet-link-mifflin-st-jeor'));
  expect(open).toHaveBeenCalledWith('https://pubmed.ncbi.nlm.nih.gov/2305711/');
  open.mockRestore();
});

it('shows Sources on the per-meal filter editor with the AMDR URL', () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const screen = render(
    <FilterPopup
      visible
      values={{ calories: '450', protein: '30', carbs: '40', fat: '15' }}
      mode="complete"
      onApply={jest.fn()}
      onClose={jest.fn()}
    />,
  );
  expect(screen.getByTestId('meal-filter-sources')).toBeTruthy();
  fireEvent.press(screen.getByTestId('meal-filter-sources'));
  fireEvent.press(screen.getByTestId('meal-filter-sources-sheet-link-amdr'));
  expect(open).toHaveBeenCalledWith(
    'https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-macronutrients.html',
  );
  open.mockRestore();
});

it('keeps the Profile Sources row available after meal targets load', async () => {
  await installPurchasedAccount();
  await saveMacroTargets({ protein: '40', carbs: '60', fat: '20', calories: '580' });
  const screen = renderJourney('/profile', profileRoutes);
  await screen.findByTestId('profile-edit-meal-targets');
  expect(screen.getByTestId('profile-meal-targets-sources')).toBeTruthy();
  expect(screen.getByTestId('profile-sources')).toBeTruthy();
});

it('shows Sources on Discovery MacroStrip, target-setup saved card, and sign-in summary', async () => {
  const strip = render(
    <MacroStrip macros={{ protein: '40', carbs: '60', fat: '20', calories: '580' }} onEdit={jest.fn()} />,
  );
  expect(strip.getByTestId('discovery-macro-sources')).toBeTruthy();

  const summary = render(
    <OnboardingAccountSummary
      intent={{ restaurantName: 'Demo', query: 'salmon', areaName: 'LA' } as never}
      targets={{ protein: '40', carbs: '60', fat: '20', calories: '580' }}
    />,
  );
  expect(summary.getByTestId('signup-meal-targets-sources')).toBeTruthy();

  await AsyncStorage.clear();
  await saveOnboardingField('goal', 'performance');
  await saveMacroTargets({ protein: '40', carbs: '60', fat: '20', calories: '580' });
  const screen = renderJourney('/welcome/target-setup', targetSetupRoutes);
  await screen.findByTestId('target-mode-saved');
  expect(screen.getByTestId('target-setup-sources')).toBeTruthy();
});
