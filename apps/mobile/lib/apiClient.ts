import { FeedbackBoardPost, FeedbackBoardResponse, FeedbackVoteResponse, MenuApiResponse, MenuResponse, RestaurantResult, RestaurantsApiResponse, SavedItemResponse, SavedItemsResponse } from '@fitsy/shared';
import { api, ApiRequestError } from './api';
import { getDiscoveryMacroTargets } from './macroStorage';
import { trackSubscriptionCheck } from './analytics';

export interface FetchRestaurantsParams {
  protein?: number;
  carbs?: number;
  fat?: number;
  calories?: number;
  lat: number;
  lng: number;
  cuisineType?: string;
  dietary?: string;
  maxPriceLevel?: string;
  minRating?: number;
  /** Dollars. Only dishes priced below this can be a restaurant's best match. */
  priceUnder?: number;
  /**
   * Free-text query. Sent as `q`; the API matches it against restaurant name,
   * cuisineTags, and menu item names/descriptions. Filters results without
   * changing the macro+distance ranking.
   */
  query?: string;
  /**
   * Opaque cursor returned by a previous call as `meta.nextCursor`. When
   * supplied, the API resumes paging strictly after the last row of the
   * previous page (tie-broken by id within equal distances).
   */
  cursor?: string;
  shuffle?: boolean;
  seed?: string;
  excludeRestaurantIds?: string[];
}

/**
 * Fetches a single page. Returns both the data and the encoded cursor for
 * the next page (or `null` if this page exhausted the result set). Callers
 * driving infinite-scroll lists should prefer this over `fetchRestaurants`.
 */
export async function fetchRestaurantsPage(
  params: FetchRestaurantsParams,
  options: { signal?: AbortSignal } = {},
): Promise<{ data: RestaurantResult[]; nextCursor: string | null; locked: boolean; networkError: boolean; restartRequired?: boolean }> {
  const { lat, lng } = params;

  const qs = new URLSearchParams();
  qs.set('lat', String(lat));
  qs.set('lng', String(lng));

  if (params.protein !== undefined) qs.set('protein', String(params.protein));
  if (params.carbs !== undefined) qs.set('carbs', String(params.carbs));
  if (params.fat !== undefined) qs.set('fat', String(params.fat));
  if (params.calories !== undefined) qs.set('calories', String(params.calories));
  if (params.cuisineType !== undefined) qs.set('cuisineType', params.cuisineType);
  if (params.dietary !== undefined) qs.set('dietary', params.dietary);
  if (params.maxPriceLevel !== undefined) qs.set('maxPriceLevel', params.maxPriceLevel);
  if (params.minRating !== undefined) qs.set('minRating', String(params.minRating));
  if (params.priceUnder !== undefined) qs.set('priceUnder', String(params.priceUnder));
  if (params.query !== undefined && params.query.trim() !== '') qs.set('q', params.query.trim());
  if (params.cursor !== undefined) qs.set('cursor', params.cursor);
  if (params.shuffle) qs.set('shuffle', '1');
  if (params.seed !== undefined) qs.set('seed', params.seed);
  if (params.excludeRestaurantIds?.length) qs.set('excludeRestaurantIds', params.excludeRestaurantIds.join(','));
  // Targets rank relevant meals. Close-fit count qualification belongs to the paywall only.

  const reqId = Math.random().toString(36).slice(2, 8);
  const t0 = Date.now();
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ event: 'fitsy_search_client_start', reqId, t0, paginated: params.cursor !== undefined }));
  try {
    const response = await api.get<RestaurantsApiResponse>(
      `/api/restaurants?${qs.toString()}`,
      true,
      options,
    );
    const t1 = Date.now();

    if ('error' in response) {
      // eslint-disable-next-line no-console
      console.log(JSON.stringify({ event: 'fitsy_search_client_done', reqId, ok: false, client_total_ms: t1 - t0 }));
      return { data: [], nextCursor: null, locked: false, networkError: true };
    }

    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ event: 'fitsy_search_client_done', reqId, ok: true, client_total_ms: t1 - t0, results: response.data.length }));
    return { data: response.data, nextCursor: response.meta.nextCursor ?? null, locked: response.meta.locked ?? false, networkError: false };
  } catch (err) {
    if (options.signal?.aborted) throw err;
    if (params.cursor && err instanceof ApiRequestError && err.status === 400 && err.message === 'Cursor belongs to another search context') {
      return { data: [], nextCursor: null, locked: false, networkError: false, restartRequired: true };
    }
    const t1 = Date.now();
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ event: 'fitsy_search_client_done', reqId, ok: false, client_total_ms: t1 - t0 }));
    // Errors are swallowed as an empty page (network blips read as "nothing
    // nearby" in the list itself, not a crash) - but `networkError: true`
    // lets callers that need to tell "no matches" apart from "couldn't reach
    // the API" (e.g. the onboarding out-of-area check) still do so. An
    // unentitled caller never errors here: `/api/restaurants` answers with a
    // locked 200 instead.
    return { data: [], nextCursor: null, locked: false, networkError: true };
  }
}

