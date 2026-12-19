
import { Client, InMemoryTransport, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import path from "node:path";
import { lstat } from "node:fs/promises";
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

export function createProductionTicketMcpServer(): McpServer {
  const tickets: Array<{
    id: string;
    title: string;
    description: string;
    priority: "Low" | "Medium" | "High";
    status: "Open" | "In Progress" | "Completed";
    acceptanceCriteria: string[];
  }> = [
    { id: "TASK-101", title: "Implement user login", description: "Create a login page with email and password.", priority: "High" as const, status: "Open" as const, acceptanceCriteria: ["User can enter email and password", "Validate required fields", "Display login errors"] },
    { id: "TASK-102", title: "Improve dashboard performance", description: "Optimise dashboard loading and API calls.", priority: "Medium" as const, status: "In Progress" as const, acceptanceCriteria: ["Reduce unnecessary API calls", "Improve initial loading time"] },
    { id: "TASK-103", title: "Implement password reset functionality", description: "Allow users to securely reset forgotten passwords.", priority: "High" as const, status: "Open" as const, acceptanceCriteria: ["User can request a password reset email", "Generate a secure reset token"] },
  ];
  const server = new McpServer({ name: "development-ticket-server", version: "1.0.0" });

  server.registerTool("get_ticket", {
    description: "Get a development ticket by ID.",
    inputSchema: { ticketId: z.string().trim().min(1).max(50) },
  }, async ({ ticketId }) => {
    const ticket = tickets.find((item) => item.id.toLowerCase() === ticketId.toLowerCase());
    if (!ticket) throw new Error(`Ticket ${ticketId} was not found.`);
    return { content: [{ type: "text" as const, text: JSON.stringify(ticket, null, 2) }] };
  });

  server.registerTool("list_tickets", {
    description: "List development tickets.",
    inputSchema: {
      status: z.enum(["Open", "In Progress", "Completed"]).optional(),
      priority: z.enum(["Low", "Medium", "High"]).optional(),
    },
  }, async ({ status, priority }) => {
    const results = tickets.filter((ticket) =>
      (!status || ticket.status === status) &&
      (!priority || ticket.priority === priority),
    );
    return { content: [{ type: "text" as const, text: JSON.stringify({ total: results.length, tickets: results }, null, 2) }] };
  });

  server.registerTool("search_tickets", {
    description: "Search development tickets.",
    inputSchema: { keyword: z.string().trim().min(1).max(200) },
  }, async ({ keyword }) => {
    const term = keyword.toLowerCase();
    const results = tickets.filter((ticket) =>
      [ticket.id, ticket.title, ticket.description, ...ticket.acceptanceCriteria].join(" ").toLowerCase().includes(term),
    );
    return { content: [{ type: "text" as const, text: JSON.stringify({ keyword, total: results.length, tickets: results }, null, 2) }] };
  });

  server.registerTool("create_ticket", {
    description: "Create a development ticket.",
    inputSchema: {
      title: z.string().trim().min(3).max(200),
      description: z.string().trim().min(5).max(5000),
      priority: z.enum(["Low", "Medium", "High"]),
      acceptanceCriteria: z.array(z.string().trim().min(1).max(1000)).min(1).max(20),
    },
  }, async ({ title, description, priority, acceptanceCriteria }) => {
    const highestId = tickets.reduce((highest, ticket) => Math.max(highest, Number(ticket.id.replace("TASK-", ""))), 100);
    const ticket = {
      id: `TASK-${highestId + 1}`,
      title,
      description,
      priority,
      status: "Open" as const,
      acceptanceCriteria,
    };
    tickets.push(ticket);
    return { content: [{ type: "text" as const, text: JSON.stringify({ message: "Ticket created successfully.", ticket }, null, 2) }] };
  });

  server.registerTool("update_ticket_status", {
    description: "Update a ticket status.",
    inputSchema: {
      ticketId: z.string().trim().min(1).max(50),
      status: z.enum(["Open", "In Progress", "Completed"]),
    },
  }, async ({ ticketId, status }) => {
    const ticket = tickets.find((item) => item.id.toLowerCase() === ticketId.toLowerCase());
    if (!ticket) throw new Error(`Ticket ${ticketId} was not found.`);
    const previousStatus = ticket.status;
    ticket.status = status;
    return { content: [{ type: "text" as const, text: JSON.stringify({ message: "Ticket status updated successfully.", ticketId, previousStatus, newStatus: ticket.status }, null, 2) }] };
  });

  return server;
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
  } else if (isProductionMcpMode()) {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await createProductionTicketMcpServer().connect(serverTransport);
    transport = clientTransport;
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
