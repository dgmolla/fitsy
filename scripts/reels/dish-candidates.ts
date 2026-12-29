// Lists DEV restaurants near a point with every active dish's Fitsy macro estimate and photo link, for picking reel dishes.
// Read-only: one SELECT per table through the DEV read-only URL, which only infinitary-secrets-axi injects.
// Writes <folder>/dish-candidates.json and prints only counts, never the URL.
import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { assertDevDatabase } from '../lib/db-target-guard';

const [latArg, lngArg, milesArg, out] = process.argv.slice(2);
const lat = Number(latArg), lng = Number(lngArg), miles = Number(milesArg);
if (![lat, lng, miles].every(Number.isFinite) || !out || !isAbsolute(out)) {
  console.error('usage: dish-candidates.mjs <lat> <lng> <miles> <absolute output folder>');
  process.exit(2);
}
// The guard reads the URL's route, not its text, so a production route that carries the DEV ref elsewhere throws before connecting.
const url = assertDevDatabase(process.env.DEV_DB_READONLY_URL);

async function main(folder: string) {
  const dLat = miles / 69.0, dLng = miles / (69.0 * Math.cos((lat * Math.PI) / 180));
  const db = new PrismaClient({ datasourceUrl: url });
  try {
    const restaurants = await db.restaurant.findMany({
      where: { lat: { gte: lat - dLat, lte: lat + dLat }, lng: { gte: lng - dLng, lte: lng + dLng } },
      select: {
        id: true, name: true, brand: true, address: true, lat: true, lng: true, cuisineTags: true, chainFlag: true,
        rating: true, userRatingCount: true, priceLevel: true, menuKind: true, photoUrl: true, photoSource: true,
        menuItems: {
          where: { retiredAt: null, calories: { not: null } },
          select: { id: true, name: true, description: true, section: true, price: true, photoUrl: true, calories: true, proteinG: true, carbsG: true, fatG: true },
        },
      },
    });
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'dish-candidates.json'), JSON.stringify({ center: { lat, lng, miles }, restaurants }, null, 1));
    process.stdout.write(`dish-candidates: ${restaurants.length} restaurants, ${restaurants.reduce((n, r) => n + r.menuItems.length, 0)} dishes\n`);
  } finally {
    await db.$disconnect();
  }
}

main(out).catch((e) => { console.error(e); process.exit(1); });
