import { act, fireEvent, installPurchasedAccount, renderJourney, response, router, routes, withAccountProfile } from './OnboardingNavigationHarness';
import React, { useEffect } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StyleSheet, Text } from 'react-native';
import { renderHook, userEvent, waitFor } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useNavigation } from 'expo-router';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import * as Haptics from 'expo-haptics';
import { BlurView } from 'expo-blur';
import PostHog from 'posthog-react-native';
import Purchases, { type CustomerInfo } from 'react-native-purchases';
import type { SavedItemResponse } from '@fitsy/shared';
import TabLayout from '../app/(tabs)/_layout';
import Search from '../app/(tabs)/search';
import Saved from '../app/(tabs)/saved';
import Profile from '../app/(tabs)/profile';
import { useFloatingNavFlag } from '../lib/useFloatingNavFlag';
import { __resetForTesting } from '../lib/analytics';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

let flag: boolean | string | undefined;
let flagError: boolean;
let listeners: Set<() => void>;
const capture = jest.fn();
const originalDev = Object.getOwnPropertyDescriptor(globalThis, '__DEV__');
const savedItem: SavedItemResponse = {
  id: 'saved-meal', menuItemId: 'bowl', restaurantId: 'kitchen', itemType: 'menu_item', createdAt: '2026-01-01T12:00:00Z',
  menuItem: { id: 'bowl', name: 'Rice bowl', macros: null, restaurant: { id: 'kitchen', name: 'Kitchen', address: 'Test St' } },
};
let savedItemsFixture: SavedItemResponse[];

beforeEach(async () => {
  Object.defineProperty(globalThis, '__DEV__', { value: false, configurable: true });
  await installPurchasedAccount();
  __resetForTesting();
  flag = true;
  flagError = false;
  savedItemsFixture = [savedItem];
  listeners = new Set();
  capture.mockClear();
  jest.mocked(PostHog).mockImplementation(() => ({ capture, identify() {},
    getFeatureFlag: (name: string) => {
      if (flagError) throw new Error('Flag unavailable');
      return name === 'floating-nav' ? flag : false;
    },
    onFeatureFlags: (callback: () => void) => { listeners.add(callback); return () => listeners.delete(callback); },
  }) as unknown as PostHog);
  jest.spyOn(Haptics, 'selectionAsync').mockResolvedValue(undefined);
  global.fetch = jest.fn(withAccountProfile(async input => {
    const path = new URL(input).pathname;
    if (path === '/api/saved-items') return response({ data: savedItemsFixture });
    if (path === '/api/restaurants') return response({ data: [], meta: { locked: false, nextCursor: null } });
    return response({ active: true, verdict: 'active', synced: true, stale: false,
      lastRcVerifiedAt: new Date().toISOString(), expiresAt: '2030-01-08T12:00:00Z' });
  }));
});
afterEach(() => {
  if (originalDev) Object.defineProperty(globalThis, '__DEV__', originalDev);
  else Reflect.deleteProperty(globalThis, '__DEV__');
});

function open(url = '/search', bottom = 34, search = () => <Search />) {
  const Root = routes._layout;
  const routeMap = {
    ...routes,
    _layout: () => <SafeAreaInsetsContext.Provider value={{ top: 59, bottom, left: 0, right: 0 }}><Root /></SafeAreaInsetsContext.Provider>,
    '(tabs)/_layout': () => <TabLayout />, '(tabs)/search': search, '(tabs)/saved': Saved, '(tabs)/profile': Profile,
  };
  return renderJourney(url, routeMap);
}

// Product decision: the floating bar is the main app's default navigation, whatever the retired flag says.
it.each([undefined, false, true, 'control'])('shows the floating bar in release builds when PostHog returns %s for floating-nav', async value => {
  flag = value;
  const screen = open();
  await screen.findByTestId('discovery-map');
  expect(screen.getByTestId('floating-tab-bar')).toBeTruthy();
  expect(screen.queryByText('SAVED')).toBeNull();
  expect(screen.queryByText('PROFILE')).toBeNull();
  expect(StyleSheet.flatten(screen.getByTestId('map-tray').props.style).marginBottom).toBe(64 + 8 + 34);
});

