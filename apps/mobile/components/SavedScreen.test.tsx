jest.unmock('react-native');
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { SavedItemResponse } from '@fitsy/shared';
import Saved from '../app/(tabs)/saved';
import { getSavedItems, unsaveItem } from '@/lib/apiClient';
import { getDiscoveryMacroTargets } from '@/lib/macroStorage';
import { router } from 'expo-router';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@/lib/apiClient', () => ({ getSavedItems: jest.fn(), unsaveItem: jest.fn() }));
jest.mock('@/lib/macroStorage', () => ({ getDiscoveryMacroTargets: jest.fn().mockResolvedValue(null) }));
jest.mock('@/lib/analytics', () => ({ trackItemSaved: jest.fn(), trackRestaurantTapped: jest.fn(), trackSaveFailed: jest.fn() }));
jest.mock('@/lib/floatingNav', () => ({ useFloatingNavClearance: () => 0 }));
jest.mock('@/components/ScreenBackground', () => ({ ScreenBackground: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn() },
  useFocusEffect: (cb: () => void | (() => void)) => { require('react').useEffect(() => cb(), []); },
}));

const macros = { calories: 500, proteinG: 40, carbsG: 50, fatG: 15, confidence: 'HIGH' as const, hadPhoto: false, estimatedAt: '2026-01-01T00:00:00Z' };
const saved = (id: string, name: string, restaurantId: string, restaurantName: string): SavedItemResponse => ({
  id: `s-${id}`, menuItemId: id, restaurantId, itemType: 'menu_item', createdAt: '2026-01-01T12:00:00Z',
  menuItem: { id, name, macros, restaurant: { id: restaurantId, name: restaurantName, address: '1 Main St' } },
});

beforeEach(() => jest.clearAllMocks());

test('shows the plural subtitle, groups by restaurant, opens the tapped dish first and unsaves', async () => {
  jest.mocked(getSavedItems).mockResolvedValue({ data: [
    saved('d1', 'Rice bowl', 'r1', 'Kitchen'), saved('d2', 'Green salad', 'r2', 'Garden'), saved('d3', 'Soup', 'r1', 'Kitchen'),
  ] } as never);
  jest.mocked(unsaveItem).mockResolvedValue(true);
  render(<Saved />);
  await screen.findByText('3 meals · 2 restaurants');
  expect(screen.getByText('Kitchen')).toBeTruthy();
  fireEvent.press(screen.getByTestId('menu-item-d2'));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/restaurant/r2', params: { selectedItemId: 'd2' } });
  fireEvent.press(screen.getByTestId('saved-restaurant-r1'));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/restaurant/r1', params: {} });
  fireEvent.press(screen.getAllByLabelText('Remove bookmark')[0]);
  await screen.findByText('2 meals · 2 restaurants');
  expect(screen.queryByText('Rice bowl')).toBeNull();
});

test('uses singular forms for one meal at one restaurant', async () => {
  jest.mocked(getSavedItems).mockResolvedValue({ data: [saved('d1', 'Rice bowl', 'r1', 'Kitchen')] } as never);
  render(<Saved />);
  await screen.findByText('1 meal · 1 restaurant');
});

test('empty state has no subtitle and Find meals goes to the search tab', async () => {
  jest.mocked(getSavedItems).mockResolvedValue({ data: [] } as never);
  render(<Saved />);
  await screen.findByText('Save meals for later');
  expect(screen.queryByText(/restaurant/)).toBeNull();
  fireEvent.press(screen.getByText('Find meals'));
  await waitFor(() => expect(router.navigate).toHaveBeenCalledWith('/(tabs)/search'));
});

test('a failed macro-targets read still lists the saved meals', async () => {
  jest.mocked(getDiscoveryMacroTargets).mockRejectedValueOnce(new Error('storage unavailable'));
  jest.mocked(getSavedItems).mockResolvedValue({ data: [saved('d1', 'Rice bowl', 'r1', 'Kitchen')] } as never);
  render(<Saved />);
  await screen.findByText('Rice bowl');
});
