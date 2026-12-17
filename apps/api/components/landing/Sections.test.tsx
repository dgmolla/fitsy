import { generateKeyPairSync } from "crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { getDisplayPricing } from "@/lib/pricing";
import { APP_STORE_URL } from "@/components/landing/appStore";
import { Closing, Faq, FooterCols } from "./Sections";

jest.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn }));
jest.mock("@/lib/errorAlert", () => ({ reportServerError: jest.fn() }));
jest.mock("@/app/landing-sections.module.css", () => ({}));
jest.mock("./app-store-badge.module.css", () => ({}));

describe("landing FAQ pricing", () => {
  it("renders safe copy after the exact ASC agreement failure", async () => {
    const previous = [process.env.ASC_KEY_ID, process.env.ASC_ISSUER_ID, process.env.ASC_P8_BASE64];
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    process.env.ASC_KEY_ID = "K";
    process.env.ASC_ISSUER_ID = "I";
    process.env.ASC_P8_BASE64 = Buffer.from(
      privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    ).toString("base64");
    const fetchMock = jest.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ errors: [{ code: "FORBIDDEN.REQUIRED_AGREEMENTS_MISSING_OR_EXPIRED" }] }),
    } as Response);
    try {
      const html = renderToStaticMarkup(<Faq pricing={await getDisplayPricing()} />);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(html).toContain("See current subscription prices and any available introductory offer in the app");
      expect(html).not.toMatch(/\$7\.99|\$39\.99|3-day free trial/);
    } finally {
      fetchMock.mockRestore();
      for (const [index, key] of ["ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_P8_BASE64"].entries()) {
        if (previous[index] === undefined) delete process.env[key];
        else process.env[key] = previous[index];
      }
    }
  });

  it("does not advertise an unverified price or trial", () => {
    const html = renderToStaticMarkup(<Faq pricing={null} />);
    expect(html).toContain("See current subscription prices and any available introductory offer in the app");
    expect(html).not.toMatch(/\$7\.99|\$39\.99|3-day free trial/);
  });

  it("renders live ASC prices and trial duration", () => {
    const html = renderToStaticMarkup(<Faq pricing={{ monthly: "$8.99", annual: "$49.99", trialDays: 7 }} />);
    expect(html).toContain("$8.99 a month or $49.99 a year");
    expect(html).toContain("7-day free trial may be available if you are eligible");
    expect(html).toContain("Check the app&#x27;s purchase screen for your offer and first charge");
    expect(html).not.toContain("Nothing is charged until the trial ends");
  });
});

describe("launch call to action", () => {
  // Captain's ask: replace "Coming soon" with a link to the App Store.
  it("links the closing section and footer to the App Store with Apple's badge", () => {
    for (const html of [renderToStaticMarkup(<Closing />), renderToStaticMarkup(<FooterCols />)]) {
      expect(html).toContain(`href="${APP_STORE_URL}"`);
      expect(html).toContain('alt="Download on the App Store"');
      expect(html).not.toMatch(/coming soon/i);
    }
  });

  it("keeps the iPhone and Los Angeles first wording", () => {
    const html = renderToStaticMarkup(<Closing />);
    expect(html).toContain("iPhone, Los Angeles first.");
    expect(html).toContain("iPhone first. Android coming later.");
  });
});
