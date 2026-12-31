// Intent: a real 10-minute clock on the exit offer, saved per account,
// never reset on reopen, gone at 0:00.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { EXIT_OFFER_MS, exitOfferClock, formatClock } from './exitOfferClock';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return { __esModule: true, default: {
    getItem: jest.fn(async (k: string) => store.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => { store.set(k, v); }),
  } };
});

const T0 = Date.parse('2026-12-30T20:00:00Z');

test('the clock starts at ten minutes, keeps counting after a reopen and ends at zero for good', async () => {
  expect((await exitOfferClock('user-a', T0)).remainingMs).toBe(600_000);
  expect((await exitOfferClock('user-a', T0 + 4 * 60_000 + 30_000)).remainingMs).toBe(330_000);
  expect((await exitOfferClock('user-a', T0 + EXIT_OFFER_MS)).remainingMs).toBe(0);
  expect((await exitOfferClock('user-a', T0 + 3 * 3600_000)).remainingMs).toBe(0);
});

test('another account gets its own clock', async () => {
  expect((await exitOfferClock('user-b', T0 + 3600_000)).remainingMs).toBe(600_000);
});

test('an unreadable store closes the offer instead of risking a reset clock', async () => {
  jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('disk'));
  expect(await exitOfferClock('user-c', T0)).toEqual({ remainingMs: 0, failed: true });
});

test('the clock reads mm:ss and rounds partial seconds up', () => {
  expect(formatClock(600_000)).toBe('10:00');
  expect(formatClock(9_400)).toBe('00:10');
  expect(formatClock(0)).toBe('00:00');
});