it.each([0, 21, 34])('keeps every tab reachable and its last content above the capsule with a %spt safe area', async bottom => {
  const screen = open('/search', bottom);
  const clearance = 64 + 8 + bottom;
  await screen.findByTestId('discovery-map');
  expect(StyleSheet.flatten(screen.getByTestId('map-tray').props.style).marginBottom).toBe(clearance);
  await act(async () => fireEvent.press(screen.getByTestId('map-search-entry')));
  await screen.findByTestId('discovery-list');
  expect(screen.getByRole('tab', { name: 'Search', selected: true })).toBeTruthy();
  expect(screen.queryByText('SAVED')).toBeNull();
  expect(screen.queryByText('PROFILE')).toBeNull();
  expect(StyleSheet.flatten(screen.getByTestId('discovery-list').props.contentContainerStyle).paddingBottom).toBe(clearance + 28);
  // The full-width positioning layer passes touches through outside the capsule.
  const position = screen.getByTestId('floating-tab-bar-position');
  expect(position.props.pointerEvents).toBe('box-none');
  expect(StyleSheet.flatten(position.props.style).bottom).toBe(bottom + 8);
  // Native hit testing must reach the controls above the screen, while the
  // animated blur stays decorative. Calling onPress directly cannot prove this.
  expect(StyleSheet.flatten(position.props.style).zIndex).toBeGreaterThan(0);
  const blur = position.findByType(BlurView);
  expect(blur.props.pointerEvents).toBe('none');
  expect(blur.findAllByProps({ accessibilityRole: 'tab' })).toHaveLength(0);
  await act(async () => fireEvent.press(screen.getByRole('tab', { name: 'Saved' })));
  await screen.findByText('Rice bowl');
  expect(screen.getPathname()).toBe('/saved');
  expect(screen.getByRole('tab', { name: 'Saved', selected: true })).toBeTruthy();
  expect(StyleSheet.flatten(screen.getByTestId('saved-content').props.contentContainerStyle).paddingBottom).toBe(clearance + 32);
  await act(async () => fireEvent.press(screen.getByRole('tab', { name: 'Profile' })));
  await screen.findByTestId('profile-scroll');
  expect(screen.getPathname()).toBe('/profile');
  expect(screen.getByRole('tab', { name: 'Profile', selected: true })).toBeTruthy();
  expect(StyleSheet.flatten(screen.getByTestId('profile-scroll').props.contentContainerStyle).paddingBottom).toBe(Math.max(100, clearance + 24));
  expect(screen.getByTestId('profile-terms')).toBeTruthy();
  expect(Haptics.selectionAsync).toHaveBeenCalledTimes(2);
  expect(capture.mock.calls.filter(([event]) => event === 'tab_switched')).toEqual([
    ['tab_switched', { tab: 'saved', from_tab: null }],
    ['tab_switched', { tab: 'profile', from_tab: 'saved' }],
  ]);
  await act(async () => fireEvent.press(screen.getByRole('tab', { name: 'Profile' })));
  expect(capture.mock.calls.filter(([event]) => event === 'tab_switched')).toHaveLength(2);
  expect(screen.getPathname()).toBe('/profile');
});

