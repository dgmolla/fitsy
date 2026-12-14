jest.unmock('react-native');
import React from 'react';
import { Linking } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { HealthSourcesSheet } from './HealthSourcesSheet';
import { SourcesAffordance } from './SourcesAffordance';
import { HEALTH_SOURCES, MEDICAL_DISCLAIMER, DISH_ESTIMATE_NOTE } from '@/lib/healthSources';

it('opens every health citation URL from the Sources sheet', () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const screen = render(
    <HealthSourcesSheet visible onClose={jest.fn()} includeDisclaimer testID="sources-sheet" />,
  );

  expect(screen.getByTestId('sources-sheet')).toBeTruthy();
  expect(screen.getByText('Sources')).toBeTruthy();
  expect(screen.getByTestId('sources-sheet-disclaimer')).toBeTruthy();
  expect(screen.getByText(MEDICAL_DISCLAIMER)).toBeTruthy();
  expect(screen.getByText(DISH_ESTIMATE_NOTE)).toBeTruthy();

  for (const source of HEALTH_SOURCES) {
    fireEvent.press(screen.getByTestId(`sources-sheet-link-${source.id}`));
    expect(open).toHaveBeenLastCalledWith(source.url);
  }
  expect(open).toHaveBeenCalledTimes(HEALTH_SOURCES.length);
  open.mockRestore();
});

it('renders a visible Sources affordance that reveals the sheet with the expected URLs', () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const screen = render(<SourcesAffordance testID="meal-targets-sources" />);

  expect(screen.getByTestId('meal-targets-sources')).toBeTruthy();
  expect(screen.getByText('Sources')).toBeTruthy();
  expect(screen.queryByTestId('meal-targets-sources-sheet')).toBeNull();

  fireEvent.press(screen.getByTestId('meal-targets-sources'));
  expect(screen.getByTestId('meal-targets-sources-sheet')).toBeTruthy();

  fireEvent.press(screen.getByTestId('meal-targets-sources-sheet-link-mifflin-st-jeor'));
  expect(open).toHaveBeenCalledWith('https://pubmed.ncbi.nlm.nih.gov/2305711/');

  fireEvent.press(screen.getByTestId('meal-targets-sources-sheet-link-amdr'));
  expect(open).toHaveBeenCalledWith(
    'https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-macronutrients.html',
  );
  open.mockRestore();
});

it('renders the Profile settings row with disclaimer-enabled sheet', () => {
  const screen = render(
    <SourcesAffordance
      testID="profile-sources"
      label="Sources & medical disclaimer"
      includeDisclaimer
      asRow
    />,
  );
  expect(screen.getByTestId('profile-sources')).toBeTruthy();
  expect(screen.getByText('Sources & medical disclaimer')).toBeTruthy();
  fireEvent.press(screen.getByTestId('profile-sources'));
  expect(screen.getByTestId('profile-sources-sheet')).toBeTruthy();
  expect(screen.getByText(MEDICAL_DISCLAIMER)).toBeTruthy();
});
