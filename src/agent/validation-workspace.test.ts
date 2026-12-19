import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { runValidationSuite } from "./validation-runner.service.js";
import { buildSessionValidationChecks } from "./validation-runner.service.js";
import { cancelValidationProcess } from "./validation-runner.service.js";

test("validation suite requires an isolated workspace", async () => {
  await assert.rejects(
    runValidationSuite(undefined),
    /session workspace is required/,
  );
});

test("validation suite maps all checks to separate session workspace roots", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "devtask-validation-"));

  try {
    await mkdir(path.join(workspace, "frontend"), { recursive: true });
    await writeFile(path.join(workspace, "package.json"), '{"name":"isolated-demo"}', "utf8");
    await writeFile(path.join(workspace, "frontend", "package.json"), '{"name":"isolated-frontend"}', "utf8");
    const checks = buildSessionValidationChecks(workspace);

    assert.equal(checks.length, 5);
    assert.equal(checks.find((check) => check.id === "backend-typecheck")?.cwd, workspace);
    for (const check of checks.filter((item) => item.id !== "backend-typecheck")) {
      assert.equal(check.cwd, path.join(workspace, "frontend"));
    }
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("cancelValidationProcess reports a missing running process safely", () => {
  assert.equal(cancelValidationProcess("missing-job"), false);
});