/**
 * @deprecated Prefer `fetchRestaurantsPage` for new callers - it surfaces
 * `nextCursor` so the list can paginate. Retained for callers that only
 * need the first page and don't paginate.
 */
export async function fetchRestaurants(
  params: FetchRestaurantsParams,
): Promise<RestaurantResult[]> {
  const { data } = await fetchRestaurantsPage(params);
  return data;
}

export async function fetchMenu(restaurantId: string, options: { selectedItemId?: string } = {}): Promise<MenuResponse | null> {
  return (await fetchMenuOutcome(restaurantId, options)).menu;
}

export type MenuLoadOutcome = { menu: MenuResponse; error: null } | { menu: null; error: 'transient' | 'unavailable' | 'unauthorized' };
export async function fetchMenuOutcome(restaurantId: string, options: { selectedItemId?: string } = {}): Promise<MenuLoadOutcome> {
  try {
    const targets = await getDiscoveryMacroTargets();
    const params = new URLSearchParams();
    if (targets) for (const [key, value] of Object.entries(targets)) if (value) params.set(key, value);
    if (options.selectedItemId) params.set('selectedItemId', options.selectedItemId);
    const page = async () => {
      // React Native's URLSearchParams supports serialization but not .size.
      const query = params.toString();
      const response = await api.get<MenuApiResponse>(`/api/restaurants/${restaurantId}/menu${query ? `?${query}` : ''}`, true);
      // An error envelope is not proof that cached unlocked data remains valid.
      if ('error' in response) throw new ApiRequestError(400, 'Menu unavailable');
      return response.data;
    };
    const result = await page();
    const cursors = new Set<string>();
    while (!result.locked && result.nextCursor) {
      if (cursors.has(result.nextCursor)) return { menu: result, error: null };
      cursors.add(result.nextCursor);
      params.set('cursor', result.nextCursor);
      let next: MenuResponse;
      try { next = await page(); }
      catch (error) {
        // Keep available dishes on a transient failure, with nextCursor so
        // the screen labels the partial menu and offers Retry. Access errors
        // must discard unlocked pages instead of preserving stale access.
        if (error instanceof ApiRequestError && error.status < 500) throw error;
        return { menu: result, error: null };
      }
      if (next.locked) return { menu: next, error: null };
      if (next.nextCursor && cursors.has(next.nextCursor)) return { menu: result, error: null };
      result.menuItems.push(...next.menuItems);
      result.nextCursor = next.nextCursor;
    }
    return { menu: result, error: null };
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 401) return { menu: null, error: 'unauthorized' };
    return { menu: null, error: error instanceof ApiRequestError && error.status < 500 ? 'unavailable' : 'transient' };
  }
}

export async function getSavedItems(cursor?: string): Promise<SavedItemsResponse | null> {
  try {
    const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const response = await api.get<SavedItemsResponse>(`/api/saved-items${qs}`, true);
    return response;
  } catch {
    return null;
  }
}

export async function saveItem(menuItemId: string): Promise<SavedItemResponse | null> {
  try {
    const response = await api.post<{ data: SavedItemResponse }>(
      '/api/saved-items',
      { menuItemId }
    );
    return response.data;
  } catch {
    return null;
  }
}

