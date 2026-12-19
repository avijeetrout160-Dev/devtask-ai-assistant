
import {
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import type {
  CodeChangeProposal,
  ProposedFileChange,
} from "./code-change-proposal.service.js";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROJECT_ROOT = process.env.DEMO_WORKSPACE_ROOT
  ? path.resolve(process.env.DEMO_WORKSPACE_ROOT)
  : path.resolve(currentDirectory, "../..");
const BACKUP_ROOT = process.env.DEMO_BACKUP_ROOT
  ? path.resolve(process.env.DEMO_BACKUP_ROOT)
  : path.join(os.tmpdir(), "devtask-ai-backups");

const MAX_FILES = 5;
const MAX_FILE_SIZE = 200_000;

const ALLOWED_EXTENSIONS = new Set([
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

const BLOCKED_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  "coverage",
  ".turbo",
  ".vercel",
]);

interface ValidatedFile {
  change: ProposedFileChange;
  absolutePath: string;
  parentPath: string;
  originalMode: number;
}

export interface AppliedProposalRecord {
  backupDirectory: string;
  files: Array<{
    change: ProposedFileChange;
    originalMode: number;
  }>;
}

export function getAppliedProposalRecord(
  proposalId: string,
): AppliedProposalRecord | null {
  return appliedProposalRegistry.get(proposalId) ?? null;
}

// In-memory records make rollback available while this backend process is running.
// These records are intentionally not accepted from the frontend.
const appliedProposalRegistry = new Map<string, AppliedProposalRecord>();

export interface CodeApplicationResult {
  success: true;
  message: string;
  proposalId: string;
  modifiedFiles: string[];
  createdFiles: string[];
  backupDirectory: string;
  rollbackAvailable: true;
}

function validateRelativePath(filePath: string): string[] {
  if (
    typeof filePath !== "string" ||
    !filePath.trim() ||
    filePath.includes("\\") ||
    filePath.includes("\0") ||
    path.isAbsolute(filePath) ||
    path.win32.isAbsolute(filePath)
  ) {
    throw new Error("Invalid project file path.");
  }

  const segments = filePath.split("/");

  if (
    segments.some(
      (segment) =>
        !segment ||
        segment === "." ||
        segment === ".." ||
        segment.startsWith(".") ||
        segment.includes(":"),
    )
  ) {
    throw new Error(`Unsafe project file path: ${filePath}`);
  }

  if (
    segments.some((segment) =>
      BLOCKED_DIRECTORIES.has(segment.toLowerCase()),
    )
  ) {
    throw new Error(`Access to this directory is blocked: ${filePath}`);
  }

  const extension = path.extname(filePath).toLowerCase();

  if (!ALLOWED_EXTENSIONS.has(extension)) {
    throw new Error(`Unsupported file type: ${filePath}`);
  }

  return segments;
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

async function verifyExistingParent(
  parentPath: string,
  filePath: string,
  projectRoot: string,
): Promise<void> {
  const root = await realpath(projectRoot);
  const relativeParent = path.relative(root, parentPath);

  if (
    relativeParent.startsWith("..") ||
    path.isAbsolute(relativeParent)
  ) {
    throw new Error(`Parent directory is outside the project: ${filePath}`);
  }

  let currentPath = root;

  const segments = relativeParent
    ? relativeParent.split(path.sep)
    : [];

  for (const segment of segments) {
    currentPath = path.join(currentPath, segment);

    const stats = await lstat(currentPath);

    if (stats.isSymbolicLink()) {
      throw new Error(`Symbolic links are not allowed: ${filePath}`);
    }

    if (!stats.isDirectory()) {
      throw new Error(`Invalid parent directory: ${filePath}`);
    }
  }

  const resolvedParent = await realpath(parentPath);

  if (
    resolvedParent !== root &&
    !resolvedParent.startsWith(root + path.sep)
  ) {
    throw new Error(`Parent directory escaped the project: ${filePath}`);
  }
}

async function validateTargetFile(
  change: ProposedFileChange,
  projectRoot: string,
): Promise<ValidatedFile> {
  const segments = validateRelativePath(change.filePath);

  const absolutePath = path.resolve(projectRoot, ...segments);
  const relativeTarget = path.relative(projectRoot, absolutePath);

  if (
    relativeTarget.startsWith("..") ||
    path.isAbsolute(relativeTarget)
  ) {
    throw new Error(`File is outside the project root: ${change.filePath}`);
  }

  const parentPath = path.dirname(absolutePath);

  await verifyExistingParent(parentPath, change.filePath, projectRoot);

  if (
    !change.proposedContent ||
    change.proposedContent.length > MAX_FILE_SIZE
  ) {
    throw new Error(`Invalid proposed content: ${change.filePath}`);
  }

  if (change.operation === "update") {
    let stats;

    try {
      stats = await lstat(absolutePath);
    } catch (error) {
      if (isNotFoundError(error)) {
        throw new Error(
          `File no longer exists: ${change.filePath}. Generate a new proposal.`,
        );
      }

      throw error;
    }

    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new Error(`Target is not a regular file: ${change.filePath}`);
    }

    const resolvedTarget = await realpath(absolutePath);
    const resolvedRoot = await realpath(projectRoot);

    if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
      throw new Error(`File escaped the project root: ${change.filePath}`);
    }

    if (stats.size > MAX_FILE_SIZE) {
      throw new Error(`File exceeds the size limit: ${change.filePath}`);
    }

    const currentContent = await readFile(absolutePath, "utf8");

    if (currentContent !== change.originalContent) {
      throw new Error(
        `File has changed since the proposal was generated: ${change.filePath}. Generate a new proposal.`,
      );
    }

    if (change.proposedContent === change.originalContent) {
      throw new Error(`No actual changes detected: ${change.filePath}`);
    }

    return {
      change,
      absolutePath,
      parentPath,
      originalMode: stats.mode,
    };
  }

  if (change.operation === "create") {
    if (change.originalContent !== "") {
      throw new Error(
        `A new file must have empty original content: ${change.filePath}`,
      );
    }

    try {
      await lstat(absolutePath);

      throw new Error(
        `Cannot create ${change.filePath}: the target already exists.`,
      );
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw error;
      }
    }

    return {
      change,
      absolutePath,
      parentPath,
      originalMode: 0o666,
    };
  }

  throw new Error(`Unsupported file operation: ${change.filePath}`);
}

