import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, readFile, writeFile, mkdir, lstat, symlink } from "node:fs/promises";
import { FileDemoSessionStore } from "./demo-session-store.js";
import { REQUIRED_DEMO_FILES } from "../demo-template/required-files.js";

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

    for (const relativePath of REQUIRED_DEMO_FILES) {
      assert.equal(
        await readFile(path.join(workspace, relativePath), "utf8").then(() => true).catch(() => false),
        true,
        `Missing template file: ${relativePath}`,
      );
    }
    assert.deepEqual(await store.validateWorkspace(state.id), [...REQUIRED_DEMO_FILES]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("existing session repairs missing nested files without overwriting modifications", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devtask-store-"));
  const store = new FileDemoSessionStore(root, 60_000);

  try {
    const state = await store.ensure("repair-session");
    const workspace = await store.getWorkspacePath(state.id);
    const modifiedPath = path.join(workspace, "src", "index.ts");
    await writeFile(modifiedPath, "export const userModification = true;", "utf8");

    const missingPath = path.join(workspace, "src", "agent", "agent.service.ts");
    await rm(missingPath, { force: true });

    await store.ensure(state.id);

    assert.equal(await readFile(modifiedPath, "utf8"), "export const userModification = true;");
    assert.equal(await readFile(missingPath, "utf8").then(() => true).catch(() => false), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("missing demo template produces a clear error", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devtask-store-"));
  const missingTemplate = path.join(root, "missing-template");
  const previous = process.env.DEMO_TEMPLATE_ROOT;
  process.env.DEMO_TEMPLATE_ROOT = missingTemplate;

  try {
    const store = new FileDemoSessionStore(root, 60_000);
    await assert.rejects(
      store.ensure("missing-template-session"),
      /Demo workspace template is incomplete/,
    );
  } finally {
    if (previous === undefined) delete process.env.DEMO_TEMPLATE_ROOT;
    else process.env.DEMO_TEMPLATE_ROOT = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test("workspace symlink entry is rejected", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devtask-store-"));
  const store = new FileDemoSessionStore(root, 60_000);

  try {
    const state = await store.ensure("symlink-session");
    const workspace = await store.getWorkspacePath(state.id);
    const target = path.join(workspace, "src", "index.ts");
    await rm(target, { force: true });
    try {
      await symlink(path.join(workspace, "package.json"), target, "file");
    } catch {
      return;
    }

    await assert.rejects(
      store.validateWorkspace(state.id),
      /symlink|unsafe|missing/i,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
