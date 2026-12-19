
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lstat, readFile } from "node:fs/promises";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

const PROJECT_ROOT = path.resolve(currentDirectory, "../..");
const FRONTEND_ROOT = path.join(PROJECT_ROOT, "frontend");

const MAX_OUTPUT_LENGTH = 30_000;
const FORCE_FINISH_AFTER_KILL_MS = 5_000;

export type ValidationStatus =
  | "passed"
  | "failed"
  | "timed_out"
  | "skipped";

export interface ValidationResult {
  id: string;
  name: string;
  command: string;
  status: ValidationStatus;
  exitCode: number | null;
  durationMs: number;
  stdout: string;
  stderr: string;
  outputTruncated: boolean;
  error?: string;
}

export interface ValidationReport {
  success: boolean;
  startedAt: string;
  completedAt: string;
  totalDurationMs: number;
  results: ValidationResult[];
  summary: {
    total: number;
    passed: number;
    failed: number;
    timedOut: number;
    skipped: number;
  };
}

export interface ValidationCheck {
  id: string;
  name: string;
  command: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  stage: "fast" | "build" | "e2e";
}

type ValidationCallback = (result: ValidationResult) => void;

export type ValidationCancellation = () => void;
const activeValidationProcesses = new Map<string, ValidationCancellation>();

const dependencySetupLocks = new Map<string, Promise<void>>();

export function cancelValidationProcess(jobId: string): boolean {
  const cancellation = activeValidationProcesses.get(jobId);
  if (!cancellation) return false;
  cancellation();
  activeValidationProcesses.delete(jobId);
  return true;
}

