
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import {
  lstat,
  readdir,
  readFile,
  realpath,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REQUIRED_DEMO_FILES } from "../demo-template/required-files.js";

// Permanently restrict the server to the DevTask AI project root.
const currentFile = fileURLToPath(import.meta.url);
const projectRoot = process.env.DEMO_WORKSPACE_ROOT
  ? path.resolve(process.env.DEMO_WORKSPACE_ROOT)
  : path.resolve(path.dirname(currentFile), "../..");

async function verifyWorkspaceTemplate(): Promise<void> {
  const rootStats = await lstat(projectRoot);
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
    throw new Error("Session workspace root is unsafe or missing.");
  }
  const realRoot = await realpath(projectRoot);

  for (const relativePath of REQUIRED_DEMO_FILES) {
    const requiredPath = path.join(projectRoot, relativePath);
    const relative = path.relative(realRoot, path.resolve(requiredPath));
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error(`Unsafe workspace path: ${relativePath}`);
    }
    try {
      const stats = await lstat(requiredPath);
      if (stats.isSymbolicLink() || !stats.isFile()) {
        throw new Error(`Unsafe or unreadable workspace entry: ${relativePath}`);
      }
      await readFile(requiredPath, "utf8");
    } catch (error) {
      throw new Error(
        `Workspace initialization incomplete: missing or unreadable ${relativePath} (${error instanceof Error ? error.message : "unknown error"})`,
      );
    }
  }
}

const server = new McpServer({
  name: "devtask-workspace-server",
  version: "1.0.0",
});

const blockedDirectories = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  "coverage",
  ".turbo",
  ".vercel",
]);

const allowedExtensions = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".css",
  ".scss",
  ".md",
  ".html",
  ".yml",
  ".yaml",
]);

const MAX_FILE_SIZE = 200 * 1024;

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

async function executeTool<T>(
  toolName: string,
  operation: () => Promise<T>
) {
  try {
    return successResponse(await operation());
  } catch (error) {
    console.error(`Workspace MCP tool ${toolName} failed:`, error);

    return errorResponse(
      error instanceof Error
        ? error.message
        : `Unexpected error while executing ${toolName}.`
    );
  }
}

/**
 * Validate a relative path and ensure every existing path component
 * is inside the project root and is not a symbolic link.
 */
async function resolveWorkspacePath(relativePath: string) {
  if (
    typeof relativePath !== "string" ||
    relativePath.includes("\0") ||
    path.isAbsolute(relativePath) ||
    path.win32.isAbsolute(relativePath)
  ) {
    throw new Error("Only relative paths inside the project are allowed.");
  }

  const segments = relativePath
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean);

  if (segments.some((segment) => segment === ".." || segment === ".")) {
    throw new Error("Path traversal is not allowed.");
  }

  if (segments.some((segment) => segment.startsWith("."))) {
    throw new Error("Hidden files and folders are not accessible.");
  }

  if (
    segments.some((segment) =>
      blockedDirectories.has(segment.toLowerCase())
    )
  ) {
    throw new Error("Access to this directory is blocked.");
  }

  const targetPath = path.resolve(projectRoot, ...segments);
  const relativeToRoot = path.relative(projectRoot, targetPath);

  if (
    relativeToRoot.startsWith("..") ||
    path.isAbsolute(relativeToRoot)
  ) {
    throw new Error("The requested path is outside the project workspace.");
  }

  let currentPath = projectRoot;

  for (const segment of segments) {
    currentPath = path.join(currentPath, segment);

    const details = await lstat(currentPath);

    if (details.isSymbolicLink()) {
      throw new Error("Symbolic links are not accessible.");
    }
  }

  const actualRoot = await realpath(projectRoot);
  const actualTarget = await realpath(targetPath);
  const actualRelative = path.relative(actualRoot, actualTarget);

  if (
    actualRelative.startsWith("..") ||
    path.isAbsolute(actualRelative)
  ) {
    throw new Error("The requested path is outside the project workspace.");
  }

  return targetPath;
}

// Tool 1: List files and folders.
server.registerTool(
  "list_project_files",
  {
    description:
      "List files and folders inside the DevTask AI project workspace. Use a relative directory path. Defaults to the project root.",
    inputSchema: {
      directoryPath: z
        .string()
        .max(500)
        .optional()
        .describe('Relative directory path, for example "." or "src/server"'),
    },
  },
  async ({ directoryPath }) =>
    executeTool("list_project_files", async () => {
      const requestedPath = directoryPath?.trim() || "";
      const targetPath = await resolveWorkspacePath(requestedPath);
      const details = await lstat(targetPath);

      if (!details.isDirectory()) {
        throw new Error("The requested path is not a directory.");
      }

      const entries = await readdir(targetPath, {
        withFileTypes: true,
      });

      const items: Array<{
        name: string;
        type: "directory" | "file";
      }> = [];

      for (const entry of entries) {
        if (
          entry.name.startsWith(".") ||
          blockedDirectories.has(entry.name.toLowerCase()) ||
          entry.isSymbolicLink()
        ) {
          continue;
        }

        if (entry.isDirectory()) {
          items.push({
            name: entry.name,
            type: "directory",
          });

          continue;
        }

        if (
          entry.isFile() &&
          allowedExtensions.has(path.extname(entry.name).toLowerCase())
        ) {
          items.push({
            name: entry.name,
            type: "file",
          });
        }
      }

      return {
        workspace: "DevTask AI project",
        directory: requestedPath || ".",
        total: items.length,
        items,
      };
    })
);

// Tool 2: Read an approved source or configuration file.
server.registerTool(
  "read_project_file",
  {
    description:
      "Read a source or configuration file inside the DevTask AI project. Hidden files, secrets, environment files, blocked folders and files larger than 200 KB cannot be read.",
    inputSchema: {
      filePath: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .describe('Relative file path, for example "src/server/api-server.ts"'),
    },
  },
  async ({ filePath }) =>
    executeTool("read_project_file", async () => {
      const targetPath = await resolveWorkspacePath(filePath);
      const details = await lstat(targetPath);

      if (!details.isFile()) {
        throw new Error("The requested path is not a regular file.");
      }

      const extension = path.extname(targetPath).toLowerCase();

      if (!allowedExtensions.has(extension)) {
        throw new Error("This file type is not allowed.");
      }

      if (details.size > MAX_FILE_SIZE) {
        throw new Error("The file exceeds the 200 KB read limit.");
      }

      const content = await readFile(targetPath, "utf8");

      return {
        workspace: "DevTask AI project",
        filePath,
        sizeBytes: details.size,
        content,
      };
    })
);

console.error("DevTask AI Workspace MCP Server starting...");
console.error(`Workspace root: ${projectRoot}`);

void verifyWorkspaceTemplate()
  .then(() => serveStdio(() => server))
  .catch((error) => {
    console.error(
      "Workspace MCP startup failed:",
      error instanceof Error ? error.message : String(error),
    );
    process.exitCode = 1;
  });
