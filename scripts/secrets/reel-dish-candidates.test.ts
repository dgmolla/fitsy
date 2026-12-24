import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEV_PROJECT_REF, PROD_PROJECT_REF } from "../lib/db-target-guard";

// AGENTS.md allows dev data only and never printing secrets, so the reel dish lister must refuse any URL
// whose route is not the DEV project before it connects, even when the DEV ref appears elsewhere in it.
const repoRoot = resolve(__dirname, "../..");
const wrapper = resolve(__dirname, "reel-dish-candidates.sh");

function run(url: string) {
  const out = mkdtempSync(join(tmpdir(), "reel-dish-"));
  try {
    const result = spawnSync("bash", [wrapper, "34.0905", "-118.2935", "3", out],
      { cwd: repoRoot, encoding: "utf8", env: { ...process.env, DEV_DB_READONLY_URL: url }, timeout: 60_000 });
    return { ...result, wrote: existsSync(join(out, "dish-candidates.json")) };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

describe("reel dish candidates wrapper", () => {
  test("refuses a production route that carries the DEV ref only as its password, and never prints the URL", () => {
    const url = `postgresql://postgres.${PROD_PROJECT_REF}:${DEV_PROJECT_REF}@aws-0-us-west-1.pooler.supabase.com:6543/postgres`;
    const result = run(url);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("refusing a database URL that is not the DEV project");
    expect(result.stdout + result.stderr).not.toContain(PROD_PROJECT_REF);
    expect(result.wrote).toBe(false);
  });
});
