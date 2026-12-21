// ─── Mocks ────────────────────────────────────────────────────────────────────

const mockOptionalSubscription = jest.fn();
const mockFindNearbyRestaurants = jest.fn();

// The route requires authentication and checks the optional subscription. The entitlement logic itself is unit-tested in
// lib/subscription.test.ts; here we mock the gate so these tests focus on
// route behavior (happy path = authenticated AND entitled).
jest.mock("@/lib/subscription", () => ({
  optionalSubscription: mockOptionalSubscription,
}));

// Use the real cursor encode/decode but mock the DB-touching service entry.
jest.mock("@/lib/restaurantService", () => {
  const actual = jest.requireActual("@/lib/restaurantService");
  return {
    findNearbyRestaurants: mockFindNearbyRestaurants,
    encodeCursor: actual.encodeCursor,
    decodeCursor: actual.decodeCursor,
  };
});

import { GET } from "./route";
import { NextRequest, NextResponse } from "next/server";
import { encodeCursor } from "@/lib/restaurantService";
import { restaurantCursorContext } from "@/lib/restaurantCursorContext";

const VALID_PAYLOAD = { sub: "user-1", email: "alice@example.com" };
const ENTITLED = { payload: VALID_PAYLOAD, entitled: true };
const UNENTITLED = { payload: VALID_PAYLOAD, entitled: false };

beforeEach(() => {
  mockOptionalSubscription.mockReset();
  mockFindNearbyRestaurants.mockReset();
});

function makeRequest(query: Record<string, string> = {}, authHeader?: string): NextRequest {
  const url = new URL("http://localhost/api/restaurants");
  for (const [k, v] of Object.entries(query)) {
    url.searchParams.set(k, v);
  }
  const headers: Record<string, string> = {};
  if (authHeader !== undefined) {
    headers["Authorization"] = authHeader;
  }
  return new NextRequest(url.toString(), { method: "GET", headers });
}

// ─── Unentitled callers get a locked, not a blocked, response ─────────────────

describe("GET /api/restaurants — unentitled callers", () => {
  it("returns 401 without querying when the session is missing", async () => {
    mockOptionalSubscription.mockResolvedValue(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }));
    const response = await GET(makeRequest({ lat: '34', lng: '-118' }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
    expect(mockFindNearbyRestaurants).not.toHaveBeenCalled();
  });

  it("strips bestMatch on every row when authenticated but not subscribed", async () => {
    mockOptionalSubscription.mockResolvedValue(UNENTITLED);
    mockFindNearbyRestaurants.mockResolvedValue({
      data: [
        { id: "r1", bestMatch: { menuItemId: "mi1", name: "Bowl", calories: 500, proteinG: 40, carbsG: 30, fatG: 10, confidence: "HIGH", matchScore: 0.1 } },
        { id: "r2", bestMatch: null },
      ],
      total: 2,
      nextCursor: null,
    });

    const res = await GET(makeRequest({ lat: "34.0", lng: "-118.0" }, "Bearer valid.token"));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.every((r: { bestMatch: unknown }) => r.bestMatch === null)).toBe(true);
  });
});

// ─── Success ──────────────────────────────────────────────────────────────────

describe("GET /api/restaurants — success", () => {
  it("returns 200 with data and locked: false when authenticated and entitled", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);
    mockFindNearbyRestaurants.mockResolvedValue({ data: [], total: 0, nextCursor: null });

    const res = await GET(
      makeRequest({ lat: "34.05", lng: "-118.24" }, "Bearer valid.token"),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      data: [],
      meta: { total: 0, limit: 20, nextCursor: null, locked: false },
    });
    expect(mockFindNearbyRestaurants).toHaveBeenCalledTimes(1);
  });

  it("preserves bestMatch for entitled callers", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);
    const bestMatch = { menuItemId: "mi1", name: "Bowl", calories: 500, proteinG: 40, carbsG: 30, fatG: 10, confidence: "HIGH", matchScore: 0.1 };
    mockFindNearbyRestaurants.mockResolvedValue({ data: [{ id: "r1", bestMatch }], total: 1, nextCursor: null });

    const res = await GET(makeRequest({ lat: "34.0", lng: "-118.0" }, "Bearer valid.token"));

    const body = await res.json();
    expect(body.data[0].bestMatch).toEqual(bestMatch);
  });
});

// ─── Cursor pagination ────────────────────────────────────────────────────────

