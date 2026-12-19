
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import path from "node:path";
import { lstat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Transport } from "@modelcontextprotocol/client";

const MCP_CONNECTION_TIMEOUT_MS = 15000;

export interface TicketMcpLaunch {
  projectRoot: string;
  tsxCli: string;
  entrypoint: string;
  cwd: string;
  env: Record<string, string>;
}

export async function resolveTicketMcpLaunch(): Promise<TicketMcpLaunch> {
  const currentFile = fileURLToPath(import.meta.url);
  const projectRoot = path.resolve(path.dirname(currentFile), "../..");
  const tsxCli = path.resolve(projectRoot, "node_modules", "tsx", "dist", "cli.mjs");
  const entrypoint = path.resolve(projectRoot, "src", "server", "ticket-server.ts");

  for (const requiredPath of [tsxCli, entrypoint]) {
    const stats = await lstat(requiredPath);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new Error(`Ticket MCP launch path is unavailable: ${requiredPath}`);
    }
  }

  return {
    projectRoot,
    tsxCli,
    entrypoint,
    cwd: projectRoot,
    env: process.env as Record<string, string>,
  };
}

// Connect our application to the local ticket MCP server.
export async function connectToTicketServer(): Promise<Client> {
  const client = new Client({
    name: "ai-development-task-assistant",
    version: "1.0.0",
  });

  const remoteUrl = process.env.TICKET_MCP_URL?.trim();
  let transport: Transport;
  if (remoteUrl) {
    transport = new StreamableHTTPClientTransport(new URL(remoteUrl));
  } else {
    const launch = await resolveTicketMcpLaunch();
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
    console.log("Connecting to Development Ticket MCP Server...");

    await Promise.race([
      client.connect(transport),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          if (closedEarly) {
            reject(new Error(
              `Ticket MCP process exited before initialization completed.${stderrOutput ? ` Stderr: ${stderrOutput}` : ""}`,
            ));
          } else {
            reject(new Error(
              `Ticket MCP initialization timed out after ${MCP_CONNECTION_TIMEOUT_MS}ms.${stderrOutput ? ` Stderr: ${stderrOutput}` : ""}`,
            ));
          }
        }, MCP_CONNECTION_TIMEOUT_MS);
      }),
    ]);

    console.log("Connected to Development Ticket MCP Server");

    return client;
  } catch (error) {
    console.error("MCP connection failed:", error);

    try {
      await client.close();
      console.log("Failed MCP connection cleaned up.");
    } catch (cleanupError) {
      console.warn("MCP cleanup warning:", cleanupError);
    }

    const message =
      error instanceof Error
        ? error.message
        : "Unknown connection error.";

    throw new Error(`Unable to connect to Ticket MCP Server: ${message}`);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}
