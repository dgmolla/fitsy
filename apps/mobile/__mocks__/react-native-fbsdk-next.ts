/** Jest mock for `react-native-fbsdk-next`; its real module needs native code. */
export const AppEventsLogger = {
  getAnonymousID: async () => 'meta-anon-fixture',
};
export const Settings = {
  setAdvertiserTrackingEnabled: async (_enabled: boolean) => true,
};