async function atomicWrite(
  targetPath: string,
  content: string,
  mode: number,
): Promise<void> {
  const temporaryPath = `${targetPath}.${randomUUID()}.devtask-tmp`;

  try {
    await writeFile(temporaryPath, content, {
      encoding: "utf8",
      flag: "wx",
      mode,
    });

    await rename(temporaryPath, targetPath);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function createNewFile(
  file: ValidatedFile,
  projectRoot: string,
): Promise<void> {
  await verifyExistingParent(
    file.parentPath,
    file.change.filePath,
    projectRoot,
  );

  // Exclusive creation prevents overwriting an existing target.
  await writeFile(file.absolutePath, file.change.proposedContent, {
    encoding: "utf8",
    flag: "wx",
    mode: file.originalMode,
  });
}

async function revalidateBeforeApplication(
  file: ValidatedFile,
  projectRoot: string,
): Promise<void> {
  await verifyExistingParent(
    file.parentPath,
    file.change.filePath,
    projectRoot,
  );

  if (file.change.operation === "create") {
    try {
      await lstat(file.absolutePath);

      throw new Error(
        `Cannot create ${file.change.filePath}: the target already exists.`,
      );
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw error;
      }
    }

    return;
  }

  const stats = await lstat(file.absolutePath);

  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error(
      `Target is no longer a regular file: ${file.change.filePath}`,
    );
  }

  const latestContent = await readFile(file.absolutePath, "utf8");

  if (latestContent !== file.change.originalContent) {
    throw new Error(
      `File changed during approval: ${file.change.filePath}. No changes were applied.`,
    );
  }
}

