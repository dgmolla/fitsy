import { Platform } from 'react-native';

// Intent: FIT-285 plan, part apple-ads-attribution - RevenueCat receives Apple Ads' AdServices token.
const originalDev = Object.getOwnPropertyDescriptor(globalThis, '__DEV__');
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
  if (originalDev) Object.defineProperty(globalThis, '__DEV__', originalDev);
  else Reflect.deleteProperty(globalThis, '__DEV__');
});

function load(os: string) {
  Object.defineProperty(globalThis, '__DEV__', { value: true, configurable: true });
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
  let mod!: typeof import('./purchases');
  let Purchases!: typeof import('react-native-purchases').default;
  jest.isolateModules(() => {
    Purchases = require('react-native-purchases').default;
    mod = require('./purchases');
  });
  return { ...mod, Purchases };
}

it('enables AdServices attribution once on iOS, after configure', () => {
  const order: string[] = [];
  const { configurePurchases, Purchases } = load('ios');
  jest.spyOn(Purchases, 'configure').mockImplementation(() => void order.push('configure'));
  const enable = jest.spyOn(Purchases, 'enableAdServicesAttributionTokenCollection').mockImplementation(async () => void order.push('adservices'));
  expect(configurePurchases()).toBe(true);
  expect(configurePurchases()).toBe(true);
  expect(enable).toHaveBeenCalledTimes(1);
  expect(order).toEqual(['configure', 'adservices']);
});

it('logs one fixed warning and still configures when AdServices fails', async () => {
  const { configurePurchases, Purchases } = load('ios');
  jest.spyOn(Purchases, 'enableAdServicesAttributionTokenCollection').mockRejectedValue(new Error('secret detail'));
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  expect(configurePurchases()).toBe(true);
  await Promise.resolve();
  expect(warn).toHaveBeenCalledWith('[purchases] adservices_failed');
  expect(warn).toHaveBeenCalledTimes(1);
});
