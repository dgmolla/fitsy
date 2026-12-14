/**
 * Citations for calorie/macro calculations shown in the app (Apple 1.4.1).
 * Each entry maps to a real number or method the code uses; do not invent sources.
 * URLs and bibliographic fields checked against PubMed/PMC/FAO/Health Canada/DGA
 * pages on 2026-12-14.
 */

export type HealthSource = {
  id: string;
  /** Short tappable label shown in the sheet. */
  label: string;
  /** One-line what this source supports in Fitsy. */
  supports: string;
  /** Bibliographic citation. */
  citation: string;
  url: string;
};

/**
 * Planning disclaimer shown with Sources (matches App Store listing / profile #953).
 */
export const MEDICAL_DISCLAIMER =
  'Nutrition values are estimates and approximate planning information, not medical advice.';

/**
 * Extra line for dish macros: estimates are model-based, not lab assays.
 * Intentionally not paired with a USDA citation — dish macros are not looked up
 * from FoodData Central in code.
 */
export const DISH_ESTIMATE_NOTE =
  'Dish nutrition and portion sizes are estimates for planning and can vary from restaurant to restaurant.';

export const HEALTH_SOURCES = [
  {
    id: 'mifflin-st-jeor',
    label: 'Mifflin et al. 1990',
    supports: 'Resting calorie estimate (Mifflin-St Jeor equation from height, weight, age, and sex).',
    citation: 'Mifflin MD, St Jeor ST, et al. A new predictive equation for resting energy expenditure in healthy individuals. Am J Clin Nutr. 1990;51(2):241-247.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/2305711/',
  },
  {
    id: 'fao-who-unu-pal',
    label: 'FAO/WHO/UNU 2004',
    supports: 'Estimating daily energy needs as resting expenditure multiplied by physical activity level (PAL).',
    citation: 'FAO/WHO/UNU. Human energy requirements: Report of a Joint FAO/WHO/UNU Expert Consultation. Rome: FAO; 2004. Chapter 5 (Physical activity level).',
    url: 'https://www.fao.org/4/y5686e/y5686e07.htm',
  },
  {
    id: 'activity-coefficients',
    label: 'Activity factors (clinical)',
    supports: 'Fitsy activity multipliers (1.2, 1.375, 1.55, 1.725) used with Mifflin-St Jeor — conventional clinical PA coefficients listed for Harris-Benedict / Mifflin-St Jeor style equations.',
    citation: 'Ramirez-Marrero FA, Edens KL, Joyner MJ, Curry TB. Predicted vs. Actual Resting Energy Expenditure and Activity Coefficients: Post-Gastric Bypass, Lean and Obese Women. Obes Control Ther. 2014;1(2):1-7. PMC4383286 (Table 1 PA coefficients 1.2–1.725).',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4383286/',
  },
  {
    id: 'amdr',
    label: 'DRI AMDR (Health Canada)',
    supports: "Fitsy's suggested default macro splits fall within adult AMDRs: carbohydrate 45–65%, protein 10–35%, fat 20–35% of energy (manual edits are not forced into these ranges).",
    citation: 'Health Canada. Dietary reference intakes tables: Reference values for macronutrients — Acceptable Macronutrient Distribution Ranges (AMDRs).',
    url: 'https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-macronutrients.html',
  },
  {
    id: 'dga-macros-energy',
    label: 'Dietary Guidelines 2020–2025',
    supports: 'Adult AMDR goals and converting macros to calories (protein and carbohydrate ≈ 4 kcal/g; fat ≈ 9 kcal/g).',
    citation: 'U.S. Department of Agriculture and U.S. Department of Health and Human Services. Dietary Guidelines for Americans, 2020-2025. 9th Edition.',
    url: 'https://www.dietaryguidelines.gov/sites/default/files/2020-12/Dietary_Guidelines_for_Americans_2020-2025.pdf',
  },
  {
    id: 'calorie-deficit',
    label: 'Dietary Guidelines 2015–2020',
    supports: 'Starting calorie adjustment for weight loss (~500–750 kcal/day reduction guidance that informs Fitsy’s lose-fat offset of −500 kcal; build-muscle +250 kcal and the 3.5 meals/day split are product defaults).',
    citation: 'U.S. Department of Health and Human Services and U.S. Department of Agriculture. 2015–2020 Dietary Guidelines for Americans. 8th Edition (calorie balance / weight management).',
    url: 'https://www.dietaryguidelines.gov/sites/default/files/2019-05/2015-2020_Dietary_Guidelines.pdf',
  },
] as const satisfies readonly HealthSource[];

export type HealthSourceId = (typeof HEALTH_SOURCES)[number]['id'];

export function healthSourceUrls(): readonly string[] {
  return HEALTH_SOURCES.map((source) => source.url);
}
