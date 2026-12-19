
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import path from "node:path";
import { lstat, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Transport } from "@modelcontextprotocol/client";

const MCP_CONNECTION_TIMEOUT_MS = 15000;

export interface WorkspaceMcpLaunch {
  projectRoot: string;
  tsxCli: string;
  entrypoint: string;
  cwd: string;
  workspaceRoot: string;
  env: Record<string, string>;
}

export async function resolveWorkspaceMcpLaunch(
  workspaceRoot: string,
): Promise<WorkspaceMcpLaunch> {
  if (!workspaceRoot?.trim()) {
    throw new Error("A session workspace root is required.");
  }

  const currentFile = fileURLToPath(import.meta.url);
  const projectRoot = path.resolve(path.dirname(currentFile), "../..");
  const resolvedWorkspace = path.resolve(workspaceRoot);

  try {
    const rootStats = await lstat(resolvedWorkspace);
    if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
      throw new Error("Session workspace root is missing or unsafe.");
    }
    await realpath(resolvedWorkspace);
  } catch (error) {
    if (error instanceof Error && /missing or unsafe/.test(error.message)) throw error;
    throw new Error("Session workspace root is missing or unsafe.");
  }

  const tsxCli = path.resolve(projectRoot, "node_modules", "tsx", "dist", "cli.mjs");
  const entrypoint = path.resolve(projectRoot, "src", "server", "workspace-server.ts");

  for (const requiredPath of [tsxCli, entrypoint]) {
    const stats = await lstat(requiredPath);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new Error(`Workspace MCP launch path is unavailable: ${requiredPath}`);
    }
  }

  return {
    projectRoot,
    tsxCli,
    entrypoint,
    cwd: projectRoot,
    workspaceRoot: resolvedWorkspace,
    env: {
      ...process.env as Record<string, string>,
      DEMO_WORKSPACE_ROOT: resolvedWorkspace,
    },
  };
}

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
  let transport: Transport;
  let launch: WorkspaceMcpLaunch | null = null;

  if (remoteUrl) {
    transport = new StreamableHTTPClientTransport(new URL(remoteUrl));
  } else {
    if (!workspaceRoot) {
      throw new Error("A session workspace root is required.");
    }
    launch = await resolveWorkspaceMcpLaunch(workspaceRoot);
    transport = new StdioClientTransport({
      command: process.execPath,
      args: [launch.tsxCli, launch.entrypoint],
      cwd: launch.cwd,
      env: launch.env,
      stderr: "pipe",
    });
  }

  let timeout: ReturnType<typeof setTimeout> | undefined;
  let stderrOutput = "";
  let closedEarly = false;

  if (transport instanceof StdioClientTransport) {
    transport.onclose = () => {
      closedEarly = true;
    };
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderrOutput = `${stderrOutput}${chunk.toString("utf8")}`.slice(-8000);
    });
  } else {
    transport.onclose = () => {
      closedEarly = true;
    };
  }

  try {
    console.log("Connecting to DevTask AI Workspace MCP Server...");

    await Promise.race([
      client.connect(transport),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          if (closedEarly) {
            reject(new Error(
              `Workspace MCP process exited before initialization completed.${stderrOutput ? ` Stderr: ${stderrOutput}` : ""}`,
            ));
          } else {
            reject(new Error(
              `Workspace MCP initialization timed out after ${MCP_CONNECTION_TIMEOUT_MS}ms.${stderrOutput ? ` Stderr: ${stderrOutput}` : ""}`,
            ));
          }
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
