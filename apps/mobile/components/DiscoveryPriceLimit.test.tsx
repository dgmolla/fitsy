// Intent (the dish price limit ask): a Price control on the map and list toolbars
// limits search to dishes under $10, $15, $20 or $25 until it is removed; cards
// show each dish's price; an empty result names the limit and can remove it.
import { act, fireEvent, installPurchasedAccount, renderJourney, response, routes, SecureStore, waitFor, withAccountProfile } from './OnboardingNavigationHarness';
import React from 'react';
import { within } from '@testing-library/react-native';
import PostHog from 'posthog-react-native';
import type { RestaurantResult } from '@fitsy/shared';
import Search from '../app/(tabs)/search';
import { saveDiscoveryMacroTargets } from '../lib/macroStorage';
import { setPriceLimit } from '../lib/priceLimit';
import { MANUAL_LOCATION_KEY } from '../lib/useLocation';
import { __resetForTesting } from '../lib/analytics';

jest.mock('react-native-maps', () => {
  const React = require('react');
  const { View, Pressable } = require('react-native');
  return { __esModule: true,
    default: React.forwardRef((props: object, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({ animateToRegion: jest.fn(), animateCamera: jest.fn(), fitToCoordinates: jest.fn() }));
      return <View {...props} />;
    }),
    Marker: ({ onPress, ...props }: { onPress: (event: unknown) => void }) =>
      <Pressable testID="native-marker" {...props} onPress={() => onPress({ stopPropagation() {} })} />,
  };
});
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const spot = (id: string, name: string, dish: string, price?: number): RestaurantResult => ({
  id, name, address: '1 Test St', lat: 34.04, lng: -118.24, distanceMiles: 1, cuisineTags: [], chainFlag: false,
  bestMatch: { menuItemId: `${id}-dish`, name: dish, calories: 540, proteinG: 42, carbsG: 60, fatG: 12,
    confidence: 'HIGH', matchScore: 0.1, ...(price === undefined ? {} : { price }) },
});
const rows = [spot('teriyaki', 'Teriyaki House', 'Chicken teriyaki bowl', 12.5), spot('greens', 'Green Kitchen', 'Salmon salad', 9),
  spot('grill', 'Corner Grill', 'Steak plate')];

let requests: URL[];
let events: { name: string; properties: Record<string, unknown> }[];
let results: (url: URL) => RestaurantResult[];
let nextCursor: string | null;
const searches = () => requests.filter(url => url.pathname === '/api/restaurants');
const lastSearch = () => Object.fromEntries(searches().at(-1)!.searchParams);
const lastLimit = () => lastSearch()['priceUnder'];

beforeEach(async () => {
  act(() => setPriceLimit(null));
  await installPurchasedAccount();
  await saveDiscoveryMacroTargets({ calories: '600', protein: '40', carbs: '60', fat: '20' }, 'search');
  await SecureStore.setItemAsync(MANUAL_LOCATION_KEY, JSON.stringify({ name: 'DTLA', lat: 34.04, lng: -118.24 }));
  __resetForTesting();
  events = [];
  jest.mocked(PostHog).mockImplementation(() => ({
    capture(name: string, properties: Record<string, unknown>) { events.push({ name, properties }); }, identify() {},
    getFeatureFlag: (name: string) => name === 'shuffle' || name === 'map-search', onFeatureFlags: () => () => {},
  }) as unknown as PostHog);
  requests = [];
  results = () => rows;
  nextCursor = null;
  global.fetch = jest.fn(withAccountProfile(async input => {
    const url = new URL(input);
    requests.push(url);
    if (url.pathname === '/api/restaurants') {
      const data = url.searchParams.has('cursor') ? [] : results(url);
      return response({ data, meta: { locked: false, total: data.length, limit: 20, nextCursor: url.searchParams.has('cursor') ? null : nextCursor } });
    }
    if (url.pathname === '/api/restaurants/guided-preview') return response({ data: [], meta: { nearbyDishCount: 7, lockedTeaser: null } });
    return response({ active: true, verdict: 'active', synced: true, stale: false,
      lastRcVerifiedAt: new Date().toISOString(), expiresAt: '2030-01-08T12:00:00Z' });
  }));
});

async function openSearch() {
  const screen = renderJourney('/search?mapDebug=1', { ...routes, '(tabs)/search': () => <Search /> });
  await screen.findByTestId('map-card-0');
  return screen;
}

