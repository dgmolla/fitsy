import { useSyncExternalStore } from 'react';

/** Dollar limits the search offers; `null` is "Any price". */
export const PRICE_LIMITS = [null, 10, 15, 20, 25] as const;
export type PriceLimit = (typeof PRICE_LIMITS)[number];

// Held in memory only, so a forgotten limit never hides dishes after the app restarts.
let current: PriceLimit = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setPriceLimit(limit: PriceLimit) {
  current = limit;
  listeners.forEach(listener => listener());
}

export function usePriceLimit(): PriceLimit {
  return useSyncExternalStore(subscribe, () => current);
}

export const priceLimitLabel = (limit: PriceLimit) => limit === null ? 'Any price' : `Under $${limit}`;

/** A menu without a price reports none or zero; neither is a price to show. */
export const formatDishPrice = (price: number | undefined) => price !== undefined && price > 0 ? `$${price.toFixed(2)}` : undefined;
