
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const MCP_CONNECTION_TIMEOUT_MS = 15000;

// Connect our application to the local ticket MCP server.
export async function connectToTicketServer(): Promise<Client> {
  const client = new Client({
    name: "ai-development-task-assistant",
    version: "1.0.0",
  });

  const remoteUrl = process.env.TICKET_MCP_URL?.trim();
  const transport = remoteUrl
    ? new StreamableHTTPClientTransport(new URL(remoteUrl))
    : new StdioClientTransport({
        command: process.execPath,
        args: [
          "node_modules/tsx/dist/cli.mjs",
          "src/server/ticket-server.ts",
        ],
        cwd: process.cwd(),
      });

  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    console.log("Connecting to Development Ticket MCP Server...");

    await Promise.race([
      client.connect(transport),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          reject(
            new Error(
              `MCP connection timed out after ${MCP_CONNECTION_TIMEOUT_MS}ms.`
            )
          );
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
