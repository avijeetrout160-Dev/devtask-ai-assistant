import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { resolveWorkspaceMcpLaunch } from "./workspace-mcp-client.service.js";

test("workspace MCP launch resolves absolute entrypoint and workspace root", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "devtask-mcp-launch-"));
  try {
    const launch = await resolveWorkspaceMcpLaunch(workspace);
    assert.equal(path.isAbsolute(launch.tsxCli), true);
    assert.equal(path.isAbsolute(launch.entrypoint), true);
    assert.equal(path.isAbsolute(launch.cwd), true);
    assert.equal(path.isAbsolute(launch.workspaceRoot), true);
    assert.equal(launch.env.DEMO_WORKSPACE_ROOT, launch.workspaceRoot);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("workspace MCP launch rejects missing workspace root", async () => {
  await assert.rejects(
    resolveWorkspaceMcpLaunch("/missing/devtask-workspace"),
    /missing or unsafe/,
  );
});

test("workspace MCP launch rejects a workspace file instead of directory", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devtask-mcp-launch-"));
  try {
    const workspace = path.join(root, "workspace.txt");
    await mkdir(root, { recursive: true });
    await import("node:fs/promises").then(({ writeFile }) =>
      writeFile(workspace, "not a directory", "utf8"),
    );
    await assert.rejects(
      resolveWorkspaceMcpLaunch(workspace),
      /missing or unsafe/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
