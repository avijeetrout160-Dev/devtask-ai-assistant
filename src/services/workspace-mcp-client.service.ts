
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const MCP_CONNECTION_TIMEOUT_MS = 15000;

/**
 * Connect to the read-only DevTask AI workspace MCP server.
 *
 * The workspace server independently enforces access restrictions
 * to the DevTask AI project root.
 */
export async function connectToWorkspaceServer(workspaceRoot?: string): Promise<Client> {
  const client = new Client({
    name: "devtask-workspace-client",
    version: "1.0.0",
  });

  const remoteUrl = process.env.WORKSPACE_MCP_URL?.trim();
  const transport = remoteUrl
    ? new StreamableHTTPClientTransport(new URL(remoteUrl))
    : new StdioClientTransport({
        command: process.execPath,
        args: [
          "node_modules/tsx/dist/cli.mjs",
          "src/server/workspace-server.ts",
        ],
        cwd: process.cwd(),
        env: {
          ...process.env,
          ...(workspaceRoot ? { DEMO_WORKSPACE_ROOT: workspaceRoot } : {}),
        },
      });

  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    console.log("Connecting to DevTask AI Workspace MCP Server...");

    await Promise.race([
      client.connect(transport),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          reject(
            new Error(
              `Workspace MCP connection timed out after ${MCP_CONNECTION_TIMEOUT_MS}ms.`
            )
          );
        }, MCP_CONNECTION_TIMEOUT_MS);
      }),
    ]);

    console.log("Connected to DevTask AI Workspace MCP Server");

    return client;
  } catch (error) {
    console.error("Workspace MCP connection failed:", error);

    try {
      await client.close();
      console.log("Workspace MCP connection cleanup completed.");
    } catch (cleanupError) {
      console.warn("Workspace MCP cleanup warning:", cleanupError);
    }

    const message =
      error instanceof Error
        ? error.message
        : "Unknown connection error.";

    throw new Error(
      `Unable to connect to Workspace MCP Server: ${message}`
    );
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}
