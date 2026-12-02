jest.unmock('react-native');
import React from 'react';
import { AppState, Text } from 'react-native';
import * as Notifications from 'expo-notifications';
import { act, render, waitFor } from '@testing-library/react-native';
import { ReminderProvider, useReminders } from '../lib/useReminders';
import { hasStoredReminderPreferences, readReminderPreferences, reconcileReminderOwnership, replaceReminders, saveReminderPreferences } from '../lib/notificationSchedule';
import { reconcileDevTrialReminderOwnership } from '../lib/devTrialReminderProbe';

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/notification-settings' }));
jest.mock('posthog-react-native', () => jest.fn().mockImplementation(() => ({ capture: jest.fn() })));
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: () => ({ remove() {} }),
  getLastNotificationResponseAsync: async () => null,
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
}));
let mockAccountId = 'reminder-owner';
let mockAuthListener: ((event: string, session: { user: { id: string } }) => void) | undefined;
jest.mock('../lib/supabase', () => ({ supabase: { auth: {
  onAuthStateChange: (listener: typeof mockAuthListener) => { mockAuthListener = listener; return { data: { subscription: { unsubscribe() {} } } }; },
  getSession: async () => ({ data: { session: { user: { id: mockAccountId } } } }),
} } }));
const mockRefresh = jest.fn(async () => {});
const mockCustomerInfo = { entitlements: { all: { pro: { isActive: true } } } };
let mockCustomerInfoResult: typeof mockCustomerInfo | null = mockCustomerInfo;
let mockEntitled: boolean | null = true;
jest.mock('../lib/usePurchases', () => ({ usePurchases: () => ({
  entitled: mockEntitled, ready: true, refresh: mockRefresh,
  customerInfo: mockCustomerInfoResult,
}) }));
jest.mock('../lib/notificationSchedule', () => ({
  readReminderPreferences: jest.fn(),
  hasStoredReminderPreferences: jest.fn(async () => true),
  readScheduledReminders: jest.fn(async () => []),
  replaceReminders: jest.fn(async () => {}),
  reconcileReminderOwnership: jest.fn(async () => {}),
  subscribeReminderPreferences: () => () => {},
  saveReminderPreferences: jest.fn(),
  reminderDestination: jest.fn(),
}));
jest.mock('../lib/devTrialReminderProbe', () => ({ reconcileDevTrialReminderOwnership: jest.fn(async () => {}) }));

beforeEach(() => {
  mockAccountId = 'reminder-owner';
  mockCustomerInfoResult = mockCustomerInfo;
  mockEntitled = true;
  mockAuthListener = undefined;
  jest.clearAllMocks();
  jest.mocked(readReminderPreferences).mockReset();
  jest.mocked(hasStoredReminderPreferences).mockResolvedValue(true);
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'granted' } as Notifications.NotificationPermissionsStatus);
});
afterEach(() => { jest.restoreAllMocks(); });

function SettingsView() {
  const { preferences } = useReminders();
  return <Text>{preferences.meals ? 'Meal reminders on' : 'Meal reminders off'}</Text>;
}

test('a foreground storage failure keeps enabled meal reminders and their planned jobs', async () => {
  const read = jest.mocked(readReminderPreferences);
  const replace = jest.mocked(replaceReminders);
  read.mockResolvedValue({ meals: true, trial: false });
  let foreground: ((state: string) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    foreground = listener as (state: string) => void;
    return { remove() {} } as ReturnType<typeof AppState.addEventListener>;
  });
  const screen = render(<ReminderProvider><SettingsView /></ReminderProvider>);
  await waitFor(() => expect(screen.getByText('Meal reminders on')).toBeTruthy());
  await waitFor(() => expect(replace.mock.calls.some(([id, jobs]) => id === 'reminder-owner' && jobs.some(job => job.kind === 'meal'))).toBe(true));
  replace.mockClear();
  read.mockImplementationOnce(async (_id, options) => {
    if (options?.throwOnError) throw new Error('Storage temporarily unavailable');
    return { meals: false, trial: false };
  });
  await act(async () => { foreground?.('active'); });
  await waitFor(() => expect(read.mock.calls.filter(([id]) => id === 'reminder-owner')).toHaveLength(2));
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('Meal reminders on')).toBeTruthy();
  expect(replace.mock.calls.some(([id, jobs]) => id === 'reminder-owner' && jobs.length === 0)).toBe(false);
});

