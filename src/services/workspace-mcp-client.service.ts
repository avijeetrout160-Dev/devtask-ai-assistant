
import { Client, InMemoryTransport, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Transport } from "@modelcontextprotocol/client";

const MCP_CONNECTION_TIMEOUT_MS = 15000;

function isProductionMcpMode(): boolean {
  return (
    process.env.NODE_ENV === "production" ||
    process.env.RENDER === "true" ||
    process.env.DEPLOYMENT_MODE === "production"
  );
}

export interface WorkspaceMcpLaunch {
  projectRoot: string;
  tsxCli: string;
  entrypoint: string;
  cwd: string;
  workspaceRoot: string;
  env: Record<string, string>;
}

export function createProductionWorkspaceMcpServer(projectRoot: string): McpServer {
  const server = new McpServer({
    name: "devtask-workspace-server",
    version: "1.0.0",
  });

  const blockedDirectories = new Set([
    "node_modules", ".git", ".next", "dist", "build", "coverage", ".turbo", ".vercel",
  ]);
  const allowedExtensions = new Set([
    ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css", ".scss",
    ".md", ".html", ".yml", ".yaml",
  ]);

  async function resolveWorkspacePath(relativePath: string): Promise<string> {
    if (
      typeof relativePath !== "string" ||
      relativePath.includes("\0") ||
      path.isAbsolute(relativePath) ||
      path.win32.isAbsolute(relativePath)
    ) {
      throw new Error("Only relative paths inside the project are allowed.");
    }

    const segments = relativePath.replace(/\\/g, "/").split("/").filter(Boolean);
    if (segments.some((segment) => segment === ".." || segment === "." || segment.startsWith("."))) {
      throw new Error("Path traversal or hidden paths are not allowed.");
    }
    if (segments.some((segment) => blockedDirectories.has(segment.toLowerCase()))) {
      throw new Error("Access to this directory is blocked.");
    }

    const targetPath = path.resolve(projectRoot, ...segments);
    const relativeToRoot = path.relative(projectRoot, targetPath);
    if (relativeToRoot.startsWith("..") || path.isAbsolute(relativeToRoot)) {
      throw new Error("The requested path is outside the project workspace.");
    }

    let currentPath = projectRoot;
    for (const segment of segments) {
      currentPath = path.join(currentPath, segment);
      const details = await lstat(currentPath);
      if (details.isSymbolicLink()) throw new Error("Symbolic links are not accessible.");
    }

    const realRoot = await realpath(projectRoot);
    const realTarget = await realpath(targetPath);
    const realRelative = path.relative(realRoot, realTarget);
    if (realRelative.startsWith("..") || path.isAbsolute(realRelative)) {
      throw new Error("The requested path is outside the project workspace.");
    }
    return targetPath;
  }

  server.registerTool(
    "list_project_files",
    {
      description: "List files and folders in the session workspace.",
      inputSchema: {
        directoryPath: z.string().max(500).optional(),
      },
    },
    async ({ directoryPath }) => {
      try {
        const requestedPath = directoryPath?.trim() || "";
        const targetPath = await resolveWorkspacePath(requestedPath);
        const details = await lstat(targetPath);
        if (!details.isDirectory()) throw new Error("The requested path is not a directory.");
        const entries = await readdir(targetPath, { withFileTypes: true });
        const items = entries
          .filter((entry) =>
            !entry.name.startsWith(".") &&
            !blockedDirectories.has(entry.name.toLowerCase()) &&
            !entry.isSymbolicLink()
          )
          .filter((entry) =>
            entry.isDirectory() ||
            (entry.isFile() && allowedExtensions.has(path.extname(entry.name).toLowerCase()))
          )
          .map((entry) => ({
            name: entry.name,
            type: entry.isDirectory() ? "directory" as const : "file" as const,
          }));
        return {
          content: [{ type: "text" as const, text: JSON.stringify({
            workspace: "DevTask AI project",
            directory: requestedPath || ".",
            total: items.length,
            items,
          }, null, 2) }],
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: error instanceof Error ? error.message : "Workspace listing failed." }],
        };
      }
    },
  );

  server.registerTool(
    "read_project_file",
    {
      description: "Read an approved source or configuration file.",
      inputSchema: {
        filePath: z.string().trim().min(1).max(500),
      },
    },
    async ({ filePath }) => {
      try {
        const targetPath = await resolveWorkspacePath(filePath);
        const details = await lstat(targetPath);
        if (!details.isFile()) throw new Error("The requested path is not a regular file.");
        if (!allowedExtensions.has(path.extname(targetPath).toLowerCase())) {
          throw new Error("This file type is not allowed.");
        }
        if (details.size > 200 * 1024) throw new Error("The file exceeds the 200 KB read limit.");
        const content = await readFile(targetPath, "utf8");
        return {
          content: [{ type: "text" as const, text: JSON.stringify({
            workspace: "DevTask AI project",
            filePath,
            sizeBytes: details.size,
            content,
          }, null, 2) }],
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: error instanceof Error ? error.message : "Workspace read failed." }],
        };
      }
    },
  );

  return server;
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
  } else if (isProductionMcpMode()) {
    if (!workspaceRoot) throw new Error("A session workspace root is required.");
    const launch = await resolveWorkspaceMcpLaunch(workspaceRoot);
    const server = createProductionWorkspaceMcpServer(launch.workspaceRoot);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    transport = clientTransport;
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
