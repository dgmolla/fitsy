// ─── Mock @anthropic-ai/sdk before importing the service ─────────────────────

const mockCreate = jest.fn();

jest.mock("@anthropic-ai/sdk", () => {
  return {
    __esModule: true,
    default: jest.fn().mockImplementation(() => ({
      messages: { create: mockCreate },
    })),
  };
});

import Anthropic from "@anthropic-ai/sdk";
import { estimateMacros } from "./macroEstimationService";
import type { MacroData, StructuredMenuItem } from "./menuSources/types";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeAnthropicClient(): Anthropic {
  return new Anthropic();
}

function makeTextResponse(text: string) {
  return {
    content: [{ type: "text", text }],
    usage: { input_tokens: 100, output_tokens: 50 },
  };
}

const ITEMS: StructuredMenuItem[] = [
  { name: "Grilled Chicken", description: "Grilled chicken breast with herbs", section: "Entrees" },
  { name: "Caesar Salad", description: "Romaine lettuce, croutons, parmesan", price: 12.99 },
];

const HAIKU_ESTIMATES = [
  { cal: 320, p: 42, c: 2, f: 14, conf: "HIGH", tags: [] },
  { cal: 380, p: 8, c: 30, f: 24, conf: "MEDIUM", tags: ["vegetarian"] },
];