test('switching accounts clears prior meal reminders when the new account storage read fails', async () => {
  mockAccountId = 'reminder-owner';
  const read = jest.mocked(readReminderPreferences);
  const replace = jest.mocked(replaceReminders);
  read.mockResolvedValue({ meals: true, trial: false });
  const screen = render(<ReminderProvider><SettingsView /></ReminderProvider>);
  await waitFor(() => expect(screen.getByText('Meal reminders on')).toBeTruthy());
  await waitFor(() => expect(replace.mock.calls.some(([id, jobs]) => id === 'reminder-owner' && jobs.some(job => job.kind === 'meal'))).toBe(true));
  replace.mockClear();
  mockAccountId = 'next-owner';
  read.mockImplementationOnce(async (_id, options) => {
    if (options?.throwOnError) throw new Error('Storage temporarily unavailable');
    return { meals: false, trial: false };
  });
  await act(async () => { mockAuthListener?.('SIGNED_IN', { user: { id: 'next-owner' } }); });
  await waitFor(() => expect(read).toHaveBeenCalledWith('next-owner', { throwOnError: true }));
  expect(screen.getByText('Meal reminders off')).toBeTruthy();
  expect(reconcileReminderOwnership).toHaveBeenCalledWith('next-owner');
  expect(reconcileDevTrialReminderOwnership).toHaveBeenCalledWith('next-owner');
  expect(replace).not.toHaveBeenCalledWith(null, []);
});

test('cold launch read failure preserves the current account scheduled jobs', async () => {
  mockAccountId = 'reminder-owner';
  const read = jest.mocked(readReminderPreferences);
  const replace = jest.mocked(replaceReminders);
  read.mockImplementation(async (id, options) => {
    if (id === 'reminder-owner' && options?.throwOnError) throw new Error('Storage temporarily unavailable');
    return { meals: false, trial: false };
  });
  const screen = render(<ReminderProvider><SettingsView /></ReminderProvider>);
  await waitFor(() => expect(read).toHaveBeenCalledWith('reminder-owner', { throwOnError: true }));
  expect(screen.getByText('Meal reminders off')).toBeTruthy();
  expect(reconcileReminderOwnership).toHaveBeenCalledWith('reminder-owner');
  expect(replace).not.toHaveBeenCalledWith(null, []);
});

test('unresolved native identity preserves trial notices while still scheduling requested meal reminders', async () => {
  const now = Date.now();
  mockCustomerInfoResult = null;
  jest.mocked(readReminderPreferences).mockResolvedValue({ meals: true, trial: true });
  const replace = jest.mocked(replaceReminders);
  const screen = render(<ReminderProvider><SettingsView /></ReminderProvider>);
  await waitFor(() => expect(readReminderPreferences).toHaveBeenCalledWith('reminder-owner', { throwOnError: true }));
  await act(async () => { await Promise.resolve(); });
  await waitFor(() => expect(replace.mock.calls.some(([id, jobs, retain]) =>
    id === 'reminder-owner' && retain === 'current-account-trial' && jobs.some(job => job.kind === 'meal'))).toBe(true));
  mockCustomerInfo.entitlements.all.pro = {
    isActive: true, periodType: 'TRIAL', willRenew: true,
    latestPurchaseDate: new Date(now).toISOString(),
    expirationDate: new Date(now + 7 * 24 * 3_600_000).toISOString(),
  } as typeof mockCustomerInfo.entitlements.all.pro;
  try {
    mockCustomerInfoResult = mockCustomerInfo;
    screen.rerender(<ReminderProvider><SettingsView /></ReminderProvider>);
    await waitFor(() => expect(replace.mock.calls.some(([id, jobs]) =>
      id === 'reminder-owner' && jobs.some(job => job.kind === 'trial'))).toBe(true));
  } finally { mockCustomerInfo.entitlements.all.pro = { isActive: true }; }
});

test('an unknown entitlement at boot preserves the account trial request until native identity settles', async () => {
  mockEntitled = null;
  mockCustomerInfoResult = null;
  jest.mocked(readReminderPreferences).mockResolvedValue({ meals: false, trial: true });
  const replace = jest.mocked(replaceReminders);
  const screen = render(<ReminderProvider><SettingsView /></ReminderProvider>);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('reminder-owner', [], 'current-account-trial'));
  expect(replace.mock.calls.some(([id, , retain]) => id === 'reminder-owner' && retain === undefined)).toBe(false);
  mockEntitled = false;
  screen.rerender(<ReminderProvider><SettingsView /></ReminderProvider>);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('reminder-owner', [], 'current-account-trial'));
});

