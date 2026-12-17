import type { MenuItemMacros } from '@fitsy/shared';
import type { MacroValues } from '@/lib/macroPresets';

/** Match percentage of a dish's macros against the user's per-meal targets; -1 when there is nothing to compare. */
export function computeMatchPct(item: { macros: MenuItemMacros | null }, targets: MacroValues | null): number {
  if (!targets || !item.macros) return -1;
  const t = {
    calories: targets.calories ? Number(targets.calories) : 0,
    protein: targets.protein ? Number(targets.protein) : 0,
    carbs: targets.carbs ? Number(targets.carbs) : 0,
    fat: targets.fat ? Number(targets.fat) : 0,
  };
  const dims: { target: number; actual: number }[] = [];
  if (t.calories > 0) dims.push({ target: t.calories, actual: item.macros.calories });
  if (t.protein > 0) dims.push({ target: t.protein, actual: item.macros.proteinG });
  if (t.carbs > 0) dims.push({ target: t.carbs, actual: item.macros.carbsG });
  if (t.fat > 0) dims.push({ target: t.fat, actual: item.macros.fatG });
  if (dims.length === 0) return -1;
  const avgError = dims.reduce((sum, d) => sum + Math.abs(d.actual - d.target) / d.target, 0) / dims.length;
  return Math.max(0, Math.round((1 - avgError) * 100));
}
