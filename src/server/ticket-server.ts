
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";

// Ticket types
type TicketPriority = "Low" | "Medium" | "High";
type TicketStatus = "Open" | "In Progress" | "Completed";

interface Ticket {
  id: string;
  title: string;
  description: string;
  priority: TicketPriority;
  status: TicketStatus;
  acceptanceCriteria: string[];
}

// Sample development tickets
const tickets: Ticket[] = [
  {
    id: "TASK-101",
    title: "Implement user login",
    description: "Create a login page with email and password.",
    priority: "High",
    status: "Open",
    acceptanceCriteria: [
      "User can enter email and password",
      "Validate required fields",
      "Display login errors",
    ],
  },
  {
    id: "TASK-102",
    title: "Improve dashboard performance",
    description: "Optimise dashboard loading and API calls.",
    priority: "Medium",
    status: "In Progress",
    acceptanceCriteria: [
      "Reduce unnecessary API calls",
      "Improve initial loading time",
    ],
  },
  {
    id: "TASK-103",
    title: "Implement password reset functionality",
    description:
      "Allow users to securely reset forgotten passwords using their registered email address.",
    priority: "High",
    status: "Open",
    acceptanceCriteria: [
      "User can request a password reset email",
      "Generate a secure password reset token",
      "Validate token expiry before allowing password changes",
      "Display appropriate success and error messages",
    ],
  },
];

// Create MCP server
export const ticketMcpServer = new McpServer({
  name: "development-ticket-server",
  version: "1.0.0",
});

// Standard successful response
function successResponse(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

// Standard error response
function errorResponse(message: string) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          success: false,
          error: message,
        }),
      },
    ],
    isError: true,
  };
}

// Safely handle unexpected tool errors
async function executeTool<T>(
  toolName: string,
  operation: () => Promise<T> | T
) {
  try {
    const result = await operation();
    return successResponse(result);
  } catch (error) {
    console.error(`MCP tool ${toolName} failed:`, error);

    return errorResponse(
      error instanceof Error
        ? error.message
        : `Unexpected error while executing ${toolName}.`
    );
  }
}

// 1. Get ticket by ID
ticketMcpServer.registerTool(
  "get_ticket",
  {
    description: "Get development ticket details using its ticket ID.",
    inputSchema: {
      ticketId: z.string().trim().min(1).max(50),
    },
  },
  async ({ ticketId }) =>
    executeTool("get_ticket", () => {
      const ticket = tickets.find(
        (item) => item.id.toLowerCase() === ticketId.toLowerCase()
      );

      if (!ticket) {
        throw new Error(`Ticket ${ticketId} was not found.`);
      }

      return ticket;
    })
);

// 2. List tickets with optional filters
ticketMcpServer.registerTool(
  "list_tickets",
  {
    description:
      "List development tickets. Optionally filter by status or priority.",
    inputSchema: {
      status: z
        .enum(["Open", "In Progress", "Completed"])
        .optional(),
      priority: z.enum(["Low", "Medium", "High"]).optional(),
    },
  },
  async ({ status, priority }) =>
    executeTool("list_tickets", () => {
      const results = tickets.filter((ticket) => {
        const matchesStatus = !status || ticket.status === status;
        const matchesPriority = !priority || ticket.priority === priority;

        return matchesStatus && matchesPriority;
      });

      return {
        total: results.length,
        tickets: results,
      };
    })
);

// 3. Search tickets by keyword
ticketMcpServer.registerTool(
  "search_tickets",
  {
    description:
      "Search development tickets using keywords in their ID, title, description, or acceptance criteria.",
    inputSchema: {
      keyword: z.string().trim().min(1).max(200),
    },
  },
  async ({ keyword }) =>
    executeTool("search_tickets", () => {
      const searchTerm = keyword.toLowerCase();

      const results = tickets.filter((ticket) => {
        const searchableText = [
          ticket.id,
          ticket.title,
          ticket.description,
          ...ticket.acceptanceCriteria,
        ]
          .join(" ")
          .toLowerCase();

        return searchableText.includes(searchTerm);
      });

      return {
        keyword,
        total: results.length,
        tickets: results,
      };
    })
);

// 4. Create a new development ticket
ticketMcpServer.registerTool(
  "create_ticket",
  {
    description: "Create a new development ticket.",
    inputSchema: {
      title: z.string().trim().min(3).max(200),
      description: z.string().trim().min(5).max(5000),
      priority: z.enum(["Low", "Medium", "High"]),
      acceptanceCriteria: z
        .array(z.string().trim().min(1).max(1000))
        .min(1)
        .max(20),
    },
  },
  async ({ title, description, priority, acceptanceCriteria }) =>
    executeTool("create_ticket", () => {
      const highestId = tickets.reduce((highest, ticket) => {
        const number = Number(ticket.id.replace("TASK-", ""));
        return Math.max(highest, number);
      }, 100);

      const newTicket: Ticket = {
        id: `TASK-${highestId + 1}`,
        title,
        description,
        priority,
        status: "Open",
        acceptanceCriteria,
      };

      tickets.push(newTicket);

      return {
        message: "Ticket created successfully.",
        ticket: newTicket,
      };
    })
);

// 5. Update ticket status
ticketMcpServer.registerTool(
  "update_ticket_status",
  {
    description: "Update the status of an existing development ticket.",
    inputSchema: {
      ticketId: z.string().trim().min(1).max(50),
      status: z.enum(["Open", "In Progress", "Completed"]),
    },
  },
  async ({ ticketId, status }) =>
    executeTool("update_ticket_status", () => {
      const ticket = tickets.find(
        (item) => item.id.toLowerCase() === ticketId.toLowerCase()
      );

      if (!ticket) {
        throw new Error(`Ticket ${ticketId} was not found.`);
      }

      const previousStatus = ticket.status;
      ticket.status = status;

      return {
        message: "Ticket status updated successfully.",
        ticketId: ticket.id,
        previousStatus,
        newStatus: ticket.status,
      };
    })
);

// Start MCP server using standard input/output
console.error("Development Ticket MCP Server starting...");
serveStdio(() => ticketMcpServer);
