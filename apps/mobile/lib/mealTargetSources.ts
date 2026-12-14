/**
 * Sources behind the per-meal estimates on the onboarding targets screen
 * (Apple Guideline 1.4.1). Each entry maps to code in
 * packages/shared/src/utils/macroTargets.ts, so cite only what the numbers use.
 */
export interface MealTargetSource {
  id: string;
  title: string;
  usedFor: string;
  url: string;
}

export const MEAL_TARGET_SOURCES: readonly MealTargetSource[] = [
  {
    id: 'mifflin',
    title: 'Mifflin-St Jeor equation',
    usedFor: 'Estimates daily resting energy from your age, height, weight and sex. Mifflin MD, St Jeor ST, et al. Am J Clin Nutr, 1990.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/2305711/',
  },
  {
    id: 'activity',
    title: 'Activity multipliers',
    usedFor: 'Scales resting energy by your activity level (1.2 to 1.725). Ramirez-Marrero FA, et al., 2014.',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4383286/',
  },
  {
    id: 'amdr',
    title: 'Macronutrient ranges (Health Canada)',
    usedFor: 'Acceptable ranges for the share of energy from protein, carbs and fat that your split stays within.',
    url: 'https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-macronutrients.html',
  },
  {
    id: 'dga-2020',
    title: 'Dietary Guidelines for Americans 2020-2025',
    usedFor: 'Macronutrient ranges and the energy per gram used for calories: 4 for protein and carbs, 9 for fat.',
    url: 'https://www.dietaryguidelines.gov/sites/default/files/2020-12/Dietary_Guidelines_for_Americans_2020-2025.pdf',
  },
  {
    id: 'dga-2015',
    title: 'Dietary Guidelines for Americans 2015-2020',
    usedFor: 'Basis for the daily calorie deficit (500 kcal) when your goal is to lose fat.',
    url: 'https://www.dietaryguidelines.gov/sites/default/files/2019-05/2015-2020_Dietary_Guidelines.pdf',
  },
];

export const MEAL_TARGET_DISCLAIMER =
  'These are estimates for general information, not medical advice. Talk to a doctor or registered dietitian for personal guidance.';

export const MEAL_TARGET_FITSY_DEFAULTS =
  'Fitsy defaults, not from these sources: the split between protein, carbs and fat for each goal, the 250 kcal daily surplus for build muscle, and dividing your day into 3.5 meals to leave room for snacks.';
