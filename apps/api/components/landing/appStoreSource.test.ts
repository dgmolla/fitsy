import { APP_STORE_URL, appStoreUrl, appStoreUrlForVisit } from "@/components/landing/appStore";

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

// Review finding on PR 1199: blocked site storage must not crash the badge.
describe("appStoreUrlForVisit", () => {
  const blocked = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("SecurityError");
    },
  };

  it("still tags from the address when storage throws", () => {
    expect(appStoreUrlForVisit("?src=tiktok", blocked)).toContain("&ct=tiktok&");
    expect(appStoreUrlForVisit("", blocked)).toBe(APP_STORE_URL);
    expect(appStoreUrlForVisit("?src=tiktok", null)).toContain("&ct=tiktok&");
  });

  it("remembers a source for later pages of the visit", () => {
    const data: Record<string, string> = {};
    const storage = {
      getItem: (k: string) => data[k] ?? null,
      setItem: (k: string, v: string) => void (data[k] = v),
    };
    appStoreUrlForVisit("?src=youtube", storage);
    expect(appStoreUrlForVisit("", storage)).toContain("&ct=youtube&");
    expect(appStoreUrlForVisit("?src=spam", storage)).toContain("&ct=youtube&");
  });
});
