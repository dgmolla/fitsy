import { computeMatchPct } from './matchPct';

// Intent: Saved and the restaurant menu show the same match % (FIT-34 saved-redesign).
const macros = { calories: 600, proteinG: 40, carbsG: 60, fatG: 20, confidence: 'HIGH' as const, hadPhoto: false, estimatedAt: '2026-01-01T00:00:00Z' };
const targets = { calories: '500', protein: '50', carbs: '60', fat: '20' };

test('averages the relative error across set targets', () => {
  // errors: 100/500=0.2, 10/50=0.2, 0, 0 -> mean 0.1 -> 90
  expect(computeMatchPct({ macros }, targets)).toBe(90);
});
test('ignores blank targets', () => {
  expect(computeMatchPct({ macros }, { calories: '', protein: '50', carbs: '', fat: '' })).toBe(80);
});
test('is -1 without targets, macros, or any positive target', () => {
  expect(computeMatchPct({ macros }, null)).toBe(-1);
  expect(computeMatchPct({ macros: null }, targets)).toBe(-1);
  expect(computeMatchPct({ macros }, { calories: '', protein: '', carbs: '', fat: '' })).toBe(-1);
});
test('floors at 0 for a wildly different dish', () => {
  expect(computeMatchPct({ macros: { ...macros, calories: 5000, proteinG: 1, carbsG: 1, fatG: 1 } }, targets)).toBe(0);
});