test('a resolved inactive native subscription removes stale trial requests but retains a presented notice', async () => {
  mockCustomerInfoResult = { entitlements: { all: { pro: { isActive: false } } } };
  jest.mocked(readReminderPreferences).mockResolvedValue({ meals: false, trial: true });
  const replace = jest.mocked(replaceReminders);
  render(<ReminderProvider><SettingsView /></ReminderProvider>);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('reminder-owner', [], 'presented-current-account-trial'));
  expect(replace.mock.calls.some(([, , retain]) => retain === 'current-account-trial')).toBe(false);
});

test('foreground recovery retries failed account ownership cleanup', async () => {
  const read = jest.mocked(readReminderPreferences);
  const reconcile = jest.mocked(reconcileReminderOwnership);
  read.mockResolvedValue({ meals: true, trial: false });
  let foreground: ((state: string) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    foreground = listener as (state: string) => void;
    return { remove() {} } as ReturnType<typeof AppState.addEventListener>;
  });
  const screen = render(<ReminderProvider><SettingsView /></ReminderProvider>);
  await waitFor(() => expect(screen.getByText('Meal reminders on')).toBeTruthy());
  await waitFor(() => expect(reconcile).toHaveBeenCalledWith('reminder-owner'));
  reconcile.mockImplementationOnce(async () => { throw new Error('Notification query unavailable'); });
  read.mockImplementation(async (id, options) => {
    if (id === 'next-owner' && options?.throwOnError) throw new Error('Storage temporarily unavailable');
    return { meals: true, trial: false };
  });
  await act(async () => { mockAuthListener?.('SIGNED_IN', { user: { id: 'next-owner' } }); });
  await waitFor(() => expect(read).toHaveBeenCalledWith('next-owner', { throwOnError: true }));
  expect(reconcile.mock.calls.filter(([id]) => id === 'next-owner')).toHaveLength(1);
  await act(async () => { foreground?.('active'); });
  await waitFor(() => expect(reconcile.mock.calls.filter(([id]) => id === 'next-owner')).toHaveLength(2));
});


describe('no in-app toggle: iOS notification permission is the only control', () => {
  const view = () => render(<ReminderProvider><SettingsView /></ReminderProvider>);
  beforeEach(() => { jest.mocked(readReminderPreferences).mockResolvedValue({ meals: false, trial: false }); });

  test('granted permission with no stored choice turns both reminders on once', async () => {
    jest.mocked(hasStoredReminderPreferences).mockResolvedValue(false);
    view();
    await waitFor(() => expect(saveReminderPreferences).toHaveBeenCalledWith('reminder-owner', { meals: true, trial: true }));
    expect(saveReminderPreferences).toHaveBeenCalledTimes(1);
  });

  test('denied permission never enables reminders', async () => {
    jest.mocked(hasStoredReminderPreferences).mockResolvedValue(false);
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'denied' } as Notifications.NotificationPermissionsStatus);
    view();
    await waitFor(() => expect(Notifications.getPermissionsAsync).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(saveReminderPreferences).not.toHaveBeenCalled();
  });

  test('an existing stored choice is never overwritten', async () => {
    view();
    await waitFor(() => expect(hasStoredReminderPreferences).toHaveBeenCalledWith('reminder-owner'));
    await act(async () => { await Promise.resolve(); });
    expect(saveReminderPreferences).not.toHaveBeenCalled();
  });
});

test('only a known non-subscriber is planned the generic nudge (#959)', async () => {
  jest.mocked(readReminderPreferences).mockResolvedValue({ meals: false, trial: false });
  const replace = jest.mocked(replaceReminders);
  const planFor = async (entitled: boolean | null) => {
    replace.mockClear();
    mockEntitled = entitled;
    mockCustomerInfoResult = entitled === false ? null : mockCustomerInfo;
    const screen = render(<ReminderProvider><SettingsView /></ReminderProvider>);
    // Wait for the resolved account: earlier calls are made before sign-in state loads.
    await waitFor(() => expect(replace.mock.calls.some(call => call[0] === 'reminder-owner')).toBe(true));
    const plan = replace.mock.calls.filter(call => call[0] === 'reminder-owner').at(-1)?.[1] ?? [];
    screen.unmount();
    return plan.map(reminder => reminder.kind);
  };
  expect(await planFor(false)).toEqual(['nudge', 'nudge', 'nudge', 'nudge']);
  expect(await planFor(null)).toEqual([]);
  expect(await planFor(true)).not.toContain('nudge');
});