export function hasDependencySetupLock(sessionWorkspaceRoot: string): boolean {
  return dependencySetupLocks.has(sessionWorkspaceRoot);
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await lstat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function executableExists(filePath: string): Promise<boolean> {
  try {
    const stats = await lstat(filePath);
    if (!stats.isFile()) return false;
    if (process.platform !== "win32") {
      return (stats.mode & 0o111) !== 0;
    }
    return true;
  } catch {
    return false;
  }
}

async function resolveTypeScriptExecutable(sessionWorkspaceRoot: string): Promise<string | null> {
  const candidates = [
    path.join(sessionWorkspaceRoot, "node_modules", ".bin", binName("tsc")),
    path.join(sessionWorkspaceRoot, "node_modules", "typescript", "bin", "tsc"),
    path.join(sessionWorkspaceRoot, "node_modules", "typescript", "bin", "tsc.js"),
  ];

  for (const candidate of candidates) {
    if (await executableExists(candidate)) return candidate;
  }
  return null;
}

async function assertValidPackageJson(packageJsonPath: string, label: string): Promise<void> {
  let raw: string;
  try {
    raw = await readFile(packageJsonPath, "utf8");
  } catch {
    throw new Error(`Missing ${label} package.json in session workspace: ${packageJsonPath}`);
  }

  if (!raw.trim()) {
    throw new Error(`Empty ${label} package.json in session workspace: ${packageJsonPath}`);
  }

  try {
    JSON.parse(raw);
  } catch {
    throw new Error(`Invalid ${label} package.json in session workspace: ${packageJsonPath}`);
  }
}

function binName(name: string): string {
  return process.platform === "win32" ? `${name}.cmd` : name;
}

export async function hasRequiredRootDependencies(sessionWorkspaceRoot: string): Promise<boolean> {
  const packageJson = path.join(sessionWorkspaceRoot, "node_modules", "typescript", "package.json");
  if (!(await pathExists(packageJson))) return false;

  const executable = await resolveTypeScriptExecutable(sessionWorkspaceRoot);
  return executable !== null;
}

export async function hasRequiredFrontendDependencies(frontendRoot: string): Promise<boolean> {
  const required = [
    path.join(frontendRoot, "node_modules", "next", "package.json"),
    path.join(frontendRoot, "node_modules", "react", "package.json"),
    path.join(frontendRoot, "node_modules", "react-dom", "package.json"),
    path.join(frontendRoot, "node_modules", "typescript", "package.json"),
    path.join(frontendRoot, "node_modules", "eslint", "package.json"),
    path.join(frontendRoot, "node_modules", ".bin", binName("eslint")),
    path.join(frontendRoot, "node_modules", ".bin", binName("tsc")),
    path.join(frontendRoot, "node_modules", ".bin", binName("next")),
  ];
  const checks = await Promise.all(required.map((entry) => pathExists(entry)));
  return checks.every(Boolean);
}

export async function ensureSessionDependencies(
  sessionWorkspaceRoot: string,
  installDependencies: (cwd: string) => Promise<void> = executeDependencyInstall,
): Promise<void> {
  const previous = dependencySetupLocks.get(sessionWorkspaceRoot) ?? Promise.resolve();
  let release: () => void = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  dependencySetupLocks.set(sessionWorkspaceRoot, tail);
  await previous;

  try {
    const rootPackagePath = path.join(sessionWorkspaceRoot, "package.json");
    const frontendRoot = path.join(sessionWorkspaceRoot, "frontend");
    const frontendPackagePath = path.join(frontendRoot, "package.json");

    await assertValidPackageJson(rootPackagePath, "root");
    await assertValidPackageJson(frontendPackagePath, "frontend");

    if (!(await hasRequiredRootDependencies(sessionWorkspaceRoot))) {
      await installDependencies(sessionWorkspaceRoot);
      if (!(await hasRequiredRootDependencies(sessionWorkspaceRoot))) {
        const typescriptPackage = path.join(sessionWorkspaceRoot, "node_modules", "typescript", "package.json");
        const tscExecutable = await resolveTypeScriptExecutable(sessionWorkspaceRoot);
        throw new Error(
          `Root dependency installation completed, but required TypeScript dependencies are missing. installDirectory=${sessionWorkspaceRoot}; package=${rootPackagePath}; typescriptPackage=${await pathExists(typescriptPackage) ? "present" : "missing"}; tscExecutable=${tscExecutable ?? "missing"}.`,
        );
      }
    }

    if (!(await hasRequiredFrontendDependencies(frontendRoot))) {
      await installDependencies(frontendRoot);
      if (!(await hasRequiredFrontendDependencies(frontendRoot))) {
        throw new Error(
          `Frontend dependency installation completed, but required dependencies (next, react, react-dom, typescript, eslint) are still missing in ${frontendRoot}.`,
        );
      }
    }
  } finally {
    release();
    if (dependencySetupLocks.get(sessionWorkspaceRoot) === tail) {
      dependencySetupLocks.delete(sessionWorkspaceRoot);
    }
  }
}

async function resolveNpmCliPath(): Promise<string | null> {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    path.resolve(path.dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js"),
    path.resolve(path.dirname(process.execPath), "../../lib/node_modules/npm/bin/npm-cli.js"),
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    if (/\.(js|cjs|mjs)$/i.test(candidate) && (await pathExists(candidate))) {
      return candidate;
    }
  }

  return null;
}

async function executeDependencyInstall(cwd: string): Promise<void> {
  const npmCli = await resolveNpmCliPath();
  const command = npmCli ? process.execPath : (process.platform === "win32" ? "npm.cmd" : "npm");
  const packageJsonPath = path.join(cwd, "package.json");
  const lockfilePath = path.join(cwd, "package-lock.json");
  const hasLockfile = await pathExists(lockfilePath);
  const npmSubcommand = hasLockfile ? "ci" : "install";
  const args = npmCli
    ? [npmCli, npmSubcommand, "--include=dev", "--no-audit", "--no-fund"]
    : [npmSubcommand, "--include=dev", "--no-audit", "--no-fund"];

  console.log(
    `[DependencySetup] install directory=${cwd}; package=${packageJsonPath}; lockfile=${hasLockfile ? "present" : "missing"}; command=${npmSubcommand}; npm=${npmCli ?? command}; NODE_ENV=${process.env.NODE_ENV ?? "(unset)"}; npm_config_production=${process.env.npm_config_production ?? "(unset)"}; npm_config_omit=${process.env.npm_config_omit ?? "(unset)"}`,
  );

  await new Promise<void>((resolve, reject) => {
    const startedAt = Date.now();
    let settled = false;
    let timedOut = false;
    let output = "";

    const child = spawn(command, args, {
      cwd,
      shell: !npmCli && process.platform === "win32",
      windowsHide: true,
      env: {
        ...process.env,
        NODE_ENV: "development",
        npm_config_production: "false",
        npm_config_omit: "optional",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    console.log(
      `[DependencySetup] started pid=${child.pid ?? "unknown"} directory=${cwd}`,
    );

    const append = (chunk: Buffer) => {
      output = `${output}${chunk.toString("utf8")}`.slice(-8000);
      const line = chunk.toString("utf8").trim();
      if (line) console.log(`[DependencySetup] output=${line.slice(0, 500)}`);
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);

    const timeout = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => {
        if (!settled) child.kill("SIGKILL");
      }, 5_000).unref();
    }, 180_000);

    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new Error(`Session dependency installation failed to start in ${cwd}: ${error.message}`));
    });
    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      const durationMs = Date.now() - startedAt;
      console.log(
        `[DependencySetup] closed pid=${child.pid ?? "unknown"} directory=${cwd} exit=${code ?? "unknown"} signal=${signal ?? "none"} duration=${durationMs}ms`,
      );
      if (timedOut) {
        reject(new Error(`Session dependency installation timed out after 180 seconds in ${cwd}`));
        return;
      }
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(
            `Session dependency installation failed in ${cwd} (exit ${code ?? "unknown"})${output.trim() ? `: ${output.trim()}` : ""}`,
          ),
        );
      }
    });
  });
}