describe('billable chunk observers', () => {
  beforeEach(() => mockCreate.mockReset());

  it('guards and reports each chunk with its exact input items and measured usage', async () => {
    const items = Array.from({ length: 51 }, (_, i) => ({ name: `Dish ${i}` }));
    mockCreate.mockResolvedValueOnce(makeTextResponse(JSON.stringify(items.slice(0, 50).map(item => ({ ...HAIKU_ESTIMATES[0], name: item.name })))))
      .mockResolvedValueOnce(makeTextResponse(JSON.stringify([{ ...HAIKU_ESTIMATES[0], name: items[50]!.name }])));
    const observer = { beforeRequest: jest.fn(), onUsage: jest.fn() };
    const result = await estimateMacros(items, makeAnthropicClient(), undefined, observer);
    expect(result).toHaveLength(51);
    expect(observer.beforeRequest).toHaveBeenCalledTimes(2);
    expect(observer.onUsage).toHaveBeenNthCalledWith(1, items.slice(0, 50), { input_tokens: 100, output_tokens: 50 });
    expect(observer.onUsage).toHaveBeenNthCalledWith(2, items.slice(50), { input_tokens: 100, output_tokens: 50 });
  });

  it('reports usage before a malformed response fails parsing', async () => {
    mockCreate.mockResolvedValue(makeTextResponse('{not json'));
    const observer = { beforeRequest: jest.fn(), onUsage: jest.fn() };
    await expect(estimateMacros(ITEMS, makeAnthropicClient(), undefined, observer)).rejects.toThrow('failed to parse');
    expect(observer.onUsage).toHaveBeenCalledWith(ITEMS, { input_tokens: 100, output_tokens: 50 });
  });

  it('disables SDK retries when a request needs spend admission', async () => {
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(HAIKU_ESTIMATES)));
    const observer = { beforeRequest: jest.fn(), onUsage: jest.fn() };
    await estimateMacros(ITEMS, makeAnthropicClient(), undefined, observer);
    expect(mockCreate.mock.calls[0]![1]).toEqual({ maxRetries: 0 });
    expect(observer.beforeRequest.mock.calls[0]![0]).toMatchObject({ outputTokens: 16384 });
    expect(observer.beforeRequest.mock.calls[0]![0].inputTokens).toBeGreaterThan(1000);
  });

  it('exposes unknown transport billing to the reservation owner before failing', async () => {
    const error = new Error('response lost'); mockCreate.mockRejectedValue(error);
    const observer = { beforeRequest: jest.fn(), onUsage: jest.fn(), onRequestError: jest.fn() };
    await expect(estimateMacros(ITEMS, makeAnthropicClient(), undefined, observer)).rejects.toBe(error);
    expect(observer.onRequestError).toHaveBeenCalledWith(error);
    expect(observer.onUsage).not.toHaveBeenCalled();
  });

  it('never starts a request rejected by its spend guard', async () => {
    const observer = { beforeRequest: () => { throw new Error('spend cap'); }, onUsage: jest.fn() };
    await expect(estimateMacros(ITEMS, makeAnthropicClient(), undefined, observer)).rejects.toThrow('spend cap');
    expect(mockCreate).not.toHaveBeenCalled();
    expect(observer.onUsage).not.toHaveBeenCalled();
  });

  it('does not report usage for empty input or an API failure without a response', async () => {
    const observer = { beforeRequest: jest.fn(), onUsage: jest.fn() };
    await estimateMacros([], makeAnthropicClient(), undefined, observer);
    expect(observer.beforeRequest).not.toHaveBeenCalled();
    mockCreate.mockRejectedValue(new Error('API unavailable'));
    await expect(estimateMacros(ITEMS, makeAnthropicClient(), undefined, observer)).rejects.toThrow('API unavailable');
    expect(observer.onUsage).not.toHaveBeenCalled();
  });
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("estimateMacros", () => {
  let client: Anthropic;

  beforeEach(() => {
    mockCreate.mockReset();
    client = makeAnthropicClient();
  });

  // ── Happy path ────────────────────────────────────────────────────────────

  it("returns MacroData[] in same order as input on happy path", async () => {
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(HAIKU_ESTIMATES)));

    const result = await estimateMacros(ITEMS, client);

    expect(result).toHaveLength(2);

    const first = result[0];
    const second = result[1];
    // No calibration: the model's own calories, every value rounded to an integer.
    expect(first).toEqual<MacroData>({
      calories: 320,
      proteinG: 42,
      carbsG: 2,
      fatG: 14,
      confidence: "HIGH",
      source: "haiku",
      dietaryTags: [],
    });
    expect(second).toEqual<MacroData>({
      calories: 380,
      proteinG: 8,
      carbsG: 30,
      fatG: 24,
      confidence: "MEDIUM",
      source: "haiku",
      dietaryTags: ["vegetarian"],
    });
  });

  it("reads the first text block when a thinking block comes first", async () => {
    mockCreate.mockResolvedValue({
      content: [
        { type: "thinking", thinking: "Estimating portions.", signature: "sig" },
        { type: "text", text: JSON.stringify(HAIKU_ESTIMATES) },
      ],
      usage: { input_tokens: 100, output_tokens: 50 },
    });

    const result = await estimateMacros(ITEMS, client);

    expect(result.map((r) => r?.calories)).toEqual([320, 380]);
  });

  it("rounds decimal macros and keeps the model's calories", async () => {
    mockCreate.mockResolvedValue(
      makeTextResponse(JSON.stringify([{ ...HAIKU_ESTIMATES[0], cal: 100.4, p: 0.5, c: 1.4, f: 2.6 }, HAIKU_ESTIMATES[1]])),
    );

    const result = await estimateMacros(ITEMS, client);

    expect(result[0]).toMatchObject({ calories: 100, proteinG: 1, carbsG: 1, fatG: 3 });
  });

  it("returns empty array when input is empty", async () => {
    const result = await estimateMacros([], client);
    expect(result).toEqual([]);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("sets source field to 'haiku' on all valid items in mixed result", async () => {
    // Test with one valid + one null so we verify valid items specifically have source: "haiku"
    const mixedEstimates = [
      { cal: 320, p: 42, c: 2, f: 14, conf: "HIGH", tags: [] },
      null, // will become null in output
    ];
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(mixedEstimates)));

    const result = await estimateMacros(ITEMS, client);

    expect(result[0]?.source).toBe("haiku");
    expect(result[1]).toBeNull();
  });

  // ── Markdown fence stripping ──────────────────────────────────────────────

  it("strips markdown fences around JSON response", async () => {
    const fenced = "```json\n" + JSON.stringify(HAIKU_ESTIMATES) + "\n```";
    mockCreate.mockResolvedValue(makeTextResponse(fenced));

    const result = await estimateMacros(ITEMS, client);

    expect(result).toHaveLength(2);
    expect(result[0]?.calories).toBe(320);
  });

  it("strips plain markdown fences (no language tag)", async () => {
    const fenced = "```\n" + JSON.stringify(HAIKU_ESTIMATES) + "\n```";
    mockCreate.mockResolvedValue(makeTextResponse(fenced));

    const result = await estimateMacros(ITEMS, client);

    expect(result).toHaveLength(2);
  });

  // ── Malformed JSON ────────────────────────────────────────────────────────

  it("throws on malformed JSON response", async () => {
    mockCreate.mockResolvedValue(makeTextResponse("not valid json at all {"));

    await expect(estimateMacros(ITEMS, client)).rejects.toThrow(
      "macroEstimationService: failed to parse Haiku response",
    );
  });

  it("throws when response is valid JSON but not an array", async () => {
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify({ error: "oops" })));

    await expect(estimateMacros(ITEMS, client)).rejects.toThrow(
      "macroEstimationService: Haiku response is not an array",
    );
  });

  it("throws on unexpected response content type", async () => {
    mockCreate.mockResolvedValue({
      content: [{ type: "tool_use", id: "x", name: "foo", input: {} }],
    });

    await expect(estimateMacros(ITEMS, client)).rejects.toThrow(
      "macroEstimationService: unexpected Haiku response type",
    );
  });

  it("pads with null when Haiku returns fewer items than input", async () => {
    // Haiku ignores prompt instruction and returns only 1 item for 2 inputs
    const tooFewEstimates = [{ cal: 320, p: 42, c: 2, f: 14, conf: "HIGH", tags: [] }];
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(tooFewEstimates)));

    const result = await estimateMacros(ITEMS, client);
    expect(result).toHaveLength(2);
    expect(result[0]).not.toBeNull(); // first item estimated
    expect(result[1]).toBeNull();     // second item padded with null
  });

  it("truncates when Haiku returns more items than input", async () => {
    const tooManyEstimates = [
      { cal: 320, p: 42, c: 2, f: 14, conf: "HIGH", tags: [] },
      { cal: 380, p: 8, c: 30, f: 24, conf: "MEDIUM", tags: [] },
      { cal: 200, p: 5, c: 20, f: 10, conf: "LOW", tags: [] }, // extra item
    ];
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(tooManyEstimates)));

    const result = await estimateMacros(ITEMS, client);
    expect(result).toHaveLength(2); // truncated to input length
    expect(result[0]).not.toBeNull();
    expect(result[1]).not.toBeNull();
  });

  // ── Positional contract — null preserves position ─────────────────────────

  it("returns null at position of invalid item, preserving subsequent valid items", async () => {
    const partialEstimates = [
      { cal: "not-a-number", p: 8, c: 30, f: 24, conf: "MEDIUM", tags: [] }, // invalid cal type
      { cal: 320, p: 42, c: 2, f: 14, conf: "HIGH", tags: [] },
    ];
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(partialEstimates)));

    const result = await estimateMacros(ITEMS, client);

    expect(result).toHaveLength(2);
    expect(result[0]).toBeNull(); // invalid item → null, not dropped
    expect(result[1]?.calories).toBe(320); // valid item preserved at index 1
  });

  it("returns null for items missing required numeric fields", async () => {
    const partialEstimates = [
      { cal: 320, p: 42, c: 2, f: 14, conf: "HIGH", tags: [] },
      { p: 8, c: 30, f: 24, conf: "MEDIUM", tags: [] }, // missing cal
    ];
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(partialEstimates)));

    const result = await estimateMacros(ITEMS, client);

    expect(result).toHaveLength(2);
    expect(result[0]?.calories).toBe(320);
    expect(result[1]).toBeNull();
  });

  it("returns null for items with invalid confidence value", async () => {
    const badEstimates = [
      { cal: 320, p: 42, c: 2, f: 14, conf: "VERY_HIGH", tags: [] }, // invalid conf
      { cal: 380, p: 8, c: 30, f: 24, conf: "LOW", tags: [] },
    ];
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(badEstimates)));

    const result = await estimateMacros(ITEMS, client);

    expect(result).toHaveLength(2);
    expect(result[0]).toBeNull();
    expect(result[1]?.confidence).toBe("LOW");
  });

  it("returns null for null entries in Haiku array", async () => {
    const mixedEstimates = [null, { cal: 380, p: 8, c: 30, f: 24, conf: "LOW", tags: [] }];
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(mixedEstimates)));

    const result = await estimateMacros(ITEMS, client);

    expect(result).toHaveLength(2);
    expect(result[0]).toBeNull();
    expect(result[1]?.calories).toBe(380);
  });

  // ── Correct model + max_tokens ─────────────────────────────────────────────

  it("passes correct model to Anthropic create", async () => {
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(HAIKU_ESTIMATES)));

    await estimateMacros(ITEMS, client);

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ model: "claude-haiku-5-5" }),
    );
  });

  it("passes max_tokens: 16384 to Anthropic create", async () => {
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(HAIKU_ESTIMATES)));

    await estimateMacros(ITEMS, client);

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ max_tokens: 16384 }),
    );
  });

  it("passes system prompt to Anthropic create", async () => {
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(HAIKU_ESTIMATES)));

    await estimateMacros(ITEMS, client);

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        system: expect.stringContaining("nutrition expert"),
      }),
    );
  });

  // ── Dietary tags ──────────────────────────────────────────────────────────

  it("maps known dietary tags to dietaryTags field", async () => {
    const estimates = [
      { cal: 200, p: 5, c: 30, f: 4, conf: "HIGH", tags: ["vegan", "gluten-free"] },
      { cal: 380, p: 8, c: 30, f: 24, conf: "MEDIUM", tags: ["vegetarian"] },
    ];
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(estimates)));

    const result = await estimateMacros(ITEMS, client);

    expect(result[0]?.dietaryTags).toEqual(["vegan", "gluten-free"]);
    expect(result[1]?.dietaryTags).toEqual(["vegetarian"]);
  });

  it("strips unknown tags and preserves known ones", async () => {
    const estimates = [
      { cal: 200, p: 5, c: 30, f: 4, conf: "HIGH", tags: ["vegan", "organic", "local"] },
      { cal: 380, p: 8, c: 30, f: 24, conf: "MEDIUM", tags: [] },
    ];
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(estimates)));

    const result = await estimateMacros(ITEMS, client);

    expect(result[0]?.dietaryTags).toEqual(["vegan"]);
    expect(result[1]?.dietaryTags).toEqual([]);
  });

  it("returns empty dietaryTags when tags field is missing", async () => {
    const estimates = [
      { cal: 320, p: 42, c: 2, f: 14, conf: "HIGH" }, // no tags field
      { cal: 380, p: 8, c: 30, f: 24, conf: "MEDIUM", tags: [] },
    ];
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(estimates)));

    const result = await estimateMacros(ITEMS, client);

    expect(result[0]?.dietaryTags).toEqual([]);
    expect(result[1]?.dietaryTags).toEqual([]);
  });
});

