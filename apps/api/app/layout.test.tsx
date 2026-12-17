import { metadata } from "./layout";

jest.mock("next/font/local", () => () => ({ variable: "" }));
jest.mock("./globals.css", () => ({}));

// Captain's ask: Smart App Banner and sharing tags so shared links preview.
describe("root metadata", () => {
  it("declares the Smart App Banner for the Fitsy app", () => {
    expect(metadata.itunes).toEqual({ appId: "6763851364" });
  });

  it("resolves the share image against fitsy.org for Open Graph and X", () => {
    expect(String(metadata.metadataBase)).toBe("https://fitsy.org/");
    const og = metadata.openGraph as { images: { url: string; width: number; height: number }[] };
    expect(og.images[0]).toMatchObject({ url: "/og/fitsy-share.png", width: 1200, height: 630 });
    expect((metadata.twitter as { card: string }).card).toBe("summary_large_image");
  });
});
