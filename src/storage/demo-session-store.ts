import { mkdir, readdir, rename, rm, writeFile, readFile, cp, lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { REQUIRED_DEMO_FILES } from "../demo-template/required-files.js";

export interface DemoSessionState {
  id: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  pendingPlans: Record<string, unknown>;
  activities: Record<string, unknown[]>;
  pendingCodeProposals: Record<string, unknown>;
  applyingCodeProposals: string[];
  latestValidationReport: unknown | null;
  isValidationRunning: boolean;
  appliedProposals: Record<string, unknown>;
  validationJobs: Record<string, DemoValidationJob>;
}

export interface DemoValidationJob {
  id: string;
  status: "queued" | "running" | "passed" | "failed" | "cancelled";
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  progress: number;
  report: unknown | null;
  error: string | null;
  recoveryStatus?: "interrupted" | "resumable";
}

export interface DemoSessionStore {
  ensure(sessionId: string): Promise<DemoSessionState>;
  get(sessionId: string): Promise<DemoSessionState | null>;
  update(sessionId: string, update: (state: DemoSessionState) => void): Promise<DemoSessionState>;
  cleanupExpired(now?: Date): Promise<number>;
  getWorkspacePath(sessionId: string): Promise<string>;
  delete(sessionId: string): Promise<void>;
  recoverInterruptedValidationJobs(): Promise<number>;
  validateWorkspace(sessionId: string): Promise<string[]>;
}

const locks = new Map<string, Promise<void>>();

async function withLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  let release: () => void = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  locks.set(key, previous.then(() => current));

  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (locks.get(key) === current) locks.delete(key);
  }
}

export class FileDemoSessionStore implements DemoSessionStore {
  constructor(
    private readonly rootDirectory: string,
    private readonly ttlMs = 24 * 60 * 60 * 1000,
  ) {}

  private async seedWorkspace(workspace: string): Promise<void> {
    const workspaceTemplate =
      process.env.DEMO_TEMPLATE_ROOT ??
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../demo-template");

    for (const relativePath of REQUIRED_DEMO_FILES) {
      const requiredPath = path.join(workspaceTemplate, relativePath);
      try {
        const stats = await lstat(requiredPath);
        if (stats.isSymbolicLink() || !stats.isFile()) {
          throw new Error(`Unsafe template entry: ${relativePath}`);
        }
        await readFile(requiredPath, "utf8");
      } catch {
        throw new Error(`Demo workspace template is incomplete: missing or unsafe ${relativePath}`);
      }
    }

    await mkdir(workspace, { recursive: true });
    await cp(workspaceTemplate, workspace, { recursive: true });
  }

  private sessionPath(sessionId: string): string {
    return path.join(this.rootDirectory, "sessions", `${sessionId}.json`);
  }

  private workspacePath(sessionId: string): string {
    return path.join(this.rootDirectory, "workspaces", sessionId);
  }

  private createState(sessionId: string, now: Date = new Date()): DemoSessionState {
    const expiresAt = new Date(now.getTime() + this.ttlMs);
    return {
      id: sessionId,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      pendingPlans: {},
      activities: {},
      pendingCodeProposals: {},
      applyingCodeProposals: [],
      latestValidationReport: null,
      isValidationRunning: false,
      appliedProposals: {},
      validationJobs: {},
    };
  }

  async ensure(sessionId: string): Promise<DemoSessionState> {
    await mkdir(path.dirname(this.sessionPath(sessionId)), { recursive: true });
    const workspace = this.workspacePath(sessionId);
    await mkdir(workspace, { recursive: true });
    return withLock(sessionId, async () => {
      const existing = await this.getUnlocked(sessionId);
      if (existing) {
        await this.ensureRequiredWorkspaceFiles(workspace);
        await this.validateWorkspace(sessionId);
        this.touchUnlocked(existing);
        await this.writeUnlocked(existing);
        return existing;
      }
      const state = this.createState(sessionId);
      await this.seedWorkspace(workspace);
      await this.validateWorkspace(sessionId);
      await this.writeUnlocked(state);
      return state;
    });
  }

  async get(sessionId: string): Promise<DemoSessionState | null> {
    return withLock(sessionId, async () => {
      const state = await this.getUnlocked(sessionId);
      if (!state) return null;
      this.touchUnlocked(state);
      await this.writeUnlocked(state);
      return state;
    });
  }

  async update(sessionId: string, update: (state: DemoSessionState) => void): Promise<DemoSessionState> {
    await mkdir(path.dirname(this.sessionPath(sessionId)), { recursive: true });
    return withLock(sessionId, async () => {
      const state = await this.getUnlocked(sessionId) ?? this.createState(sessionId);
      update(state);
      this.touchUnlocked(state);
      await this.writeUnlocked(state);
      return state;
    });
  }

  async getWorkspacePath(sessionId: string): Promise<string> {
    const workspace = this.workspacePath(sessionId);
    await mkdir(workspace, { recursive: true });
    return workspace;
  }

