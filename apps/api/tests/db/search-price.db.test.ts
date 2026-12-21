import { randomUUID } from 'node:crypto';

jest.setTimeout(30_000);
const describeIfDb = process.env['POSTGRES_PRISMA_URL'] ? describe : describe.skip;

// Intent (the dish price limit ask): with priceUnder, a restaurant's best match
// is its best macro match among priced dishes strictly below the limit, and a
// restaurant with none is left out; without it, results are as before.
describeIfDb('dish price limit (real PostgreSQL)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { prisma, findNearbyRestaurants } = require('../../lib/restaurantService') as typeof import('../../lib/restaurantService');
  const [mixed, pricey, unpriced] = [randomUUID(), randomUUID(), randomUUID()];
  const fit = { calories: 600, proteinG: 40, carbsG: 60, fatG: 20 };
  const off = { calories: 900, proteinG: 20, carbsG: 110, fatG: 40 };
  const params = { lat: -12, lng: 47, radiusMiles: 1, targets: { calories: 600, proteinG: 40 }, limit: 20 };

  const restaurant = (id: string, lngOffset: number, dishes: { name: string; price: number | null; macros: typeof fit; retiredAt?: Date }[]) =>
    prisma.restaurant.create({ data: { id, storeUuid: id, name: `Price fixture ${id}`, address: 'Isolated test fixture',
      lat: params.lat, lng: params.lng + lngOffset, cuisineTags: [], source: 'test',
      menuItems: { create: dishes.map(({ macros, ...dish }) => ({ ...dish, ...macros })) } } });

  beforeAll(async () => {
    await restaurant(mixed, 0, [
      { name: 'Steak plate', price: 24.5, macros: fit },
      { name: 'Chicken wrap', price: 9.75, macros: off },
      { name: 'Retired bargain bowl', price: 5, macros: fit, retiredAt: new Date('2026-01-01') },
      { name: 'Free sample', price: 0, macros: fit },
      { name: 'Market special', price: null, macros: fit },
    ]);
    await restaurant(pricey, 0.001, [{ name: 'Omakase', price: 15, macros: fit }]);
    await restaurant(unpriced, 0.002, [{ name: 'House bowl', price: null, macros: fit }]);
  });
  afterAll(async () => {
    await prisma.restaurant.deleteMany({ where: { id: { in: [mixed, pricey, unpriced] } } });
    await prisma.$disconnect();
  });

  const matches = async (priceUnder?: number) => Object.fromEntries(
    (await findNearbyRestaurants({ ...params, ...(priceUnder === undefined ? {} : { priceUnder }) })).data
      .map(row => [row.id, row.bestMatch?.price ?? null]));

  test('without a limit every restaurant keeps its closest macro match, priced or not', async () => {
    const all = await matches();
    expect(Object.keys(all).sort()).toEqual([mixed, pricey, unpriced].sort());
    expect(all[pricey]).toBe(15);
    expect(all[unpriced]).toBeNull();
  });

  test('a limit picks the cheaper match and leaves out restaurants without one', async () => {
    // $15.00 is not under $15; retired, $0 and unpriced dishes never qualify.
    expect(await matches(15)).toEqual({ [mixed]: 9.75 });
  });

  test('a higher limit brings back the closer match', async () => {
    expect(await matches(25)).toMatchObject({ [pricey]: 15 });
    expect(Object.keys(await matches(25)).sort()).toEqual([mixed, pricey].sort());
  });

  test('a limit below every price returns nothing', async () => {
    expect(await matches(5)).toEqual({});
  });
});