export async function applyApprovedCodeProposal(
  proposal: CodeChangeProposal,
  projectRoot: string,
): Promise<CodeApplicationResult> {
  if (!proposal || !proposal.proposalId) {
    throw new Error("A valid code proposal is required.");
  }

  if (
    proposal.approvalRequired !== true ||
    proposal.filesWillBeModified !== false
  ) {
    throw new Error("The proposal is not in an approvable state.");
  }

  if (
    !Array.isArray(proposal.changes) ||
    proposal.changes.length === 0 ||
    proposal.changes.length > MAX_FILES
  ) {
    throw new Error(
      "The proposal contains an invalid number of file changes.",
    );
  }

  const validatedFiles: ValidatedFile[] = [];
  const seenPaths = new Set<string>();

  // Validate every target before modifying any file.
  for (const change of proposal.changes) {
    if (seenPaths.has(change.filePath)) {
      throw new Error(`Duplicate file path: ${change.filePath}`);
    }

    seenPaths.add(change.filePath);
    validatedFiles.push(await validateTargetFile(change, projectRoot));
  }

  const sessionBackupRoot = path.join(projectRoot, ".devtask-backups");
  const backupDirectory = path.join(
    sessionBackupRoot,
    `${Date.now()}-${randomUUID()}`,
  );

  const appliedFiles: ValidatedFile[] = [];

  await mkdir(backupDirectory, { recursive: true });

  try {
    // Back up existing files only. New files have no original content.
    for (const file of validatedFiles) {
      if (file.change.operation !== "update") {
        continue;
      }

      const backupPath = path.join(
        backupDirectory,
        ...file.change.filePath.split("/"),
      );

      await mkdir(path.dirname(backupPath), { recursive: true });

      await writeFile(backupPath, file.change.originalContent, {
        encoding: "utf8",
        flag: "wx",
      });
    }

    // Recheck every target immediately before applying.
    for (const file of validatedFiles) {
      await revalidateBeforeApplication(file, projectRoot);
    }

    for (const file of validatedFiles) {
      if (file.change.operation === "create") {
        await createNewFile(file, projectRoot);
      } else {
        await atomicWrite(
          file.absolutePath,
          file.change.proposedContent,
          file.originalMode,
        );
      }

      appliedFiles.push(file);
    }

    const modifiedFiles = appliedFiles
      .filter((file) => file.change.operation === "update")
      .map((file) => file.change.filePath);

    const createdFiles = appliedFiles
      .filter((file) => file.change.operation === "create")
      .map((file) => file.change.filePath);

    // Keep trusted rollback metadata on the server, keyed by proposal ID.
    appliedProposalRegistry.set(proposal.proposalId, {
      backupDirectory,
      files: appliedFiles.map((file) => ({
        change: { ...file.change },
        originalMode: file.originalMode,
      })),
    });

    return {
      success: true,
      message: "Approved code changes applied successfully.",
      proposalId: proposal.proposalId,
      modifiedFiles,
      createdFiles,
      backupDirectory,
      rollbackAvailable: true,
    };
  } catch (error) {
    const rollbackErrors: string[] = [];

    for (const file of [...appliedFiles].reverse()) {
      try {
        if (file.change.operation === "create") {
          // Never remove a file if someone changed it after creation.
          const currentContent = await readFile(
            file.absolutePath,
            "utf8",
          );

          if (currentContent !== file.change.proposedContent) {
            throw new Error(
              "Created file changed after application; refusing to remove it.",
            );
          }

          await rm(file.absolutePath);
        } else {
          await atomicWrite(
            file.absolutePath,
            file.change.originalContent,
            file.originalMode,
          );
        }
      } catch (rollbackError) {
        rollbackErrors.push(
          `${file.change.filePath}: ${
            rollbackError instanceof Error
              ? rollbackError.message
              : "Unknown rollback error"
          }`,
        );
      }
    }

    if (rollbackErrors.length > 0) {
      throw new Error(
        `Application failed and rollback was incomplete. Backups: ${backupDirectory}. Rollback errors: ${rollbackErrors.join("; ")}`,
      );
    }

    throw error;
  }
}

export interface CodeRollbackResult {
  success: true;
  proposalId: string;
  rolledBackFiles: string[];
  removedCreatedFiles: string[];
  message: string;
}

/**
 * Reverts a previously applied proposal while refusing to overwrite files
 * that have changed since the proposal was applied.
 *
 * Rollback metadata is held in memory, so it is unavailable after a backend
 * restart. The backup directory itself is never supplied by the client.
 */