const VALIDATION_CHECKS: ValidationCheck[] = [
  {
    id: "backend-typecheck",
    name: "Backend TypeScript",
    command: "npm",
    args: ["run", "typecheck"],
    cwd: PROJECT_ROOT,
    timeoutMs: 120_000,
    stage: "fast",
  },
  {
    id: "frontend-typecheck",
    name: "Frontend TypeScript",
    command: "npx",
    args: ["tsc", "--noEmit"],
    cwd: FRONTEND_ROOT,
    timeoutMs: 120_000,
    stage: "fast",
  },
  {
    id: "frontend-lint",
    name: "Frontend ESLint",
    command: "npm",
    args: ["run", "lint"],
    cwd: FRONTEND_ROOT,
    timeoutMs: 120_000,
    stage: "fast",
  },
  {
    id: "frontend-build",
    name: "Frontend Production Build",
    command: "npm",
    args: ["run", "build"],
    cwd: FRONTEND_ROOT,
    timeoutMs: 180_000,
    stage: "build",
  },
  {
    id: "api-integration",
    name: "API Integration Tests",
    command: "npm",
    args: ["run", "test:api"],
    cwd: FRONTEND_ROOT,
    timeoutMs: 30_000,
    stage: "e2e",
  },
];

export function buildSessionValidationChecks(sessionWorkspaceRoot: string): ValidationCheck[] {
  const frontendRoot = path.join(sessionWorkspaceRoot, "frontend");
  return VALIDATION_CHECKS.map((check) => ({
    ...check,
    cwd:
      check.stage === "fast" && check.id === "backend-typecheck"
        ? sessionWorkspaceRoot
        : frontendRoot,
  }));
}

function getDisplayCommand(check: ValidationCheck): string {
  return `${check.command} ${check.args.join(" ")}`;
}

function appendOutput(
  current: string,
  chunk: Buffer,
): { value: string; truncated: boolean } {
  const remaining = MAX_OUTPUT_LENGTH - current.length;

  if (remaining <= 0) {
    return {
      value: current,
      truncated: chunk.length > 0,
    };
  }

  const incoming = chunk.toString("utf8");

  if (incoming.length <= remaining) {
    return {
      value: current + incoming,
      truncated: false,
    };
  }

  return {
    value: current + incoming.slice(0, remaining),
    truncated: true,
  };
}