// ─── Response hardening: control chars + name-based reconciliation ────────────
//
// Covers the two failure modes found in the 2026-07-20 open-model spike
// (docs/engineering/pipeline/open-model-spike-2026-07-20.md):
//   1. a single stray control char aborting a whole batch
//   2. count drift silently shifting macros onto the wrong dish

const NAMED_ESTIMATES = [
  { name: "Grilled Chicken", cal: 320, p: 42, c: 2, f: 14, conf: "HIGH", tags: [] },
  { name: "Caesar Salad", cal: 380, p: 8, c: 30, f: 24, conf: "MEDIUM", tags: ["vegetarian"] },
];

test('same-name source variants keep their own estimates even when the model reverses them', async () => {
  mockCreate.mockReset();
  mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify([
    { name: 'Alfredo', sourceItemId: 'ubereats:family', cal: 1600, p: 80, c: 200, f: 40, conf: 'LOW' },
    { name: 'Alfredo', sourceItemId: 'ubereats:individual', cal: 400, p: 20, c: 50, f: 10, conf: 'LOW' },
  ])));
  const result = await estimateMacros([
    { name: 'Alfredo', sourceItemId: 'ubereats:individual', section: 'Entrees' },
    { name: 'Alfredo', sourceItemId: 'ubereats:family', section: 'Family' },
  ], makeAnthropicClient());
  expect(result.map(m => m?.proteinG)).toEqual([20, 80]);
  const call = mockCreate.mock.calls[0]![0];
  expect(call.system).toContain('sourceItemId');
  expect(call.messages[0].content).toContain('ubereats:individual');
});

