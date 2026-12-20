import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { PRODUCTION_API_ORIGIN } from './analyticsContext';

/** App Store installs run the testflight channel binary, so both release channels count.
 * Release-mode validation bundles must never page production. */
export function monitoringEnvironment(): 'production' | 'development' {
  const apiUrl = process.env.EXPO_PUBLIC_API_URL;
  if ((typeof __DEV__ !== 'undefined' && __DEV__) || Constants.expoConfig?.hostUri ||
      (Updates.channel !== 'production' && Updates.channel !== 'testflight') || !apiUrl) return 'development';
  try {
    return new URL(apiUrl).origin === PRODUCTION_API_ORIGIN ? 'production' : 'development';
  } catch {
    return 'development';
  }
}
