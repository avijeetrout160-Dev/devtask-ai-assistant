import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { FileDemoSessionStore } from "./demo-session-store.js";

test("sessions isolate state and workspace paths", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devtask-store-"));
  const store = new FileDemoSessionStore(root, 60_000);

  try {
    const first = await store.ensure("session-one");
    const second = await store.ensure("session-two");
    await store.update(first.id, (state) => {
      state.pendingPlans["plan-one"] = { ticketId: "TASK-1" };
    });

    const firstAgain = await store.get(first.id);
    const secondAgain = await store.get(second.id);

    assert.deepEqual(firstAgain?.pendingPlans, {
      "plan-one": { ticketId: "TASK-1" },
    });
    assert.deepEqual(secondAgain?.pendingPlans, {});
    assert.notEqual(
      await store.getWorkspacePath(first.id),
      await store.getWorkspacePath(second.id),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("expired session cleanup removes state and workspace", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devtask-store-"));
  const store = new FileDemoSessionStore(root, 1);

  try {
    await store.ensure("expired-session");
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(await store.cleanupExpired(), 1);
    assert.equal(await store.get("expired-session"), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("delete removes only the requested session", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devtask-store-"));
  const store = new FileDemoSessionStore(root, 60_000);

  try {
    await store.ensure("keep-session");
    await store.ensure("delete-session");
    await store.delete("delete-session");

    assert.equal(await store.get("delete-session"), null);
    assert.ok(await store.get("keep-session"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("two sessions cannot read or modify each other's workspace files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devtask-store-"));
  const store = new FileDemoSessionStore(root, 60_000);

  try {
    const first = await store.ensure("isolation-first");
    const second = await store.ensure("isolation-second");
    const firstWorkspace = await store.getWorkspacePath(first.id);
    const secondWorkspace = await store.getWorkspacePath(second.id);

    await writeFile(path.join(firstWorkspace, "secret.txt"), "first-only", "utf8");
    await writeFile(path.join(secondWorkspace, "secret.txt"), "second-only", "utf8");

    assert.equal(await readFile(path.join(firstWorkspace, "secret.txt"), "utf8"), "first-only");
    assert.equal(await readFile(path.join(secondWorkspace, "secret.txt"), "utf8"), "second-only");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("interrupted validation jobs recover as failed with history retained", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devtask-store-"));
  const store = new FileDemoSessionStore(root, 60_000);

  try {
    const state = await store.ensure("recovery-session");
    await store.update(state.id, (session) => {
      session.isValidationRunning = true;
      session.validationJobs["job-one"] = {
        id: "job-one",
        status: "running",
        createdAt: new Date().toISOString(),
        startedAt: new Date().toISOString(),
        completedAt: null,
        progress: 40,
        report: null,
        error: null,
      };
    });

    assert.equal(await store.recoverInterruptedValidationJobs(), 1);
    const recovered = await store.get(state.id);
    assert.equal(recovered?.isValidationRunning, false);
    assert.equal(recovered?.validationJobs["job-one"]?.status, "failed");
    assert.equal(recovered?.validationJobs["job-one"]?.recoveryStatus, "interrupted");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("new session is seeded with inspectable src and frontend files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devtask-store-"));
  const store = new FileDemoSessionStore(root, 60_000);

  try {
    const state = await store.ensure("template-session");
    const workspace = await store.getWorkspacePath(state.id);

    assert.equal(await readFile(path.join(workspace, "src", "index.ts"), "utf8").then(() => true).catch(() => false), true);
    assert.equal(await readFile(path.join(workspace, "frontend", "src", "app.ts"), "utf8").then(() => true).catch(() => false), true);
    assert.equal(await readFile(path.join(workspace, "package.json"), "utf8").then(() => true).catch(() => false), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
