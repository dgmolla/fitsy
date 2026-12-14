jest.unmock('react-native');
jest.unmock('expo-router');
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking } from 'react-native';
import { fireEvent, renderRouter, waitFor } from 'expo-router/testing-library';
import Tuning from '../app/welcome/tuning';
import { saveOnboardingField } from '../lib/onboardingStorage';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('@fitsy/shared', () => ({ calculateAge: () => 28 }));
jest.mock('posthog-react-native', () => jest.fn().mockImplementation(() => ({ capture: jest.fn() })));

beforeEach(async () => {
  jest.mocked(AsyncStorage.setItem).mockImplementation((key, value) => AsyncStorage.multiSet([[key, value]]));
  await AsyncStorage.clear();
  jest.spyOn(Linking, 'openURL').mockReset().mockResolvedValue(true);
});

const routes = { 'welcome/tuning': Tuning };
async function open(mode: 'known' | 'estimate') {
  await saveOnboardingField('goal', 'lose_fat');
  await saveOnboardingField('targetMode', mode);
  const screen = renderRouter(routes, { initialUrl: '/welcome/tuning' });
  await waitFor(() => expect(screen.getByTestId('meal-target-calories').props.editable).toBe(true));
  return screen;
}

it.each(['estimate', 'known'] as const)('lists every cited source and opens the tapped one with the system opener (%s targets)', async mode => {
  const screen = await open(mode);
  expect(screen.getByText(/Not medical advice/)).toBeTruthy();
  fireEvent.press(screen.getByTestId('meal-target-sources-open'));
  const links = {
    mifflin: 'https://pubmed.ncbi.nlm.nih.gov/2305711/',
    activity: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4383286/',
    'dga-2015': 'https://www.dietaryguidelines.gov/sites/default/files/2019-05/2015-2020_Dietary_Guidelines.pdf',
  };
  expect(screen.getAllByRole('link')).toHaveLength(5);
  expect(screen.getByTestId('meal-target-disclaimer').props.children).toMatch(/doctor or registered dietitian/);
  for (const [id, url] of Object.entries(links)) {
    fireEvent.press(screen.getByTestId(`meal-target-source-${id}`));
    expect(Linking.openURL).toHaveBeenLastCalledWith(url);
  }
  expect(Linking.openURL).toHaveBeenCalledTimes(3);
});