export async function rollbackAppliedCodeProposal(
  proposalId: string,
  persistedRecord?: AppliedProposalRecord,
  projectRoot = DEFAULT_PROJECT_ROOT,
): Promise<CodeRollbackResult> {
  if (typeof proposalId !== "string" || !proposalId.trim()) {
    throw new Error("A valid proposal ID is required.");
  }

  const record =
    appliedProposalRegistry.get(proposalId) ?? persistedRecord ?? null;

  if (!record) {
    throw new Error(
      "Rollback information was not found. The proposal may already be rolled back or the backend may have restarted.",
    );
  }

  if (record.files.length === 0 || record.files.length > MAX_FILES) {
    throw new Error("Rollback record contains an invalid number of files.");
  }

  const rollbackTargets: Array<{
    absolutePath: string;
    parentPath: string;
    change: ProposedFileChange;
    originalMode: number;
  }> = [];

  // Validate every target and every required backup before changing any file.
  for (const file of record.files) {
    const segments = validateRelativePath(file.change.filePath);
    const absolutePath = path.resolve(projectRoot, ...segments);
    const relativeTarget = path.relative(projectRoot, absolutePath);

    if (
      relativeTarget.startsWith("..") ||
      path.isAbsolute(relativeTarget)
    ) {
      throw new Error(
        `Rollback target is outside the project root: ${file.change.filePath}`,
      );
    }

    const parentPath = path.dirname(absolutePath);
    await verifyExistingParent(parentPath, file.change.filePath, projectRoot);

    let stats;
    try {
      stats = await lstat(absolutePath);
    } catch (error) {
      if (isNotFoundError(error)) {
        throw new Error(
          `Rollback refused: target is missing: ${file.change.filePath}`,
        );
      }
      throw error;
    }

    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new Error(
        `Rollback refused: target is not a regular file: ${file.change.filePath}`,
      );
    }

    if (stats.size > MAX_FILE_SIZE) {
      throw new Error(
        `Rollback refused: target exceeds the size limit: ${file.change.filePath}`,
      );
    }

    const resolvedTarget = await realpath(absolutePath);
    const resolvedRoot = await realpath(projectRoot);

    if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
      throw new Error(
        `Rollback refused: target escaped the project root: ${file.change.filePath}`,
      );
    }

    const currentContent = await readFile(absolutePath, "utf8");

    if (currentContent !== file.change.proposedContent) {
      throw new Error(
        `Rollback refused: ${file.change.filePath} has changed since AI application. No rollback was performed.`,
      );
    }

    if (file.change.operation === "update") {
      const backupPath = path.join(
        record.backupDirectory,
        ...segments,
      );

      let backupStats;
      try {
        backupStats = await lstat(backupPath);
      } catch (error) {
        if (isNotFoundError(error)) {
          throw new Error(
            `Rollback backup is missing: ${file.change.filePath}`,
          );
        }
        throw error;
      }

      if (backupStats.isSymbolicLink() || !backupStats.isFile()) {
        throw new Error(
          `Rollback backup is not a regular file: ${file.change.filePath}`,
        );
      }

      const backupContent = await readFile(backupPath, "utf8");
      if (backupContent !== file.change.originalContent) {
        throw new Error(
          `Rollback backup verification failed: ${file.change.filePath}`,
        );
      }
    } else if (file.change.operation !== "create") {
      throw new Error(
        `Unsupported rollback operation: ${file.change.filePath}`,
      );
    }

    rollbackTargets.push({
      absolutePath,
      parentPath,
      change: file.change,
      originalMode: file.originalMode,
    });
  }

  const rolledBackFiles: string[] = [];
  const removedCreatedFiles: string[] = [];

  // Recheck each target immediately before its rollback operation.
  for (const file of rollbackTargets) {
    await verifyExistingParent(file.parentPath, file.change.filePath, projectRoot);

    const stats = await lstat(file.absolutePath);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new Error(
        `Rollback stopped: target is no longer a regular file: ${file.change.filePath}`,
      );
    }

    const latestContent = await readFile(file.absolutePath, "utf8");
    if (latestContent !== file.change.proposedContent) {
      throw new Error(
        `Rollback stopped: ${file.change.filePath} changed during rollback.`,
      );
    }

    if (file.change.operation === "create") {
      await rm(file.absolutePath);
      removedCreatedFiles.push(file.change.filePath);
    } else {
      await atomicWrite(
        file.absolutePath,
        file.change.originalContent,
        file.originalMode,
      );
      rolledBackFiles.push(file.change.filePath);
    }

    // If a later file fails, a retry only needs to process files not yet reverted.
    record.files = record.files.filter(
      (entry) => entry.change.filePath !== file.change.filePath,
    );
  }

  appliedProposalRegistry.delete(proposalId);

  return {
    success: true,
    proposalId,
    rolledBackFiles,
    removedCreatedFiles,
    message: "Approved code changes successfully rolled back.",
  };
}