// Native iOS sends onShow once the list's Modal has finished fading in; only then is the list drawn.
async function openPrices(screen: Awaited<ReturnType<typeof openSearch>>, control: string) {
  await act(async () => fireEvent.press(screen.getByTestId(control)));
  await act(async () => fireEvent(screen.getByTestId('price-filter-modal'), 'show'));
}

async function choose(screen: Awaited<ReturnType<typeof openSearch>>, control: string, option: string) {
  const before = searches().length;
  await openPrices(screen, control);
  await act(async () => fireEvent.press(screen.getByTestId(option)));
  await waitFor(() => expect(searches().length).toBeGreaterThan(before));
}

it('limits map, list, next page and Shuffle to the chosen price and shows each dish price', async () => {
  nextCursor = 'page-2';
  const screen = await openSearch();
  expect(lastLimit()).toBeUndefined();
  expect(within(screen.getByTestId('map-price')).getByText('Price')).toBeTruthy();
  expect(within(screen.getByTestId('map-card-0')).getByText('$12.50')).toBeTruthy();
  expect(screen.getByTestId('map-card-0').props.accessibilityLabel).toContain('540 kcal, $12.50');
  // A dish with no listed price shows none.
  expect(within(screen.getByTestId('map-card-2')).queryByText(/\$/)).toBeNull();

  await openPrices(screen, 'map-price');
  const options = within(screen.getByTestId('price-filter-list')).getAllByRole('button');
  expect(options.map(option => option.props.accessibilityLabel)).toEqual(['Any price', 'Under $10', 'Under $15', 'Under $20', 'Under $25']);
  expect(options.map(option => option.props.accessibilityState.selected)).toEqual([true, false, false, false, false]);
  await act(async () => fireEvent.press(screen.getByTestId('price-filter-close')));
  expect(screen.queryByTestId('price-filter-list')).toBeNull();

  await choose(screen, 'map-price', 'price-option-15');
  expect(lastLimit()).toBe('15');
  expect(screen.queryByTestId('price-filter-list')).toBeNull();
  expect(within(screen.getByTestId('map-price')).getByText('Under $15')).toBeTruthy();
  await screen.findByTestId('map-card-0');
  expect(events.filter(event => event.name === 'search_performed').at(-1)!.properties.price_under).toBe(15);

  await act(async () => fireEvent.press(screen.getByTestId('map-search-entry')));
  expect(within(screen.getByTestId('discovery-price')).getByText('Under $15')).toBeTruthy();
  expect(within(screen.getByTestId('discovery-hero')).getByText('$12.50')).toBeTruthy();
  expect(within(screen.getByTestId('discovery-dish-greens')).getByText('$9.00')).toBeTruthy();

  await act(async () => fireEvent(screen.getByTestId('discovery-list'), 'endReached'));
  await waitFor(() => expect(lastSearch()['cursor']).toBe('page-2'));
  expect(lastLimit()).toBe('15');

  await act(async () => fireEvent.press(screen.getByTestId('discovery-shuffle-button')));
  await waitFor(() => expect(lastSearch()['shuffle']).toBe('1'));
  expect(lastLimit()).toBe('15');

  await choose(screen, 'discovery-price', 'price-option-any');
  expect(lastLimit()).toBeUndefined();
  expect(within(screen.getByTestId('discovery-price')).getByText('Price')).toBeTruthy();
});

it('names the limit when nothing matches and removes it from the list or the map', async () => {
  results = url => url.searchParams.has('priceUnder') ? [] : rows;
  const screen = await openSearch();
  await choose(screen, 'map-price', 'price-option-10');
  await screen.findByTestId('discovery-empty-remove-price', { includeHiddenElements: false });
  expect(screen.getByText('Nothing under $10 here')).toBeTruthy();
  expect(screen.getByText('No meal with a listed price under $10 matches this search.')).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByTestId('discovery-empty-remove-price')));
  await screen.findByTestId('map-card-0');
  expect(lastLimit()).toBeUndefined();

  await act(async () => fireEvent.press(screen.getByTestId('map-search-entry')));
  await choose(screen, 'discovery-price', 'price-option-20');
  await screen.findByTestId('discovery-empty-remove-price');
  expect(screen.getByText('Nothing under $20 here')).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByTestId('discovery-empty-remove-price')));
  await screen.findByTestId('discovery-hero');
  expect(lastLimit()).toBeUndefined();
  expect(within(screen.getByTestId('discovery-price')).getByText('Price')).toBeTruthy();
});