export async function unsaveItem(savedItemId: string): Promise<boolean> {
  try {
    await api.del(`/api/saved-items/${savedItemId}`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends free-text feedback to the team inbox. Returns true on success; on
 * failure returns the server-provided error message (or a generic fallback)
 * so the caller can surface it to the user.
 */
export async function sendFeedback(
  message: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await api.post('/api/feedback', { message }, true);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not send feedback',
    };
  }
}

/** Fetches a page of the public feedback board, most-upvoted first. */
export async function getFeedbackBoard(cursor?: string): Promise<FeedbackBoardResponse | null> {
  try {
    const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return await api.get<FeedbackBoardResponse>(`/api/feedback${qs}`, true);
  } catch {
    return null;
  }
}

/** Toggles the current user's upvote on a board post. */
export async function voteFeedback(
  feedbackId: string,
): Promise<Pick<FeedbackBoardPost, 'voteCount' | 'hasVoted'> | null> {
  try {
    const response = await api.post<{ data: FeedbackVoteResponse }>(
      `/api/feedback/${feedbackId}/vote`,
      {},
      true,
    );
    return response.data;
  } catch {
    return null;
  }
}

/** Reports a board post for moderation. True when the server stored (or already had) the report. */
export async function reportFeedback(feedbackId: string): Promise<boolean> {
  try {
    await api.post<{ data: { reported: true } }>(`/api/feedback/${feedbackId}/report`, {}, true);
    return true;
  } catch {
    return false;
  }
}

/** Blocks the author of a board post. True when the server stored (or already had) the block. */
export async function blockFeedbackAuthor(feedbackId: string): Promise<boolean> {
  try {
    await api.post<{ data: { blocked: true } }>(`/api/feedback/${feedbackId}/block`, {}, true);
    return true;
  } catch {
    return false;
  }
}

export interface SubscriptionSyncResult extends SubscriptionStatusResult {
  /** False when the server couldn't reach RevenueCat and `active` is its existing state. */
  synced: boolean;
}

export type SubscriptionVerdict = 'active' | 'expired' | 'never_subscribed' | 'unknown';

/** A lapsed restored receipt uses a distinct reason so the server can persist its history. */
export type SubscriptionSyncReason = 'purchase' | 'restore' | 'restore_history' | 'sign_in' | 'mismatch';

/**
 * Ask the API to re-read this user's entitlement straight from RevenueCat
 * and persist it. Called right after a purchase/restore/sign-in (so the next
 * search isn't racing the webhook) and whenever the API serves a locked
 * response while we believed the user was Pro (a subscription transferred to
 * this account, or a webhook delivery that never landed). Throws on
 * network/HTTP failure - the provider treats it as best-effort.
 */
export async function syncSubscription(reason: SubscriptionSyncReason): Promise<SubscriptionSyncResult> {
  return monitoredSubscriptionCheck('sync', () => api.post<SubscriptionSyncResult>('/api/subscriptions/sync', { reason }, true));
}

export interface SubscriptionStatusResult {
  /** Server-trusted entitlement as currently stored (webhook + past syncs). */
  active: boolean;
  status: string | null;
  expiresAt: string | null;
  verdict: SubscriptionVerdict;
  lastRcVerifiedAt: string | null;
  stale: boolean;
}

/**
 * The server's stored verdict: a cheap DB read, no RevenueCat round trip.
 * Used at boot, where nothing has just happened that the stored row could be
 * missing. Throws on network/HTTP failure.
 */
export async function fetchSubscriptionStatus(): Promise<SubscriptionStatusResult> {
  return monitoredSubscriptionCheck('status', () => api.get<SubscriptionStatusResult>('/api/subscriptions/status', true));
}

async function monitoredSubscriptionCheck<T extends SubscriptionStatusResult>(source: 'status' | 'sync', check: () => Promise<T>): Promise<T> {
  const start = Date.now();
  try {
    const result = await check();
    trackSubscriptionCheck({ source, outcome: result.verdict === 'unknown' ? 'unknown' : 'known',
      status_code: 200, duration_ms: Math.max(0, Date.now() - start) });
    return result;
  } catch (error) {
    const status = error instanceof ApiRequestError ? error.status : 0;
    trackSubscriptionCheck({ source, outcome: status >= 500 ? 'server_error' : status ? 'client_error' : 'network_error',
      status_code: status, duration_ms: Math.max(0, Date.now() - start) });
    throw error;
  }
}