it('keeps the floating bar and its clearance when remote flags arrive or change', async () => {
  flag = undefined;
  const screen = open();
  await screen.findByTestId('discovery-map');
  expect(screen.getByTestId('floating-tab-bar')).toBeTruthy();
  expect(StyleSheet.flatten(screen.getByTestId('map-tray').props.style).marginBottom).toBe(106);
  await act(async () => { flag = false; listeners.forEach(update => update()); });
  expect(screen.getByTestId('floating-tab-bar')).toBeTruthy();
  expect(StyleSheet.flatten(screen.getByTestId('map-tray').props.style).marginBottom).toBe(106);
  await act(async () => fireEvent.press(screen.getByTestId('map-search-entry')));
  await screen.findByTestId('discovery-list');
  await act(async () => { flag = true; listeners.forEach(update => update()); });
  await act(async () => { flag = false; listeners.forEach(update => update()); });
  expect(screen.getByTestId('floating-tab-bar')).toBeTruthy();
  expect(StyleSheet.flatten(screen.getByTestId('discovery-list').props.contentContainerStyle).paddingBottom).toBe(134);
  expect(screen.getPathname()).toBe('/search');
});

it('keeps the floating bar when flag reads fail', () => {
  flagError = true;
  const { result } = renderHook(() => useFloatingNavFlag());
  expect(result.current).toBe(true);
});

it('keeps the floating bar when the analytics SDK cannot initialize', () => {
  jest.mocked(PostHog).mockImplementation(() => { throw new Error('SDK unavailable'); });
  const { result } = renderHook(() => useFloatingNavFlag());
  expect(result.current).toBe(true);
});

it.each(['0', '1'])('ignores the local capture parameter in release mode (%s)', value => {
  flag = false;
  const { result } = renderHook(() => useFloatingNavFlag(value));
  expect(result.current).toBe(true);
});

it.each(['true', '', 'false', '01'])('keeps the floating bar for an invalid Debug capture parameter (%s)', value => {
  Object.defineProperty(globalThis, '__DEV__', { value: true, configurable: true });
  flag = false;
  const { result } = renderHook(() => useFloatingNavFlag(value));
  expect(result.current).toBe(true);
});

it('keeps the Debug off capture across tab switches and the floating bar for an explicit on capture', async () => {
  Object.defineProperty(globalThis, '__DEV__', { value: true, configurable: true });
  flag = true;
  const off = open('/search?floatingNavDebug=0');
  await off.findByTestId('discovery-list');
  expect(off.queryByTestId('floating-tab-bar')).toBeNull();
  expect(StyleSheet.flatten(off.getByTestId('discovery-list').props.contentContainerStyle).paddingBottom).toBe(28);
  await act(async () => fireEvent.press(off.getByTestId('tab-profile')));
  await off.findByTestId('profile-scroll');
  expect(off.queryByTestId('floating-tab-bar')).toBeNull();
  expect(off.getByText('SAVED')).toBeTruthy();
  off.unmount();
  flag = false;
  const on = open('/search?floatingNavDebug=1');
  await on.findByTestId('floating-tab-bar');
});

it('honors a prevented tab press and still supports tab long presses', async () => {
  const longPress = jest.fn();
  function PreventSearch() {
    const navigation = useNavigation<BottomTabNavigationProp<{ search: undefined; saved: undefined }>>();
    useEffect(() => navigation.addListener('tabPress', event => event.preventDefault()), [navigation]);
    useEffect(() => navigation.addListener('tabLongPress', longPress), [navigation]);
    return <Text>Search results</Text>;
  }
  const screen = open('/search', 34, PreventSearch);
  await screen.findByTestId('floating-tab-bar');
  await act(async () => fireEvent(screen.getByRole('tab', { name: 'Search' }), 'longPress'));
  expect(longPress).toHaveBeenCalledTimes(1);
  await act(async () => fireEvent.press(screen.getByRole('tab', { name: 'Saved' })));
  await screen.findByText('Rice bowl');
  await act(async () => fireEvent.press(screen.getByRole('tab', { name: 'Search' })));
  expect(screen.getPathname()).toBe('/saved');
});

it('navigates even when the native haptics service rejects the request', async () => {
  jest.mocked(Haptics.selectionAsync).mockRejectedValue(new Error('Haptics unavailable'));
  const screen = open();
  await screen.findByTestId('floating-tab-bar');
  await act(async () => fireEvent.press(screen.getByRole('tab', { name: 'Saved' })));
  await screen.findByText('Rice bowl');
  expect(screen.getPathname()).toBe('/saved');
});

