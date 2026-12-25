/**
 * Meta ad attribution seam: the only module that touches Meta's SDK and
 * Apple's tracking prompt (expo-tracking-transparency).
 *
 * RevenueCat's server sends trial and paid events to Meta only for customers
 * that carry Meta's anonymous ID (and the IDFA once tracking is allowed), so
 * these identifiers are set right after RevenueCat configures and collected
 * again once the person answers the prompt. The app itself never logs a
 * purchase to Meta: RevenueCat's Conversions API delivery is the only source,
 * so nothing is counted twice. No email or phone number is ever sent.
 */
import { Platform } from 'react-native';
import { setAttributionIdentifiers } from './purchases';

type TrackingStatus = 'granted' | 'denied' | 'undetermined';

function loadMeta(): typeof import('react-native-fbsdk-next') | null {
  // Expo Go and web have no native module, so a failed load means "no Meta".
  try {
    return require('react-native-fbsdk-next');
  } catch {
    return null;
  }
}

function loadTracking(): typeof import('expo-tracking-transparency') | null {
  try {
    return require('expo-tracking-transparency');
  } catch {
    return null;
  }
}

/** Hand RevenueCat the device identifiers and Meta's anonymous ID; never throws. */
export async function syncAttributionIdentifiers(): Promise<void> {
  if (Platform.OS !== 'ios') return;
  try {
    const meta = loadMeta();
    // A failed Meta read still lets RevenueCat collect the device identifiers.
    const anonymousId = meta ? await meta.AppEventsLogger.getAnonymousID().catch(() => null) : null;
    setAttributionIdentifiers(anonymousId);
  } catch {
    // eslint-disable-next-line no-console
    console.warn('[attribution] identifier sync failed');
  }
}

async function readStatus(): Promise<TrackingStatus | null> {
  const tracking = loadTracking();
  if (!tracking) return null;
  const { status } = await tracking.getTrackingPermissionsAsync();
  return status as TrackingStatus;
}

/**
 * Ask for tracking once, only while the answer is still undecided, then give
 * RevenueCat and Meta the answer. The prompt is Apple's own dialog; a failure
 * here must never block sign-in, so every error is swallowed.
 */
export async function requestTrackingOnce(): Promise<TrackingStatus | null> {
  if (Platform.OS !== 'ios') return null;
  try {
    const tracking = loadTracking();
    const current = await readStatus();
    if (!tracking || current !== 'undetermined') return current;
    const { status } = await tracking.requestTrackingPermissionsAsync();
    const meta = loadMeta();
    if (meta) await meta.Settings.setAdvertiserTrackingEnabled(status === 'granted');
    await syncAttributionIdentifiers();
    return status as TrackingStatus;
  } catch {
    return null;
  }
}

/** Apply a decision made in an earlier session to the Meta SDK at launch. */
export async function applyStoredTrackingChoice(): Promise<void> {
  if (Platform.OS !== 'ios') return;
  try {
    const status = await readStatus();
    const meta = loadMeta();
    if (meta && status && status !== 'undetermined') {
      await meta.Settings.setAdvertiserTrackingEnabled(status === 'granted');
    }
  } catch {
    // Launch continues without a tracking flag; Meta then treats it as off.
  }
}
