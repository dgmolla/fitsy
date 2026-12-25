// Intent (approved plan): RevenueCat gets device identifiers before checkout and
// again after the tracking answer, and the prompt shows only while undecided.
import Purchases from 'react-native-purchases';
import { AppEventsLogger, Settings } from 'react-native-fbsdk-next';
import * as Tracking from 'expo-tracking-transparency';
import { configurePurchases } from './purchases';
import { requestTrackingOnce, syncAttributionIdentifiers } from './metaAttribution';

beforeAll(() => {
  Object.defineProperty(globalThis, '__DEV__', { value: true, configurable: true });
  expect(configurePurchases()).toBe(true);
});
afterEach(() => jest.restoreAllMocks());

it('collects identifiers before it sets the Meta anonymous ID', async () => {
  const calls: string[] = [];
  jest.spyOn(Purchases, 'collectDeviceIdentifiers').mockImplementation(async () => { calls.push('collect'); });
  jest.spyOn(Purchases, 'setFBAnonymousID').mockImplementation(async (id) => { calls.push(`anon:${id}`); });
  await syncAttributionIdentifiers();
  expect(calls).toEqual(['collect', 'anon:meta-anon-fixture']);
});

it('asks once while undecided, then collects identifiers again after Allow', async () => {
  const calls: string[] = [];
  jest.spyOn(Tracking, 'getTrackingPermissionsAsync').mockResolvedValue({ status: 'undetermined' } as never);
  jest.spyOn(Tracking, 'requestTrackingPermissionsAsync').mockImplementation(async () => { calls.push('prompt'); return { status: 'granted' } as never; });
  jest.spyOn(Settings, 'setAdvertiserTrackingEnabled').mockImplementation(async (on) => { calls.push(`meta:${on}`); return true; });
  jest.spyOn(Purchases, 'collectDeviceIdentifiers').mockImplementation(async () => { calls.push('collect'); });
  expect(await requestTrackingOnce()).toBe('granted');
  expect(calls).toEqual(['prompt', 'meta:true', 'collect']);
});

it.each(['granted', 'denied'])('never prompts when the answer is already %s', async (status) => {
  jest.spyOn(Tracking, 'getTrackingPermissionsAsync').mockResolvedValue({ status } as never);
  const prompt = jest.spyOn(Tracking, 'requestTrackingPermissionsAsync');
  expect(await requestTrackingOnce()).toBe(status);
  expect(prompt).not.toHaveBeenCalled();
});

it('still collects device identifiers when Meta cannot give an anonymous ID', async () => {
  jest.spyOn(AppEventsLogger, 'getAnonymousID').mockRejectedValue(new Error('no sdk'));
  const calls: string[] = [];
  jest.spyOn(Purchases, 'collectDeviceIdentifiers').mockImplementation(async () => { calls.push('collect'); });
  jest.spyOn(Purchases, 'setFBAnonymousID').mockImplementation(async (id) => { calls.push(`anon:${id}`); });
  await syncAttributionIdentifiers();
  expect(calls).toEqual(['collect', 'anon:null']);
});

it('keeps sign-in moving when the tracking prompt throws', async () => {
  jest.spyOn(Tracking, 'getTrackingPermissionsAsync').mockResolvedValue({ status: 'undetermined' } as never);
  jest.spyOn(Tracking, 'requestTrackingPermissionsAsync').mockRejectedValue(new Error('prompt failed'));
  expect(await requestTrackingOnce()).toBeNull();
});
