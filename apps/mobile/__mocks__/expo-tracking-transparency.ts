/** Jest mock for `expo-tracking-transparency`; tests set the status they need. */
export const getTrackingPermissionsAsync = async () => ({ status: 'undetermined' });
export const requestTrackingPermissionsAsync = async () => ({ status: 'denied' });
