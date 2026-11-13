import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";

const [{ text }] = (await build({ entryPoints: ["support/load.ts"], bundle: true, format: "esm", platform: "node", write: false })).outputFiles;
const load = await import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`);
const { cases } = JSON.parse(readFileSync(new URL("../../../../vendor/punch/src/tests/support/load-cases.json", import.meta.url)));

for (const c of cases) {
  test(`load case: ${c.name}`, () => {
    const settings = { browser: c.browser ?? false };
    if (c.error) {
      assert.throws(() => load.buildLoad(c.env, settings));
      return;
    }
    const { options, record } = load.buildLoad(c.env, settings);
    assert.equal(record.source, c.source);
    assert.deepEqual(record.scenario, c.scenario);
    assert.deepEqual(options, c.scenario ? { scenarios: { default: c.scenario } } : {});
  });
}

test("appliedLoad is null until loadOptions runs", () => {
  assert.equal(load.appliedLoad(), null);
});