describe("GET /api/restaurants — cursor pagination", () => {
  it("forwards nextCursor in meta when the service returns one (full page)", async () => {
    const fakeCursor = encodeCursor({ id: "rest-9", orderKey: 1.5, distanceMiles: 1.5 });
    mockOptionalSubscription.mockResolvedValue(ENTITLED);
    mockFindNearbyRestaurants.mockResolvedValue({
      data: [],
      total: 0,
      nextCursor: fakeCursor,
    });

    const res = await GET(
      makeRequest({ lat: "34.0", lng: "-118.0" }, "Bearer valid.token"),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.meta.nextCursor).toBe(fakeCursor);
  });

  it("returns nextCursor: null when the service signals end of results (partial page)", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);
    mockFindNearbyRestaurants.mockResolvedValue({
      data: [],
      total: 0,
      nextCursor: null,
    });

    const res = await GET(
      makeRequest({ lat: "34.0", lng: "-118.0" }, "Bearer valid.token"),
    );

    const body = await res.json();
    expect(body.meta.nextCursor).toBeNull();
  });

  it("decodes a valid cursor and forwards { id, orderKey } to the service", async () => {
    const inputCursor = encodeCursor({ id: "rest-42", orderKey: 2.4, distanceMiles: 2.4 });
    mockOptionalSubscription.mockResolvedValue(ENTITLED);
    mockFindNearbyRestaurants.mockResolvedValue({
      data: [],
      total: 0,
      nextCursor: null,
    });

    const res = await GET(
      makeRequest(
        { lat: "34.0", lng: "-118.0", cursor: inputCursor },
        "Bearer valid.token",
      ),
    );

    expect(res.status).toBe(200);
    const callArg = mockFindNearbyRestaurants.mock.calls[0]?.[0] as {
      cursor?: { id: string; orderKey: number };
    };
    expect(callArg.cursor).toEqual({ id: "rest-42", orderKey: 2.4, distanceMiles: 2.4 });
  });

  it("does not pass a cursor field when omitted from the request", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);
    mockFindNearbyRestaurants.mockResolvedValue({
      data: [],
      total: 0,
      nextCursor: null,
    });

    await GET(makeRequest({ lat: "34.0", lng: "-118.0" }, "Bearer valid.token"));

    const callArg = mockFindNearbyRestaurants.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(callArg).not.toHaveProperty("cursor");
  });

  it("returns 400 when cursor is malformed (not base64-encoded JSON)", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);

    const res = await GET(
      makeRequest(
        { lat: "34.0", lng: "-118.0", cursor: "not-valid-base64-!!!" },
        "Bearer valid.token",
      ),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/cursor/i);
    expect(mockFindNearbyRestaurants).not.toHaveBeenCalled();
  });

  it("returns 400 when cursor decodes to a missing-field shape", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);
    const badCursor = Buffer.from(JSON.stringify({ id: "x" }), "utf8").toString(
      "base64",
    );

    const res = await GET(
      makeRequest(
        { lat: "34.0", lng: "-118.0", cursor: badCursor },
        "Bearer valid.token",
      ),
    );

    expect(res.status).toBe(400);
    expect(mockFindNearbyRestaurants).not.toHaveBeenCalled();
  });
});

// ─── Validation (still enforced regardless of entitlement) ────────────────────

describe("GET /api/restaurants — validation", () => {
  it("returns 400 when lat is missing", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);

    const res = await GET(makeRequest({ lng: "-118.0" }, "Bearer valid.token"));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/lat/i);
  });

  it("returns 400 when lat is missing for a signed-in free caller", async () => {
    mockOptionalSubscription.mockResolvedValue(UNENTITLED);

    const res = await GET(makeRequest({ lng: "-118.0" }, "Bearer valid.token"));

    expect(res.status).toBe(400);
    expect(mockFindNearbyRestaurants).not.toHaveBeenCalled();
  });

  it("returns 400 when lng is missing", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);

    const res = await GET(makeRequest({ lat: "34.0" }, "Bearer valid.token"));

    expect(res.status).toBe(400);
  });

  it("returns 400 when lat is out of range (>90)", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);

    const res = await GET(makeRequest({ lat: "91", lng: "-118.0" }, "Bearer valid.token"));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/lat/i);
  });

  it("returns 400 when lng is out of range (<-180)", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);

    const res = await GET(makeRequest({ lat: "34.0", lng: "-181" }, "Bearer valid.token"));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/lng/i);
  });

  it("returns 400 when radius is too large (>50)", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);

    const res = await GET(makeRequest({ lat: "34.0", lng: "-118.0", radius: "99" }, "Bearer valid.token"));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/radius/i);
  });

  it("returns 400 when radius is zero or negative", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);

    const res = await GET(makeRequest({ lat: "34.0", lng: "-118.0", radius: "0" }, "Bearer valid.token"));

    expect(res.status).toBe(400);
  });
});

