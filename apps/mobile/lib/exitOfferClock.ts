import AsyncStorage from '@react-native-async-storage/async-storage';

export const EXIT_OFFER_MS = 10 * 60 * 1000;
const key = (userId: string) => `@fitsy/exitOfferStart:${userId}`;

/**
 * Time left on this account's exit offer on this device. The start time is saved on the device
 * the first time the offer is shown and never rewritten, so reopening the app
 * cannot restart the clock (a reinstall or another device starts its own); at 0 the offer is gone on this device. An unreadable or
 * unwritable store closes the offer (failed: true) because a clock we cannot
 * persist could reset.
 */
export async function exitOfferClock(userId: string, now = Date.now()): Promise<{ remainingMs: number; failed: boolean }> {
  try {
    const saved = Number(await AsyncStorage.getItem(key(userId)));
    if (Number.isFinite(saved) && saved > 0) return { remainingMs: Math.max(0, saved + EXIT_OFFER_MS - now), failed: false };
    await AsyncStorage.setItem(key(userId), String(now));
    return { remainingMs: EXIT_OFFER_MS, failed: false };
  } catch {
    return { remainingMs: 0, failed: true };
  }
}

export function formatClock(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
