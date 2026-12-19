import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

test("demo frontend package metadata is valid", async () => {
  const pkg = JSON.parse(await readFile(path.resolve("package.json"), "utf8"));
  assert.equal(pkg.name, "devtask-demo-frontend");
  assert.ok(pkg.scripts?.lint);
  assert.ok(pkg.scripts?.build);
});
