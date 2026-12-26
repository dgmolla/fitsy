import { Prisma, PrismaClient } from "@prisma/client";
import { assertRuntimeDatabase } from "../../../scripts/lib/db-target-guard";
import { hasTargets } from "./macroScoring";
import { macroScoreSumSql, macroQualificationSql } from "./macroScoreSql";
import { shuffleSearchOrder } from './shuffleSearch';
import { nearbyBoundarySql, nearbyDistanceSql, restaurantQuerySql } from "./restaurantQuerySql";
import { restaurantCursorContext, type RestaurantSearchContext } from './restaurantCursorContext';
import { decodeMenuText, macroWinnerSqlOrder } from "@fitsy/shared";
import { type RestaurantResult, type MenuResponse } from "@fitsy/shared";

import { getMenuPage, type MenuPageOptions } from "./restaurantMenuService";

// ─── Prisma singleton ─────────────────────────────────────────────────────────

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  fitsyPrismaDatasourceUrl: string | undefined;
};

const datasourceUrl = assertRuntimeDatabase(process.env["POSTGRES_PRISMA_URL"]);
export const prisma: PrismaClient =
  (globalForPrisma.fitsyPrismaDatasourceUrl === datasourceUrl ? globalForPrisma.prisma : undefined) ?? new PrismaClient({ datasourceUrl });

if (process.env["NODE_ENV"] !== "production") {
  globalForPrisma.prisma = prisma;
  globalForPrisma.fitsyPrismaDatasourceUrl = datasourceUrl;
}

// ─── Ranking config ───────────────────────────────────────────────────────────

/**
 * Weight applied to `distanceMiles` when combining macro-fit score with
 * proximity. When the user has targets the ORDER BY is
 * `scoreSum + DISTANCE_WEIGHT * distanceMiles` — so macro fit drives the
 * ranking and distance only breaks near-ties.
 *
 * `scoreSum` is a sum of normalized squared diffs (typical range 0–2 within
 * the radius); `distanceMiles` ranges 0–`radiusMiles`. At the default `0.05`,
 * a full 3-mi traversal adds 0.15 to the composite — enough to break ties
 * between similarly-fitting items, but far less than the gap between a real
 * macro match and a wildly-off item (which sits at scoreSum ~2+).
 */
const RAW_DISTANCE_WEIGHT = process.env["SEARCH_DISTANCE_WEIGHT"];
export const DISTANCE_WEIGHT: number =
  RAW_DISTANCE_WEIGHT !== undefined && !Number.isNaN(Number(RAW_DISTANCE_WEIGHT))
    ? Number(RAW_DISTANCE_WEIGHT)
    : 0.05;

// ─── Query params ─────────────────────────────────────────────────────────────

export interface NearbyRestaurantsParams extends RestaurantSearchContext {
  /** Public provenance label for the guided sample only; legacy responses stay unchanged. */
  includeNutritionBasis?: boolean;
  limit: number;
  /**
   * Decoded cursor — { id, orderKey } from the last item on the previous
   * page. `orderKey` matches the composite sort expression
   * (`scoreSum + DISTANCE_WEIGHT * distance` with targets, distance-only
   * without). Legacy cursors encoded as { id, distanceMiles } still decode
   * correctly — see decodeCursor.
   */
  cursor?: PaginationCursor | undefined;
}

// ─── Cursor encoding ──────────────────────────────────────────────────────────

export interface PaginationCursor {
  id: string;
  /** The active sort key for the row: seeded shuffle, composite score, or distance. */
  orderKey: number;
  /** Exact PostgreSQL float representation, preserved across Prisma's JSON transport. */
  orderKeyText?: string;
  /** Kept for backward compat with cursors encoded before composite ranking. */
  distanceMiles?: number;
  context?: string;
  shuffleSeed?: string;
}

export function encodeCursor(cursor: PaginationCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64");
}

