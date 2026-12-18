import { launchEmailContent } from "@/lib/launchEmail";

describe("launchEmailContent", () => {
  it("links its button to the App Store listing", () => {
    const { html } = launchEmailContent("Los Angeles");
    expect(html).toContain('href="https://apps.apple.com/app/id6763851364"');
    expect(html).toContain("Get Fitsy on the App Store");
    expect(html).not.toContain("Open Fitsy");
  });
});
