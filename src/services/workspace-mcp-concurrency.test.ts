import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { FileDemoSessionStore } from "../storage/demo-session-store.js";
import { connectToWorkspaceServer } from "./workspace-mcp-client.service.js";

test("two concurrent session MCP connections remain isolated", async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  const root = await mkdtemp(path.join(os.tmpdir(), "devtask-mcp-concurrent-"));
  const store = new FileDemoSessionStore(root, 60_000);
  const clients = [];

  try {
    const first = await store.ensure("concurrent-one");
    const second = await store.ensure("concurrent-two");
    const firstWorkspace = await store.getWorkspacePath(first.id);
    const secondWorkspace = await store.getWorkspacePath(second.id);

    const [firstClient, secondClient] = await Promise.all([
      connectToWorkspaceServer(firstWorkspace),
      connectToWorkspaceServer(secondWorkspace),
    ]);
    clients.push(firstClient, secondClient);

    const firstResult = await firstClient.callTool({
      name: "read_project_file",
      arguments: { filePath: "src/index.ts" },
    });
    const secondResult = await secondClient.callTool({
      name: "read_project_file",
      arguments: { filePath: "src/index.ts" },
    });

    assert.equal(firstResult.isError, undefined);
    assert.equal(secondResult.isError, undefined);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
    for (const client of clients) await client.close();
    await rm(root, { recursive: true, force: true });
  }
});