export function decodeCursor(raw: string): PaginationCursor | null {
  try {
    const json = Buffer.from(raw, "base64").toString("utf8");
    const parsed = JSON.parse(json) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as { id?: unknown }).id === "string"
    ) {
      const obj = parsed as { id: string; orderKey?: unknown; orderKeyText?: unknown; distanceMiles?: unknown; context?: unknown; shuffleSeed?: unknown };
      // Prefer `orderKey`; fall back to legacy `distanceMiles`.
      const rawKey =
        typeof obj.orderKey === "number" && isFinite(obj.orderKey)
          ? obj.orderKey
          : typeof obj.distanceMiles === "number" && isFinite(obj.distanceMiles)
            ? obj.distanceMiles
            : null;
      if (rawKey === null) return null;
      const out: PaginationCursor = { id: obj.id, orderKey: rawKey };
      if (obj.shuffleSeed !== undefined) {
        if (typeof obj.shuffleSeed !== 'string' || !obj.shuffleSeed.trim() || obj.shuffleSeed.length > 100) return null;
        out.shuffleSeed = obj.shuffleSeed;
      }
      if (obj.context !== undefined) {
        if (typeof obj.context !== 'string' || !/^[a-f0-9]{64}$/.test(obj.context)) return null;
        out.context = obj.context;
      }
      if (obj.orderKeyText !== undefined) {
        if (typeof obj.orderKeyText !== "string" || !/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(obj.orderKeyText)
          || !Number.isFinite(Number(obj.orderKeyText))
          || (Number(obj.orderKeyText) === 0 && /[1-9]/.test(obj.orderKeyText.split(/e/i)[0]!))) return null;
        out.orderKeyText = obj.orderKeyText;
      }
      if (typeof obj.distanceMiles === "number" && isFinite(obj.distanceMiles)) {
        out.distanceMiles = obj.distanceMiles;
      }
      return out;
    }
    return null;
  } catch {
    return null;
  }
}

// ─── Price level helpers ──────────────────────────────────────────────────────

const PRICE_LEVEL_ORDER = ["$", "$$", "$$$", "$$$$"] as const;

function allowedPriceLevels(maxPriceLevel: string): string[] {
  const idx = PRICE_LEVEL_ORDER.indexOf(
    maxPriceLevel as (typeof PRICE_LEVEL_ORDER)[number],
  );
  return idx >= 0
    ? (PRICE_LEVEL_ORDER.slice(0, idx + 1) as unknown as string[])
    : (PRICE_LEVEL_ORDER as unknown as string[]);
}

// ─── Raw row shape returned by the DISTINCT ON query ──────────────────────────

export interface ScoredRow {
  restaurantId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  cuisineTags: string[];
  chainFlag: boolean;
  photoUrl: string | null;
  rating: number | null;
  priceLevel: string | null;
  dietaryOptions: string[];
  menuItemId: string;
  itemName: string;
  price: number | null;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  confidence: "HIGH" | "MEDIUM" | "LOW" | null;
  source: string | null;
  scoreSum: number;
  distanceMiles: number;
  /** Active sort key — composite (scoreSum + w·distance) or distance-only. */
  orderKey: number;
  orderKeyText?: string;
}

// ─── Service: GET /api/restaurants ───────────────────────────────────────────

