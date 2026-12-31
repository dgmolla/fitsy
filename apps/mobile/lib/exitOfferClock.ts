import AsyncStorage from '@react-native-async-storage/async-storage';

export const EXIT_OFFER_MS = 10 * 60 * 1000;
const key = (userId: string) => `@fitsy/exitOfferStart:${userId}`;

/**
 * Milliseconds left on this account's one exit offer. The start time is saved
 * the first time the offer is shown and never rewritten, so reopening the app
 * cannot restart the clock; at 0 the offer is gone for good. An unreadable or
 * unwritable store returns 0 because a clock we cannot persist could reset.
 */
export async function exitOfferRemainingMs(userId: string, now = Date.now()): Promise<number> {
  try {
    const saved = Number(await AsyncStorage.getItem(key(userId)));
    if (Number.isFinite(saved) && saved > 0) return Math.max(0, saved + EXIT_OFFER_MS - now);
    await AsyncStorage.setItem(key(userId), String(now));
    return EXIT_OFFER_MS;
  } catch {
    return 0;
  }
}

export function formatClock(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