  async validateWorkspace(sessionId: string): Promise<string[]> {
    const workspace = await this.getWorkspacePath(sessionId);
    const workspaceRoot = await lstat(workspace);
    if (workspaceRoot.isSymbolicLink()) {
      throw new Error("Session workspace root is a symlink.");
    }
    const realWorkspace = await realpath(workspace);
    const missing: string[] = [];

    for (const relativePath of REQUIRED_DEMO_FILES) {
      const targetPath = path.join(workspace, relativePath);
      const relative = path.relative(realWorkspace, path.resolve(targetPath));
      if (relative.startsWith("..") || path.isAbsolute(relative)) {
        throw new Error(`Unsafe required workspace path: ${relativePath}`);
      }
      try {
        const stats = await lstat(targetPath);
        if (stats.isSymbolicLink() || !stats.isFile()) {
          throw new Error(`Unsafe workspace entry: ${relativePath}`);
        }
        await readFile(targetPath, "utf8");
      } catch {
        missing.push(relativePath);
      }
    }

    if (missing.length > 0) {
      throw new Error(`Workspace integrity failure: missing or unreadable ${missing.join(", ")}`);
    }
    return [...REQUIRED_DEMO_FILES];
  }

  async delete(sessionId: string): Promise<void> {
    await rm(this.sessionPath(sessionId), { force: true });
    await rm(this.workspacePath(sessionId), { recursive: true, force: true });
  }

  async recoverInterruptedValidationJobs(): Promise<number> {
    const sessionsDirectory = path.join(this.rootDirectory, "sessions");
    await mkdir(sessionsDirectory, { recursive: true });
    const entries = await readdir(sessionsDirectory);
    let recovered = 0;

    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      const filePath = path.join(sessionsDirectory, entry);
      try {
        const raw = await readFile(filePath, "utf8");
        const state = JSON.parse(raw) as DemoSessionState;
        let changed = false;
        for (const job of Object.values(state.validationJobs ?? {})) {
          if (job.status === "queued" || job.status === "running") {
            job.status = "failed";
            job.completedAt = new Date().toISOString();
            job.error = "Interrupted by backend restart. Recovery was required.";
            job.recoveryStatus = "interrupted";
            changed = true;
            recovered++;
          }
        }
        state.isValidationRunning = false;
        if (changed) {
          await writeFile(`${filePath}.recovering.tmp`, JSON.stringify(state, null, 2), {
            encoding: "utf8",
            flag: "wx",
          });
          await rm(filePath, { force: true });
          await rename(`${filePath}.recovering.tmp`, filePath);
        }
      } catch {
        continue;
      }
    }
    return recovered;
  }

  async cleanupExpired(now: Date = new Date()): Promise<number> {
    const sessionsDirectory = path.join(this.rootDirectory, "sessions");
    await mkdir(sessionsDirectory, { recursive: true });
    const entries = await readdir(sessionsDirectory);
    let removed = 0;

    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      const filePath = path.join(sessionsDirectory, entry);
      try {
        const raw = await readFile(filePath, "utf8");
        const state = JSON.parse(raw) as DemoSessionState;
        if (new Date(state.expiresAt).getTime() <= now.getTime()) {
          await rm(filePath, { force: true });
          await rm(this.workspacePath(state.id), { recursive: true, force: true });
          removed++;
        }
      } catch {
        continue;
      }
    }
    return removed;
  }

  private async ensureRequiredWorkspaceFiles(workspace: string): Promise<void> {
    const workspaceTemplate =
      process.env.DEMO_TEMPLATE_ROOT ??
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../demo-template");

    for (const relativePath of REQUIRED_DEMO_FILES) {
      const sourcePath = path.join(workspaceTemplate, relativePath);
      const targetPath = path.join(workspace, relativePath);
      if (
        relativePath.includes("..") ||
        path.isAbsolute(relativePath) ||
        path.win32.isAbsolute(relativePath)
      ) {
        throw new Error(`Unsafe template path: ${relativePath}`);
      }
      try {
        const sourceStats = await lstat(sourcePath);
        if (sourceStats.isSymbolicLink() || !sourceStats.isFile()) {
          throw new Error(`Unsafe or unreadable template entry: ${relativePath}`);
        }
        await readFile(sourcePath, "utf8");
      } catch (error) {
        throw new Error(
          `Demo workspace template is incomplete: missing or unsafe ${relativePath} (${error instanceof Error ? error.message : "unknown error"})`,
        );
      }
      try {
        const targetStats = await lstat(targetPath);
        if (targetStats.isSymbolicLink()) {
          throw new Error(`Unsafe symlink in session workspace: ${relativePath}`);
        }
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
          await mkdir(path.dirname(targetPath), { recursive: true });
          await cp(sourcePath, targetPath, { recursive: false });
        } else {
          throw error;
        }
      }
    }
  }

  private async getUnlocked(sessionId: string): Promise<DemoSessionState | null> {
    try {
      const raw = await readFile(this.sessionPath(sessionId), "utf8");
      const state = JSON.parse(raw) as DemoSessionState;
      if (new Date(state.expiresAt).getTime() <= Date.now()) return null;
      return state;
    } catch {
      return null;
    }
  }

  private touchUnlocked(state: DemoSessionState): DemoSessionState {
    const now = new Date();
    state.updatedAt = now.toISOString();
    state.expiresAt = new Date(now.getTime() + this.ttlMs).toISOString();
    return state;
  }

  private async writeUnlocked(state: DemoSessionState): Promise<void> {
    await mkdir(path.dirname(this.sessionPath(state.id)), { recursive: true });
    const temporaryPath = `${this.sessionPath(state.id)}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, JSON.stringify(state, null, 2), { encoding: "utf8", flag: "wx" });
    await rm(this.sessionPath(state.id), { force: true });
    await rename(temporaryPath, this.sessionPath(state.id));
  }
}
