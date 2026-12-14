import { HEALTH_SOURCES, MEDICAL_DISCLAIMER, healthSourceUrls } from './healthSources';

const EXPECTED_URLS = [
  'https://pubmed.ncbi.nlm.nih.gov/2305711/',
  'https://www.fao.org/4/y5686e/y5686e07.htm',
  'https://pmc.ncbi.nlm.nih.gov/articles/PMC4383286/',
  'https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-macronutrients.html',
  'https://www.dietaryguidelines.gov/sites/default/files/2020-12/Dietary_Guidelines_for_Americans_2020-2025.pdf',
  'https://www.dietaryguidelines.gov/sites/default/files/2019-05/2015-2020_Dietary_Guidelines.pdf',
] as const;

it('lists the exact citation URLs Apple reviewers can open for calorie and macro math', () => {
  expect(healthSourceUrls()).toEqual([...EXPECTED_URLS]);
  expect(new Set(healthSourceUrls()).size).toBe(EXPECTED_URLS.length);
  for (const url of EXPECTED_URLS) {
    expect(url.startsWith('https://')).toBe(true);
  }
});

it('keeps each source tied to a concrete Fitsy calculation with a real citation string', () => {
  expect(HEALTH_SOURCES.length).toBeGreaterThanOrEqual(5);
  for (const source of HEALTH_SOURCES) {
    expect(source.id.length).toBeGreaterThan(0);
    expect(source.label.length).toBeGreaterThan(0);
    expect(source.supports.length).toBeGreaterThan(20);
    expect(source.citation.length).toBeGreaterThan(40);
    expect(source.url).toMatch(/^https:\/\//);
  }
  expect(HEALTH_SOURCES.map((s) => s.id)).toEqual([
    'mifflin-st-jeor',
    'fao-who-unu-pal',
    'activity-coefficients',
    'amdr',
    'dga-macros-energy',
    'calorie-deficit',
  ]);
});

it('keeps the App Store medical disclaimer wording stable (#953)', () => {
  expect(MEDICAL_DISCLAIMER).toBe(
    'Nutrition values are estimates and approximate planning information, not medical advice.',
  );
});

it('attributes the activity-factor paper to Ramirez-Marrero et al. and softens AMDR claims', () => {
  const activity = HEALTH_SOURCES.find((source) => source.id === 'activity-coefficients');
  const amdr = HEALTH_SOURCES.find((source) => source.id === 'amdr');
  expect(activity?.citation).toContain('Ramirez-Marrero FA');
  expect(activity?.citation).not.toMatch(/Jaime/);
  expect(amdr?.supports).toMatch(/suggested default/i);
  expect(amdr?.supports).toMatch(/manual edits are not forced/i);
});
