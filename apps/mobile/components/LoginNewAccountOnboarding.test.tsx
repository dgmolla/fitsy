import { withAccountProfile, mockState, response, routes, renderJourney, act, fireEvent, waitFor } from './OnboardingNavigationHarness';
import Login from '../app/auth/login';
import Problem from '../app/welcome/problem';
import { supabase } from '../lib/supabase';
import Purchases, { type CustomerInfo } from 'react-native-purchases';

// Reported bug: a person without an account could tap "Have an account? Log in",
// continue with Apple or Google, and skip onboarding straight to the paywall.
const routeMap = { ...routes, 'welcome/problem': Problem, 'auth/login': Login };
let accountExists: boolean;

beforeEach(() => {
  accountExists = false;
  const empty = { entitlements: { active: {}, all: {} } } as CustomerInfo;
  jest.spyOn(Purchases, 'getCustomerInfo').mockResolvedValue(empty);
  jest.spyOn(Purchases, 'logIn').mockResolvedValue({ customerInfo: empty, created: true });
  jest.spyOn(Purchases, 'getAppUserID').mockImplementation(async () => mockState.session?.user.id ?? '$RCAnonymousID:fixture');
  jest.spyOn(supabase.auth, 'setSession').mockImplementation(async () => {
    mockState.session = { access_token: 'test-token', user: { id: 'newcomer' } };
    for (const listener of mockState.authListeners) listener('SIGNED_IN', mockState.session);
    return { data: { session: mockState.session }, error: null } as never;
  });
  // Like the Apple and Google routes, the first provider sign-in creates the
  // account and reports it as new; every later one finds it.
  global.fetch = jest.fn(withAccountProfile(async url => {
    if (/\/api\/auth\/(apple|google)$/.test(url)) {
      const isNewUser = !accountExists;
      accountExists = true;
      return response({ token: 'test-token', refreshToken: 'refresh', user: { id: 'newcomer' }, isNewUser });
    }
    return response({ active: false, verdict: 'never_subscribed', status: null, synced: true, stale: false,
      lastRcVerifiedAt: new Date().toISOString(), expiresAt: null });
  }));
});

async function logIn(screen: ReturnType<typeof renderJourney>, button: string) {
  await act(async () => { fireEvent.press(screen.getByTestId('welcome-login')); });
  await waitFor(() => expect(screen.getByText('Welcome back')).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByText(button)); });
  await waitFor(() => expect(screen.getPathname()).toBe('/welcome/location-permission'));
  expect(screen.queryByText('Payment plans')).toBeNull();
}

it.each(['Continue with Apple', 'Continue with Google'])(
  'starts onboarding when %s on the login screen creates a new account', async button => {
    const screen = renderJourney('/', routeMap);
    await waitFor(() => expect(screen.getPathname()).toBe('/welcome/problem'));
    await logIn(screen, button);
    expect(accountExists).toBe(true);

    // Logging in again finds the account this screen just created; it still
    // has not been through onboarding.
    await act(async () => { fireEvent.press(screen.getByTestId('welcome-back')); });
    await waitFor(() => expect(screen.getPathname()).toBe('/welcome/problem'));
    await logIn(screen, button);
    screen.unmount();

    const restarted = renderJourney('/', routeMap);
    await waitFor(() => expect(restarted.getPathname()).toBe('/welcome/location-permission'));
    expect(restarted.queryByText('Payment plans')).toBeNull();
  },
);