export async function findNearbyRestaurants(
  params: NearbyRestaurantsParams,
): Promise<{ data: RestaurantResult[]; total: number; nextCursor: string | null }> {
  const {
    lat,
    lng,
    radiusMiles,
    targets,
    cuisineType,
    chainOnly,
    dietary,
    maxPriceLevel,
    minRating,
    priceUnder,
    query,
    limit,
    cursor,
    shuffle,
  } = params;

  const startMs = Date.now();

  const targetsActive = hasTargets(targets);
  const cursorContext = restaurantCursorContext(params);

  // Dynamic filter fragments — composed via Prisma.sql for safe parameter binding.
  const filterFrags: Prisma.Sql[] = [];
  if (cuisineType !== undefined) {
    filterFrags.push(Prisma.sql`AND ${cuisineType} = ANY(r."cuisineTags")`);
  }
  if (chainOnly !== undefined) {
    filterFrags.push(Prisma.sql`AND r."chainFlag" = ${chainOnly}`);
  }
  if (dietary !== undefined) {
    filterFrags.push(
      Prisma.sql`AND ${`has_${dietary}`} = ANY(r."dietaryOptions")`,
    );
  }
  if (maxPriceLevel !== undefined) {
    filterFrags.push(
      Prisma.sql`AND r."priceLevel" IN (${Prisma.join(allowedPriceLevels(maxPriceLevel))})`,
    );
  }
  if (minRating !== undefined) {
    filterFrags.push(Prisma.sql`AND r.rating >= ${minRating}`);
  }
  // A dish filter, not a restaurant one: it narrows the candidates for the best
  // match, and the lateral join then drops restaurants left without any.
  const priceFilter = priceUnder !== undefined
    ? Prisma.sql`AND m.price > 0 AND m.price < ${priceUnder}::double precision`
    : Prisma.empty;
  const textQuery = restaurantQuerySql(query);
  // Query intent is decided once over the area, before macro targets or filters.
  const queryContext = textQuery.active ? Prisma.sql`SELECT EXISTS (
    SELECT 1 FROM "MenuItem" mi JOIN "Restaurant" qr ON qr.id = mi."restaurantId"
    WHERE ${nearbyBoundarySql(lat, lng, radiusMiles, 'qr')}
      AND mi."retiredAt" IS NULL AND mi.calories IS NOT NULL AND mi."proteinG" IS NOT NULL
      AND mi."carbsG" IS NOT NULL AND mi."fatG" IS NOT NULL
      AND ${textQuery.dish('mi')}
  ) AS "hasDishMatches"` : Prisma.sql`SELECT false AS "hasDishMatches"`;
  const menuQueryFilter = textQuery.active ? Prisma.sql`AND ${textQuery.matches(
    Prisma.sql`(SELECT "hasDishMatches" FROM query_context)`, textQuery.dish(),
    Prisma.sql`(${textQuery.restaurant()} OR ${textQuery.cuisine()})`, textQuery.exactRestaurant(),
  )}` : Prisma.empty;
  // Shared distance expression — reused in SELECT, ORDER BY, and the cursor
  // WHERE filter so all three agree exactly.
  const distanceExpr = nearbyDistanceSql(lat, lng);

  // Composite ranking expression. When the user has targets, ordering is
  // `scoreSum + DISTANCE_WEIGHT * distance` so good macro matches a bit
  // farther away beat poor matches next door. With no active targets, falls
  // back to distance so we don't tie every row on scoreSum=0.
  const orderKeyExpr: Prisma.Sql = shuffle ? shuffleSearchOrder(shuffle) : Prisma.sql`(CASE WHEN ${targetsActive}::boolean
        THEN best."scoreSum" + ${DISTANCE_WEIGHT}::double precision * ${distanceExpr}
        ELSE ${distanceExpr}
      END)`;

  // Cursor tie-break: page by (orderKey ASC, id ASC). Only rows strictly
  // after the cursor's (orderKey, id) pass. Aliases from SELECT aren't
  // visible in WHERE, so the expression is repeated here.
  if (cursor !== undefined) {
    filterFrags.push(Prisma.sql`AND (
      ${orderKeyExpr} > ${cursor.orderKeyText ?? cursor.orderKey}::double precision
      OR (
        ${orderKeyExpr} = ${cursor.orderKeyText ?? cursor.orderKey}::double precision
        AND r.id > ${cursor.id}
      )
    )`);
  }
  const filters = filterFrags.length > 0 ? Prisma.join(filterFrags, " ") : Prisma.empty;

  // Match score: sum of normalized squared diffs for each active target dimension.
  // When a target is NULL/0, its term contributes 0 — so "no targets" falls through
  // to sort by a tiebreaker (menu item id) inside each restaurant.
  //
  // The inner LATERAL reads macros directly from MenuItem (denormalized in
  // pipeline-utils.ts and audited daily by /api/internal/audit-macro-drift),
  // so it never joins MacroEstimate at the per-item level — a ~100× saving
  // on the hot path. Limit restaurants first, then select one winning
  // estimate per result so multiple sources cannot duplicate restaurants
  // or consume page slots. Confidence follows the same source as detail.
  const rows = await prisma.$queryRaw<ScoredRow[]>`
    WITH query_context AS MATERIALIZED (${queryContext}), ranked AS MATERIALIZED (
    SELECT
      r.id            AS "restaurantId",
      r.name          AS name,
      r.address       AS address,
      r.lat           AS lat,
      r.lng           AS lng,
      r."cuisineTags" AS "cuisineTags",
      r."chainFlag"   AS "chainFlag",
      r."photoUrl"    AS "photoUrl",
      r.rating        AS rating,
      r."priceLevel"  AS "priceLevel",
      r."dietaryOptions" AS "dietaryOptions",
      best."menuItemId",
      best."itemName",
      best.price,
      best.calories,
      best."proteinG",
      best."carbsG",
      best."fatG",
      best."scoreSum",
      ${distanceExpr} AS "distanceMiles",
      ${orderKeyExpr} AS "orderKey"
    FROM "Restaurant" r
    CROSS JOIN LATERAL (
      SELECT
        m.id            AS "menuItemId",
        m.name          AS "itemName",
        m.price         AS price,
        m.calories      AS calories,
        m."proteinG"    AS "proteinG",
        m."carbsG"      AS "carbsG",
        m."fatG"        AS "fatG",
        ${macroScoreSumSql(targets)}               AS "scoreSum"
      FROM "MenuItem" m
      WHERE m."restaurantId" = r.id AND m."retiredAt" IS NULL
        AND m.calories IS NOT NULL AND m."proteinG" IS NOT NULL
        AND m."carbsG" IS NOT NULL AND m."fatG" IS NOT NULL
        ${menuQueryFilter}
        ${priceFilter}
        ${shuffle ? Prisma.sql`AND ${macroQualificationSql(targets)}` : Prisma.empty}
      ORDER BY "scoreSum" ASC, m.id ASC
      LIMIT 1
    ) AS best
    WHERE ${nearbyBoundarySql(lat, lng, radiusMiles)}
      ${filters}
    ORDER BY "orderKey" ASC, r.id ASC
    LIMIT ${limit}
    )
    SELECT ranked.*, ranked."orderKey"::text AS "orderKeyText", e.confidence, e.source
    FROM ranked
    LEFT JOIN LATERAL (
      SELECT e.confidence, e.source FROM "MacroEstimate" e
      WHERE e."menuItemId" = ranked."menuItemId"
      ORDER BY ${Prisma.raw(macroWinnerSqlOrder("e"))}
      LIMIT 1
    ) e ON true
    ORDER BY ranked."orderKey" ASC, ranked."restaurantId" ASC
  `;

  const total = rows.length;
  const paginated = rows;

  // Compute nextCursor from the final row when this page was full. A partial
  // page (fewer rows than the requested limit) means we've exhausted the
  // result set — emit null so the client stops paginating.
  const lastRow = paginated[paginated.length - 1];
  const nextCursor =
    paginated.length === limit && lastRow !== undefined
      ? encodeCursor({
          id: lastRow.restaurantId,
          orderKey: lastRow.orderKey,
          ...(lastRow.orderKeyText ? { orderKeyText: lastRow.orderKeyText } : {}),
          distanceMiles: lastRow.distanceMiles,
          ...(cursorContext ? { context: cursorContext } : {}),
          ...(shuffle ? { shuffleSeed: shuffle.seed } : {}),
        })
      : null;

  const data = paginated.map(r => restaurantResultFromRow(r, targetsActive, !!params.includeNutritionBasis));

  const totalMs = Date.now() - startMs;

  console.log(
    JSON.stringify({
      event: "search_query",
      restaurants: total,
      hasTargets: targetsActive,
      totalMs,
      paginated: cursor !== undefined,
    }),
  );

  return { data, total, nextCursor };
}

