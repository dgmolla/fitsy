import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { clampInsert } = require('../plugins/withMapsIndexClamp.cjs') as { clampInsert: (source: string) => string };
const airMap = join(dirname(require.resolve('react-native-maps/package.json')), 'ios/AirMaps/AIRMap.m');

describe('react-native-maps child insert clamp (#1115)', () => {
  it('clamps the real AIRMap.m insert so an index past the array count cannot abort', () => {
    const patched = clampInsert(readFileSync(airMap, 'utf8'));
    expect(patched).toContain('atIndex:MIN((NSUInteger) atIndex, _reactSubviews.count)];');
    expect(patched).not.toContain('insertObject:(UIView *)subview atIndex:(NSUInteger) atIndex];');
  });
  it('is idempotent when prebuild runs twice', () => {
    const once = clampInsert(readFileSync(airMap, 'utf8'));
    expect(clampInsert(once)).toBe(once);
  });
  it('fails loudly when a react-native-maps upgrade moves the line', () => {
    expect(() => clampInsert('// no insert here')).toThrow(/AIRMap\.m changed/);
  });
});
