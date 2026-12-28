// Intent: a price limit tapped while its list's Modal faded in did nothing,
// because iOS drops every touch until the Modal's presentation has finished.
jest.unmock('react-native');

import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import { PriceFilterButton } from './PriceFilter';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

// Native iOS sends onShow when the Modal's fade-in presentation has finished.
const finishPresenting = (screen: ReturnType<typeof render>) => fireEvent(screen.getByTestId('price-filter-modal'), 'show');

it('offers the price limits only once each opening of its modal has finished presenting', () => {
  const screen = render(<PriceFilterButton testID="map-price" />);
  fireEvent.press(screen.getByTestId('map-price'));
  expect(screen.getByTestId('price-filter-close')).toBeTruthy();
  expect(screen.queryByTestId('price-filter-list')).toBeNull();
  finishPresenting(screen);
  fireEvent.press(screen.getByTestId('price-option-25'));
  expect(within(screen.getByTestId('map-price')).getByText('Under $25')).toBeTruthy();

  fireEvent.press(screen.getByTestId('map-price'));
  expect(screen.queryByTestId('price-filter-list')).toBeNull();
  finishPresenting(screen);
  fireEvent.press(screen.getByTestId('price-option-any'));
  expect(within(screen.getByTestId('map-price')).getByText('Price')).toBeTruthy();
});
