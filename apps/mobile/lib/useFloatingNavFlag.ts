import { useEffect, useState } from 'react';

/**
 * The floating bar is the default for every build and no longer reads the PostHog `floating-nav` flag.
 * Only an explicit Debug selection of '0' brings back the previous bar, for side-by-side captures.
 */
export function useFloatingNavFlag(debugOverride?: string): boolean {
  const [localOverride, setLocalOverride] = useState<boolean>();
  useEffect(() => {
    // Keep an explicit Debug selection across tab switches, until layout unmount.
    if (__DEV__ && (debugOverride === '1' || debugOverride === '0')) {
      setLocalOverride(debugOverride === '1');
    }
  }, [debugOverride]);
  return __DEV__ && localOverride !== undefined ? localOverride : true;
}
