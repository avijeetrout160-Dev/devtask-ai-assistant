import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { executeCheck, type ValidationCheck } from "./validation-runner.service.js";

test("captures a non-zero ESLint-like exit with stdout and stderr", async () => {
  const check: ValidationCheck = {
    id: "frontend-lint-test",
    name: "Frontend ESLint",
    command: process.execPath,
    args: ["-e", "process.stdout.write('lint stdout'); process.stderr.write('lint stderr'); process.exit(2)"],
    cwd: process.cwd(),
    timeoutMs: 5_000,
    stage: "fast",
  };

  const result = await executeCheck(check);
  assert.equal(result.status, "failed");
  assert.equal(result.exitCode, 2);
  assert.match(result.stdout, /lint stdout/);
  assert.match(result.stderr, /lint stderr/);
  assert.match(result.error ?? "", /non-zero exit code 2/);
});

test("captures process startup errors", async () => {
  const check: ValidationCheck = {
    id: "missing-command-test",
    name: "Missing Command",
    command: path.resolve(".", "devtask-command-that-does-not-exist"),
    args: [],
    cwd: path.resolve("."),
    timeoutMs: 5_000,
    stage: "fast",
  };

  const result = await executeCheck(check);
  assert.equal(result.status, "failed");
  assert.equal(result.exitCode, null);
  assert.match(result.error ?? "", /Process startup error|ENOENT|not found/i);
});

test("hanging validation process reaches timed_out status", async () => {
  const check: ValidationCheck = {
    id: "hanging-process-test",
    name: "Hanging Process",
    command: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000)"],
    cwd: process.cwd(),
    timeoutMs: 100,
    stage: "fast",
  };

  const result = await executeCheck(check);
  assert.equal(result.status, "timed_out");
  assert.equal(result.exitCode, null);
  assert.match(result.error ?? "", /timed out/);
});