export function restaurantResultFromRow(r: ScoredRow, targetsActive: boolean, includeNutritionBasis: boolean): RestaurantResult {
  return {
    id: r.restaurantId,
    name: r.name,
    address: r.address,
    lat: r.lat,
    lng: r.lng,
    distanceMiles: Math.round(r.distanceMiles * 100) / 100,
    cuisineTags: r.cuisineTags,
    chainFlag: r.chainFlag,
    ...(r.photoUrl ? { photoUrl: r.photoUrl } : {}),
    ...(r.rating !== null ? { rating: r.rating } : {}),
    ...(r.priceLevel !== null ? { priceLevel: r.priceLevel } : {}),
    ...(r.dietaryOptions.length > 0 ? { dietaryOptions: r.dietaryOptions } : {}),
    bestMatch: {
      menuItemId: r.menuItemId,
      name: decodeMenuText(r.itemName),
      ...(r.price !== null ? { price: r.price } : {}),
      calories: r.calories,
      proteinG: r.proteinG,
      carbsG: r.carbsG,
      fatG: r.fatG,
      confidence: r.confidence ?? "LOW",
      ...(includeNutritionBasis ? { nutritionBasis: r.source === "merchant" || r.source === "official" ? "published" as const : "estimated" as const } : {}),
      matchScore: targetsActive
        ? Math.round(Math.sqrt(r.scoreSum) * 10000) / 10000
        : null,
    },
  };
}

// ─── Service: GET /api/restaurants/[id]/menu ──────────────────────────────────

export async function getRestaurantMenu(
  restaurantId: string,
  options: MenuPageOptions = {},
): Promise<MenuResponse | null> {
  return getMenuPage(prisma, restaurantId, options);
}
