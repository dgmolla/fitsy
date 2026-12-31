// Intent: the exit offer shows a real countdown and closes at 0:00.
jest.unmock('react-native');
import React from 'react';
import { act, render } from '@testing-library/react-native';
import { PaywallExitModals } from './PaywallExitModals';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));

const T0 = Date.parse('2026-12-30T20:00:00Z');
const base = { modal: 'discount' as const, discountPercent: 25, regularPrice: '$39.99', discountPrice: '$29.99', periodShort: 'year', discountDisclosure: 'Fitsy Pro.', trialAvailable: false,
  onClose: jest.fn(), onClaimDiscount: jest.fn(), onDeclineDiscount: jest.fn(), onStartTrial: jest.fn(), onMaybeLater: jest.fn() };

beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(T0); });
afterEach(() => jest.useRealTimers());

test('the clock counts down each second and reports expiry exactly once at 00:00', () => {
  const onOfferExpired = jest.fn();
  const screen = render(<PaywallExitModals {...base} offerEndsAt={T0 + 3_000} onOfferExpired={onOfferExpired} />);
  expect(screen.getByTestId('paywall-discount-clock').props.children).toBe('25% off ends in 00:03');
  expect(screen.getByTestId('paywall-discount-regular').props.children).toBe('$39.99');
  expect(screen.getByTestId('paywall-discount-price').props.children).toBe('$29.99');
  act(() => { jest.advanceTimersByTime(2_000); });
  expect(screen.getByTestId('paywall-discount-clock').props.children).toBe('25% off ends in 00:01');
  expect(onOfferExpired).not.toHaveBeenCalled();
  act(() => { jest.advanceTimersByTime(1_000); });
  expect(onOfferExpired).toHaveBeenCalledTimes(1);
  act(() => { jest.advanceTimersByTime(3_000); });
  expect(onOfferExpired).toHaveBeenCalledTimes(1);
});

test('the goodbye screen shows no clock', () => {
  const screen = render(<PaywallExitModals {...base} modal="goodbye" offerEndsAt={null} onOfferExpired={jest.fn()} />);
  expect(screen.queryByTestId('paywall-discount-clock')).toBeNull();
});