// ─── Free-text query (q) ──────────────────────────────────────────────────────

describe("GET /api/restaurants — free-text query", () => {
  it("forwards a trimmed q to the service as `query`", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);
    mockFindNearbyRestaurants.mockResolvedValue({ data: [], total: 0, nextCursor: null });

    await GET(
      makeRequest({ lat: "34.0", lng: "-118.0", q: "  poke bowl  " }, "Bearer valid.token"),
    );

    const callArg = mockFindNearbyRestaurants.mock.calls[0]?.[0] as { query?: string };
    expect(callArg.query).toBe("poke bowl");
  });

  it("does not pass `query` when q is omitted", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);
    mockFindNearbyRestaurants.mockResolvedValue({ data: [], total: 0, nextCursor: null });

    await GET(makeRequest({ lat: "34.0", lng: "-118.0" }, "Bearer valid.token"));

    const callArg = mockFindNearbyRestaurants.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(callArg).not.toHaveProperty("query");
  });

  it("does not pass `query` when q is empty or whitespace-only", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);
    mockFindNearbyRestaurants.mockResolvedValue({ data: [], total: 0, nextCursor: null });

    await GET(makeRequest({ lat: "34.0", lng: "-118.0", q: "   " }, "Bearer valid.token"));

    const callArg = mockFindNearbyRestaurants.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(callArg).not.toHaveProperty("query");
  });

  it("returns 400 when q exceeds the max length", async () => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);

    const res = await GET(
      makeRequest({ lat: "34.0", lng: "-118.0", q: "x".repeat(101) }, "Bearer valid.token"),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/q /i);
    expect(mockFindNearbyRestaurants).not.toHaveBeenCalled();
  });
});

// Intent (the dish price limit ask): GET /api/restaurants takes priceUnder in
// dollars, above 0 and at most 500, and rejects anything else.
describe("GET /api/restaurants — priceUnder", () => {
  const search = (query: Record<string, string>) =>
    GET(makeRequest({ lat: "34.0", lng: "-118.0", ...query }, "Bearer valid.token"));

  beforeEach(() => {
    mockOptionalSubscription.mockResolvedValue(ENTITLED);
    mockFindNearbyRestaurants.mockResolvedValue({ data: [], total: 0, nextCursor: null });
  });

  it.each([["15", 15], ["12.5", 12.5], ["500", 500], ["0.01", 0.01]])("searches with priceUnder=%s", async (raw, dollars) => {
    expect((await search({ priceUnder: raw })).status).toBe(200);
    expect(mockFindNearbyRestaurants.mock.calls[0]?.[0]).toMatchObject({ priceUnder: dollars });
  });

  it("searches without a limit when the parameter is absent", async () => {
    await search({});
    expect(mockFindNearbyRestaurants.mock.calls[0]?.[0]).not.toHaveProperty("priceUnder");
  });

  it.each(["", "0", "-5", "500.01", "cheap", "$15", "Infinity", "NaN"])("rejects priceUnder=%p with a 400", async (raw) => {
    const res = await search({ priceUnder: raw });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "priceUnder must be above 0 and at most 500" });
    expect(mockFindNearbyRestaurants).not.toHaveBeenCalled();
  });

  it("rejects a page cursor issued under another price limit", async () => {
    const first = { goalMatched: "1", calories: "600", priceUnder: "15" };
    const context = restaurantCursorContext({ lat: 34, lng: -118, radiusMiles: 3, targets: { calories: 600 }, goalMatched: true, priceUnder: 15 });
    const cursor = encodeCursor({ id: "r1", orderKey: 1, context: context! });

    expect((await search({ ...first, cursor })).status).toBe(200);
    expect((await search({ ...first, priceUnder: "20", cursor })).status).toBe(400);
    expect((await search({ goalMatched: "1", calories: "600", cursor })).status).toBe(400);
  });
});
