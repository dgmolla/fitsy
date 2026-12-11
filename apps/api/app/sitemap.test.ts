jest.mock("@/lib/restaurantService", () => ({
  prisma: { restaurant: { findMany: jest.fn() } },
}));

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { prisma } from "@/lib/restaurantService";
import sitemap from "./sitemap";

// Bug: the sitemap served at fitsy.org listed every page under fitsy.app,
// another product's domain. robots.txt owns the site origin it advertises.
const robots = readFileSync(join(__dirname, "../public/robots.txt"), "utf8");
const siteOrigin = new URL(/^Sitemap:\s*(\S+)/m.exec(robots)![1]!).origin;

it("lists every page on the origin robots.txt advertises", async () => {
  (prisma.restaurant.findMany as jest.Mock).mockResolvedValue([
    {
      id: "4719c64f-0e33-4578-96c9-2e2881ef25b6",
      name: "Juicebae",
      updatedAt: new Date("2026-04-20T07:27:19.064Z"),
      menuItems: [
        {
          id: "010eb616-b949-4ae0-b127-cac51089842d",
          name: "Veggie Lasagna",
          updatedAt: new Date("2026-04-20T07:27:19.064Z"),
        },
      ],
    },
  ]);

  const urls = (await sitemap()).map((entry) => entry.url);

  expect(urls).toContain(
    `${siteOrigin}/restaurants/juicebae--4719c64f-0e33-4578-96c9-2e2881ef25b6/veggie-lasagna--010eb616-b949-4ae0-b127-cac51089842d`,
  );
  expect(urls.filter((url) => new URL(url).origin !== siteOrigin)).toEqual([]);
});
