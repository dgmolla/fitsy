import { APP_STORE_URL, appStoreUrl } from "@/components/landing/appStore";

// FIT-25 source-tag plan: an allow-listed src becomes Apple's campaign token, anything else is the plain link.
describe("appStoreUrl", () => {
  it("tags an allow-listed source as the campaign token", () => {
    expect(appStoreUrl("instagram")).toBe(
      "https://apps.apple.com/app/id6763851364?pt=128829215&ct=instagram&mt=8",
    );
    expect(appStoreUrl(" Meta-P1 ")).toContain("&ct=meta-p1&");
  });

  it("falls back to the plain link for an unknown, empty or hostile source", () => {
    for (const src of ["spam", "", null, undefined, "instagram&pt=1", "<script>"]) {
      expect(appStoreUrl(src)).toBe(APP_STORE_URL);
    }
  });
});
