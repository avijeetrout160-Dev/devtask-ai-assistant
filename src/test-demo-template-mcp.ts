import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { FileDemoSessionStore } from "./storage/demo-session-store.js";
import { REQUIRED_DEMO_FILES } from "./demo-template/required-files.js";
import { connectToWorkspaceServer } from "./services/workspace-mcp-client.service.js";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "devtask-template-mcp-"));
  const store = new FileDemoSessionStore(root, 60_000);

  try {
    const state = await store.ensure("template-mcp-session");
    const workspace = await store.getWorkspacePath(state.id);
    const client = await connectToWorkspaceServer(workspace);

    try {
      for (const filePath of REQUIRED_DEMO_FILES) {
        const result = await client.callTool({
          name: "read_project_file",
          arguments: { filePath },
        });
        if (result.isError) {
          throw new Error(`Failed to read ${filePath}`);
        }
      }
      console.log(`ALL ${REQUIRED_DEMO_FILES.length}/16 DEMO TEMPLATE FILES READABLE`);
    } finally {
      await client.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