it('retains entitled navigation for a sandbox entitlement in production mode', async () => {
  const pro = { isActive: true, isSandbox: true, periodType: 'NORMAL', willRenew: true };
  const customerInfo = { entitlements: { active: { pro }, all: { pro } } } as unknown as CustomerInfo;
  jest.mocked(Purchases.getCustomerInfo).mockResolvedValue(customerInfo);
  jest.mocked(Purchases.logIn).mockResolvedValue({ customerInfo, created: false });
  const screen = open();
  await screen.findByTestId('floating-tab-bar');
  expect(screen.getPathname()).toBe('/search');
  expect(screen.queryByText('Payment plans')).toBeNull();
});

it.each([0, 1])('replays the saved capture flow through the actual tab navigator with %i saved meals', async count => {
  savedItemsFixture = count ? [savedItem] : [];
  Object.defineProperty(globalThis, '__DEV__', { value: true, configurable: true });
  flag = false;
  type Target = string | { id: string };
  type Step = { openLink?: string; tapOn?: { id?: string; optional?: boolean }; assertVisible?: Target;
    assertNotVisible?: Target; extendedWaitUntil?: { visible: Target }; takeScreenshot?: string;
    scrollUntilVisible?: { element: Target } };
  const yaml = require('js-yaml') as { loadAll(source: string): unknown[] };
  const [config, steps] = yaml.loadAll(readFileSync(resolve(__dirname, '../e2e/flows/floating-nav.yaml'), 'utf8')) as [
    { appId: string; tags: string[] }, Step[],
  ];
  expect(config.appId).toBe('com.fitsy.mobile');
  expect(config.tags).toContain('fixture:entitled-dev');
  const start = steps.findIndex(step => step.openLink?.endsWith('floatingNavDebug=0'));
  expect(start).toBeGreaterThan(0);
  const screen = open('/search?floatingNavDebug=0');
  const user = userEvent.setup();
  const find = (target: Target) => {
    if (typeof target !== 'string') return screen.queryByTestId(target.id);
    // Maestro text selectors match accessibility labels too, ignoring case by
    // default. Translate the Java case flag used by this flow for the replay.
    const regex = target.startsWith('(?-i)') ? new RegExp(target.slice(5)) : new RegExp(target, 'i');
    return screen.queryAllByText(regex)[0] ?? screen.queryAllByLabelText(regex)[0] ?? null;
  };
  const captures: string[] = [];
  const checkpoints: string[] = [];
  for (const step of steps.slice(start)) {
    if (step.openLink) {
      const url = step.openLink.replace('com.fitsy.mobile://', '/');
      await act(async () => router.navigate(url as '/search'));
    }
    if (step.tapOn?.id) await user.press(screen.getByTestId(step.tapOn.id));
    const visible = step.extendedWaitUntil?.visible ?? step.assertVisible ?? step.scrollUntilVisible?.element;
    checkpoints.push(JSON.stringify({ step, url: screen.getPathnameWithParams() }));
    if (visible) {
      try {
        if (typeof visible === 'string') await waitFor(() => expect(find(visible)).not.toBeNull());
        else await screen.findByTestId(visible.id);
      } catch (error) {
        throw new Error(checkpoints.join('\n') + '\n' + JSON.stringify(screen.getRouterState()), { cause: error });
      }
    }
    if (step.assertNotVisible) expect(find(step.assertNotVisible)).toBeNull();
    if (step.takeScreenshot) captures.push(step.takeScreenshot);
  }
  expect(captures).toEqual(['floating-nav-off-search', 'floating-nav-on-search', 'floating-nav-on-saved', 'floating-nav-on-profile']);
  expect(screen.getPathname()).toBe('/search');
  expect(screen.getByRole('tab', { name: 'Search', selected: true })).toBeTruthy();
});
