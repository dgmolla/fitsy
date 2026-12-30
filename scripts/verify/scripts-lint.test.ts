import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

// Intent (FIT-233): a script that calls a helper it never imported fails the local lint gate.
// The cost collector's entry point shipped that way in PR #1218 and only the AI review caught it.
const root = resolve(__dirname, "../..");
const eslint = resolve(root, "node_modules/eslint/bin/eslint.js");

function lintScript(code: string) {
  const result = spawnSync(
    process.execPath,
    [eslint, "--config", "eslint.config.mjs", "--no-warn-ignored", "--format", "json", "--stdin", "--stdin-filename", "scripts/cost/collect.mjs"],
    { cwd: root, input: code, encoding: "utf8" },
  );
  if (!result.stdout) throw new Error(`eslint printed no report: ${result.stderr}`);
  const [file] = JSON.parse(result.stdout) as [{ messages: { ruleId: string | null; message: string }[] }];
  return { status: result.status, messages: file.messages };
}

test("a script that calls an unimported helper fails no-undef", () => {
  const result = lintScript(
    "export async function main() {\n  const readers = cliReaders();\n  return readers;\n}\nmain();\n",
  );
  expect(result.status).toBe(1);
  expect(result.messages).toEqual([
    expect.objectContaining({ ruleId: "no-undef", message: "'cliReaders' is not defined." }),
  ]);
});

test("a script that imports the helper it calls passes", () => {
  const result = lintScript(
    "import { cliReaders } from \"./readers.mjs\";\n\nexport async function main() {\n  return cliReaders();\n}\nmain();\n",
  );
  expect(result.status).toBe(0);
  expect(result.messages).toEqual([]);
});
