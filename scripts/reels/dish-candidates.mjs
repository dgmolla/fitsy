#!/usr/bin/env node
// Lists DEV restaurants near a point with every active dish's Fitsy macro estimate and photo link, for picking reel dishes.
// Read-only: one SELECT per table through the DEV read-only URL, which only infinitary-secrets-axi injects.
// usage: node scripts/reels/dish-candidates.mjs <lat> <lng> <miles> <absolute output folder>
// Writes <folder>/dish-candidates.json and prints only counts, never the URL.
import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { databaseTarget, DEV_PROJECT_REF } from '../lib/db-target-guard.ts';

const [lat, lng, miles] = process.argv.slice(2, 5).map(Number);
const out = process.argv[5];
const url = process.env.DEV_DB_READONLY_URL ?? '';
if (![lat, lng, miles].every(Number.isFinite) || !out || !isAbsolute(out)) {
  console.error('usage: dish-candidates.mjs <lat> <lng> <miles> <absolute output folder>');
  process.exit(2);
}
// The URL's own route must name the DEV project; anything else, production included, is refused before connecting.
let ref;
try { ref = databaseTarget(url).ref; } catch { ref = undefined; }
if (ref !== DEV_PROJECT_REF) { console.error('dish-candidates: refusing a database URL that is not the DEV project'); process.exit(1); }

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
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'dish-candidates.json'), JSON.stringify({ center: { lat, lng, miles }, restaurants }, null, 1));
  console.log(`dish-candidates: ${restaurants.length} restaurants, ${restaurants.reduce((n, r) => n + r.menuItems.length, 0)} dishes`);
} finally {
  await db.$disconnect();
}