export function executeCheck(
  check: ValidationCheck,
  jobId?: string,
): Promise<ValidationResult> {
  return new Promise((resolve) => {
    const startedAt = Date.now();

    let stdout = "";
    let stderr = "";
    let outputTruncated = false;
    let settled = false;
    let timedOut = false;

    let timeout: ReturnType<typeof setTimeout>;
    let forceFinishTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (
      exitCode: number | null,
      error?: string,
    ) => {
      if (settled) return;

      settled = true;
      clearTimeout(timeout);

      if (forceFinishTimer) {
        clearTimeout(forceFinishTimer);
      }

      const durationMs = Date.now() - startedAt;

      let status: ValidationStatus;

      if (timedOut) {
        status = "timed_out";
      } else if (error || exitCode !== 0) {
        status = "failed";
      } else {
        status = "passed";
      }

      resolve({
        id: check.id,
        name: check.name,
        command: getDisplayCommand(check),
        status,
        exitCode,
        durationMs,
        stdout,
        stderr,
        outputTruncated,
        ...(error ? { error } : {}),
      });
    };

    const command =
      process.platform === "win32" &&
      !path.isAbsolute(check.command)
        ? `${check.command}.cmd`
        : check.command;

    let child: ChildProcess;

    try {
      child = spawn(command, check.args, {
        cwd: check.cwd,
        shell: false,
        windowsHide: true,
        env: {
          ...process.env,
          ...(check.stage === "build"
            ? {
                NODE_ENV: "production",
                NODE_OPTIONS: "--max-old-space-size=512",
                NEXT_DISABLE_SOURCEMAPS: "1",
              }
            : {}),
          CI: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (jobId) {
        activeValidationProcesses.set(jobId, () => {
          child.kill();
          setTimeout(() => {
            if (!settled) {
              timedOut = true;
              finish(null, "Validation job cancelled.");
            }
          }, 100).unref();
        });
      }
    } catch (error) {
      finish(
        null,
        error instanceof Error
          ? error.message
          : "Unable to start validation command.",
      );
      return;
    }

    timeout = setTimeout(() => {
      if (settled) return;

      timedOut = true;

      child.kill();

      // Avoid leaving the validation request hanging if the process
      // does not emit a close event after termination.
      forceFinishTimer = setTimeout(() => {
        finish(
          null,
          `Command timed out after ${check.timeoutMs} ms.`,
        );
      }, FORCE_FINISH_AFTER_KILL_MS);
    }, check.timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      const result = appendOutput(stdout, chunk);
      stdout = result.value;
      outputTruncated ||= result.truncated;
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      const result = appendOutput(stderr, chunk);
      stderr = result.value;
      outputTruncated ||= result.truncated;
    });

    child.on("error", (error: Error) => {
      finish(null, `Process startup error: ${error.message}`);
    });

    child.on("close", (code: number | null) => {
      if (!timedOut && code !== null && code !== 0) {
        finish(
          code,
          `Process exited with non-zero exit code ${code}.`,
        );
        return;
      }
      finish(
        code,
        timedOut
          ? `Command timed out after ${check.timeoutMs} ms.`
          : undefined,
      );
    });
  });
}

function createSkippedResult(
  check: ValidationCheck,
  reason: string,
): ValidationResult {
  return {
    id: check.id,
    name: check.name,
    command: getDisplayCommand(check),
    status: "skipped",
    exitCode: null,
    durationMs: 0,
    stdout: "",
    stderr: "",
    outputTruncated: false,
    error: reason,
  };
}

function notifyCheckComplete(
  callback: ValidationCallback | undefined,
  result: ValidationResult,
): void {
  try {
    callback?.(result);
  } catch (error) {
    // A logging/UI callback must not interrupt validation.
    console.error(
      "Validation progress callback failed:",
      error,
    );
  }
}

export async function runValidationSuite(
  onCheckComplete?: ValidationCallback,
  sessionWorkspaceRoot?: string,
  jobId?: string,
): Promise<ValidationReport> {
  if (!sessionWorkspaceRoot) {
    throw new Error("A session workspace is required for validation.");
  }
  await ensureSessionDependencies(sessionWorkspaceRoot);
  const sessionChecks = buildSessionValidationChecks(sessionWorkspaceRoot);
  const startedAt = new Date();
  const startTime = Date.now();
  const memoryBefore = process.memoryUsage();
  console.log(
    `[Validation] memoryBefore rss=${memoryBefore.rss} heapUsed=${memoryBefore.heapUsed} external=${memoryBefore.external}`,
  );

  const results: ValidationResult[] = [];

  const executeAndRecord = async (
    check: ValidationCheck,
  ): Promise<ValidationResult> => {
    const result = await executeCheck(check, jobId);

    results.push(result);
    notifyCheckComplete(onCheckComplete, result);

    return result;
  };

  const fastChecks = sessionChecks.filter(
    (check) => check.stage === "fast",
  );

  // Run checks sequentially to avoid concurrent npm, TypeScript and frontend
  // processes exhausting the free-tier Render memory limit.
  for (const check of fastChecks) {
    await executeAndRecord(check);
  }

  const fastChecksPassed = fastChecks.every((check) =>
    results.some(
      (result) =>
        result.id === check.id &&
        result.status === "passed",
    ),
  );

  const buildCheck = sessionChecks.find(
    (check) => check.stage === "build",
  );

  const e2eCheck = sessionChecks.find(
    (check) => check.stage === "e2e",
  );

  if (buildCheck) {
    if (fastChecksPassed) {
      const buildResult = await executeAndRecord(buildCheck);

      if (buildResult.status === "passed" && e2eCheck) {
        await executeAndRecord(e2eCheck);
      } else if (e2eCheck) {
        const skipped = createSkippedResult(
          e2eCheck,
          "Skipped because the production build did not pass.",
        );

        results.push(skipped);
        notifyCheckComplete(onCheckComplete, skipped);
      }
    } else {
      const skippedBuild = createSkippedResult(
        buildCheck,
        "Skipped because one or more fast checks failed.",
      );

      results.push(skippedBuild);
      notifyCheckComplete(onCheckComplete, skippedBuild);

      if (e2eCheck) {
        const skippedE2E = createSkippedResult(
          e2eCheck,
          "Skipped because the fast checks did not pass.",
        );

        results.push(skippedE2E);
        notifyCheckComplete(onCheckComplete, skippedE2E);
      }
    }
  }

  // Keep the report in the same predictable order every time.
  const resultOrder = new Map(
    VALIDATION_CHECKS.map((check, index) => [
      check.id,
      index,
    ]),
  );

  results.sort(
    (a, b) =>
      (resultOrder.get(a.id) ?? 0) -
      (resultOrder.get(b.id) ?? 0),
  );

  const summary = {
    total: results.length,
    passed: results.filter(
      (result) => result.status === "passed",
    ).length,
    failed: results.filter(
      (result) => result.status === "failed",
    ).length,
    timedOut: results.filter(
      (result) => result.status === "timed_out",
    ).length,
    skipped: results.filter(
      (result) => result.status === "skipped",
    ).length,
  };

  const completedAt = new Date();
  const memoryAfter = process.memoryUsage();
  console.log(
    `[Validation] memoryAfter rss=${memoryAfter.rss} heapUsed=${memoryAfter.heapUsed} external=${memoryAfter.external}`,
  );

  return {
    success:
      summary.passed > 0 &&
      summary.failed === 0 &&
      summary.timedOut === 0 &&
      summary.skipped === 0,
    startedAt: startedAt.toISOString(),
    completedAt: completedAt.toISOString(),
    totalDurationMs: Date.now() - startTime,
    results,
    summary,
  };
}