test.each([
  [{ name: 'Alfredo', cal: 400, p: 20, c: 50, f: 10, conf: 'LOW' }],
  [{ cal: 400, p: 20, c: 50, f: 10, conf: 'LOW' }, { cal: 1600, p: 80, c: 200, f: 40, conf: 'LOW' }],
])('ambiguous same-name estimates without product IDs are rejected: %j', async (...response) => {
  mockCreate.mockReset();
  mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(response)));
  const result = await estimateMacros([
    { name: 'Alfredo', sourceItemId: 'ubereats:individual' },
    { name: 'Alfredo', sourceItemId: 'ubereats:family' },
  ], makeAnthropicClient());
  expect(result).toEqual([null, null]);
});

test('missing, duplicate, unknown and mismatched echoed product identities cannot supply another variant', async () => {
  for (const output of [
    [{ sourceItemId: 'ubereats:family', name: 'Alfredo' }],
    [{ sourceItemId: 'ubereats:family', name: 'Alfredo' }, { sourceItemId: 'ubereats:family', name: 'Alfredo' }],
    [{ sourceItemId: 'ubereats:unknown', name: 'Alfredo' }],
    [{ sourceItemId: 'ubereats:family', name: 'Different dish' }],
  ]) {
    mockCreate.mockReset();
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(output.map(row => ({ ...row, cal: 1600, p: 80, c: 200, f: 40, conf: 'LOW' })))));
    const result = await estimateMacros([
      { name: 'Alfredo', sourceItemId: 'ubereats:individual' },
      { name: 'Alfredo', sourceItemId: 'ubereats:family' },
    ], makeAnthropicClient());
    expect(result[0]).toBeNull();
    if (output.length > 1 || output[0]!.name !== 'Alfredo' || output[0]!.sourceItemId !== 'ubereats:family') expect(result[1]).toBeNull();
    else expect(result[1]?.proteinG).toBe(80);
  }
});

