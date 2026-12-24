import { decodeMenuText } from './menuText';

// A DEV reel recording showed El Pollo Loco's top dish as "Tacos Al Carb&#243;n (3)".
test('decimal and hex character references decode, including one whose ampersand was encoded again', () => {
  expect(decodeMenuText('Tacos Al Carb&#243;n (3)')).toBe('Tacos Al Carbón (3)');
  expect(decodeMenuText('Tacos Al Carb&#xF3;n (3)')).toBe('Tacos Al Carbón (3)');
  expect(decodeMenuText('Tacos Al Carb&amp;#243;n (3)')).toBe('Tacos Al Carbón (3)');
});

test('a reference outside Unicode or naming a surrogate stays as written', () => {
  expect(decodeMenuText('Bowl &#1114112; &#xD800;')).toBe('Bowl &#1114112; &#xD800;');
});
