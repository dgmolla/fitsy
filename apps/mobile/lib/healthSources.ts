/**
 * Citations for calorie/macro calculations shown in the app (Apple 1.4.1).
 * Each entry maps to a real number or method the code uses; do not invent sources.
 * URLs and bibliographic fields checked against PubMed/PMC/FAO/Health Canada/DGA
 * pages on 2026-12-14.
 */

export type HealthSource = {
  id: string;
  label: string;
  supports: string;
  citation: string;
  url: string;
};

export { DISH_ESTIMATE_NOTE, MEDICAL_DISCLAIMER } from './medicalDisclaimer';

export const HEALTH_SOURCES = [
  {
    id: 'mifflin-st-jeor',
    label: 'Mifflin et al. 1990',
    supports: 'Resting calorie estimate (Mifflin-St Jeor from height, weight, age, sex).',
    citation: 'Mifflin MD, St Jeor ST, et al. Am J Clin Nutr. 1990;51(2):241-247. PMID 2305711.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/2305711/',
  },
  {
    id: 'fao-who-unu-pal',
    label: 'FAO/WHO/UNU 2004',
    supports: 'Daily energy needs as resting expenditure × physical activity level (PAL).',
    citation: 'FAO/WHO/UNU. Human energy requirements. Rome: FAO; 2004. Chapter 5.',
    url: 'https://www.fao.org/4/y5686e/y5686e07.htm',
  },
  {
    id: 'activity-coefficients',
    label: 'Activity factors (clinical)',
    supports: 'Activity multipliers 1.2, 1.375, 1.55, 1.725 used with Mifflin-St Jeor.',
    citation: 'Ramirez-Marrero FA, et al. Obes Control Ther. 2014;1(2):1-7. PMC4383286 Table 1.',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4383286/',
  },
  {
    id: 'amdr',
    label: 'DRI AMDR (Health Canada)',
    supports: "Suggested default macros fall within adult AMDRs (carb 45–65%, protein 10–35%, fat 20–35%); manual edits are not forced.",
    citation: 'Health Canada. DRI tables: Acceptable Macronutrient Distribution Ranges (AMDRs).',
    url: 'https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-macronutrients.html',
  },
  {
    id: 'dga-macros-energy',
    label: 'Dietary Guidelines 2020–2025',
    supports: 'Adult AMDR goals and 4/4/9 kcal per gram for protein/carbs/fat.',
    citation: 'USDA and HHS. Dietary Guidelines for Americans, 2020-2025. 9th Edition.',
    url: 'https://www.dietaryguidelines.gov/sites/default/files/2020-12/Dietary_Guidelines_for_Americans_2020-2025.pdf',
  },
  {
    id: 'calorie-deficit',
    label: 'Dietary Guidelines 2015–2020',
    supports: 'Weight-loss calorie guidance (~500–750 kcal/day) informing the −500 lose-fat offset; +250 build-muscle and 3.5 meals/day are product defaults.',
    citation: 'HHS and USDA. 2015–2020 Dietary Guidelines for Americans. 8th Edition.',
    url: 'https://www.dietaryguidelines.gov/sites/default/files/2019-05/2015-2020_Dietary_Guidelines.pdf',
  },
] as const satisfies readonly HealthSource[];

export type HealthSourceId = (typeof HEALTH_SOURCES)[number]['id'];

export function healthSourceUrls(): readonly string[] {
  return HEALTH_SOURCES.map((source) => source.url);
}