describe("estimateMacros — malformed response hardening", () => {
  let client: Anthropic;

  beforeEach(() => {
    mockCreate.mockReset();
    client = makeAnthropicClient();
  });

  it("survives a stray control character mid-array", async () => {
    // Observed in the wild: a lone 0x08 (backspace) emitted between two objects
    // in an otherwise well-formed array. JSON.parse throws on it, which
    // previously discarded every item in the batch.
    const BACKSPACE = String.fromCharCode(8);
    const poisoned = JSON.stringify(NAMED_ESTIMATES).replace("},{", "}," + BACKSPACE + "{");
    expect(() => JSON.parse(poisoned)).toThrow(); // precondition: genuinely unparseable
    mockCreate.mockResolvedValue(makeTextResponse(poisoned));

    const result = await estimateMacros(ITEMS, client);

    expect(result).toHaveLength(2);
    expect(result[0]?.proteinG).toBe(42);
    expect(result[1]?.proteinG).toBe(8);
  });

  it("keeps macros on the right dish when the model DROPS an item", async () => {
    // Model omits the first item. Positional matching would hand Caesar Salad's
    // macros to Grilled Chicken; name matching must null the missing one instead.
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify([NAMED_ESTIMATES[1]])));

    const result = await estimateMacros(ITEMS, client);

    expect(result).toHaveLength(2);
    expect(result[0]).toBeNull(); // absent — a null beats wrong macros
    expect(result[1]?.proteinG).toBe(8); // Caesar Salad keeps its own
  });

  it("keeps macros on the right dish when the model INSERTS an extra item", async () => {
    mockCreate.mockResolvedValue(
      makeTextResponse(
        JSON.stringify([
          { name: "Bread Basket", cal: 200, p: 5, c: 35, f: 4, conf: "LOW", tags: [] },
          ...NAMED_ESTIMATES,
        ]),
      ),
    );

    const result = await estimateMacros(ITEMS, client);

    expect(result).toHaveLength(2);
    expect(result[0]?.proteinG).toBe(42); // not the interloper's 5
    expect(result[1]?.proteinG).toBe(8);
  });

  it("matches names case- and whitespace-insensitively", async () => {
    mockCreate.mockResolvedValue(
      makeTextResponse(
        JSON.stringify([
          { name: "  grilled   CHICKEN ", cal: 320, p: 42, c: 2, f: 14, conf: "HIGH", tags: [] },
          { name: "caesar salad", cal: 380, p: 8, c: 30, f: 24, conf: "MEDIUM", tags: [] },
        ]),
      ),
    );

    const result = await estimateMacros(ITEMS, client);

    expect(result[0]?.proteinG).toBe(42);
    expect(result[1]?.proteinG).toBe(8);
  });

  it("falls back to positional matching when the response carries no names", async () => {
    // Backward compatibility: older prompt, or a model that ignores the field.
    mockCreate.mockResolvedValue(makeTextResponse(JSON.stringify(HAIKU_ESTIMATES)));

    const result = await estimateMacros(ITEMS, client);

    expect(result[0]?.proteinG).toBe(42);
    expect(result[1]?.proteinG).toBe(8);
  });

  it("nulls an item whose name the model never returned", async () => {
    mockCreate.mockResolvedValue(
      makeTextResponse(
        JSON.stringify([
          NAMED_ESTIMATES[0],
          { name: "Something Else Entirely", cal: 380, p: 8, c: 30, f: 24, conf: "MEDIUM", tags: [] },
        ]),
      ),
    );

    const result = await estimateMacros(ITEMS, client);

    expect(result[0]?.proteinG).toBe(42);
    expect(result[1]).toBeNull();
  });
});
