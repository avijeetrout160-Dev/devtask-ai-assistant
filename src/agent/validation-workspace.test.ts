import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import {
  runValidationSuite,
  buildSessionValidationChecks,
  cancelValidationProcess,
  ensureSessionDependencies,
  hasDependencySetupLock,
  hasRequiredRootDependencies,
} from "./validation-runner.service.js";

function binName(name: string): string {
  return process.platform === "win32" ? `${name}.cmd` : name;
}

async function seedInstalledDeps(workspace: string, omitFrontendPkg?: string): Promise<void> {
  await mkdir(path.join(workspace, "node_modules", "typescript"), { recursive: true });
  await mkdir(path.join(workspace, "node_modules", ".bin"), { recursive: true });
  await writeFile(path.join(workspace, "node_modules", "typescript", "package.json"), "{}", "utf8");
  await writeFile(path.join(workspace, "node_modules", ".bin", binName("tsc")), "", "utf8");

  const frontendRoot = path.join(workspace, "frontend");
  const pkgs = ["next", "react", "react-dom", "typescript", "eslint"].filter((p) => p !== omitFrontendPkg);
  for (const pkg of pkgs) {
    await mkdir(path.join(frontendRoot, "node_modules", pkg), { recursive: true });
    await writeFile(path.join(frontendRoot, "node_modules", pkg, "package.json"), "{}", "utf8");
  }
  await mkdir(path.join(frontendRoot, "node_modules", ".bin"), { recursive: true });
  for (const bin of ["eslint", "tsc", "next"]) {
    await writeFile(path.join(frontendRoot, "node_modules", ".bin", binName(bin)), "", "utf8");
  }
}

test("validation suite requires an isolated workspace", async () => {
  await assert.rejects(
    runValidationSuite(undefined),
    /session workspace is required/,
  );
});

test("validation suite maps all checks to separate session workspace roots", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "devtask-validation-"));

  try {
    await mkdir(path.join(workspace, "frontend"), { recursive: true });
    await writeFile(path.join(workspace, "package.json"), '{"name":"isolated-demo"}', "utf8");
    await writeFile(path.join(workspace, "frontend", "package.json"), '{"name":"isolated-frontend"}', "utf8");
    const checks = buildSessionValidationChecks(workspace);

    assert.equal(checks.length, 5);
    assert.equal(checks.find((check) => check.id === "backend-typecheck")?.cwd, workspace);
    for (const check of checks.filter((item) => item.id !== "backend-typecheck")) {
      assert.equal(check.cwd, path.join(workspace, "frontend"));
    }
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("cancelValidationProcess reports a missing running process safely", () => {
  assert.equal(cancelValidationProcess("missing-job"), false);
});

test("production NODE_ENV installs root TypeScript devDependencies", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "devtask-prod-npm-"));
  const previousNodeEnv = process.env.NODE_ENV;
  const previousProduction = process.env.npm_config_production;
  const previousOmit = process.env.npm_config_omit;
  process.env.NODE_ENV = "production";
  process.env.npm_config_production = "true";
  process.env.npm_config_omit = "dev";

  try {
    await mkdir(path.join(workspace, "frontend"), { recursive: true });
    await writeFile(
      path.join(workspace, "package.json"),
      JSON.stringify({
        name: "devtask-production-npm",
        private: true,
        devDependencies: { typescript: "^5" },
      }),
      "utf8",
    );
    await writeFile(
      path.join(workspace, "frontend", "package.json"),
      JSON.stringify({
        name: "devtask-production-npm-frontend",
        private: true,
        scripts: { lint: "eslint src", typecheck: "tsc --noEmit", build: "tsc --noEmit" },
        dependencies: { next: "^16", react: "^19", "react-dom": "^19" },
        devDependencies: { eslint: "^10", typescript: "^5" },
      }),
      "utf8",
    );

    await ensureSessionDependencies(workspace);
    assert.equal(await hasRequiredRootDependencies(workspace), true);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousProduction === undefined) delete process.env.npm_config_production;
    else process.env.npm_config_production = previousProduction;
    if (previousOmit === undefined) delete process.env.npm_config_omit;
    else process.env.npm_config_omit = previousOmit;
    await rm(workspace, { recursive: true, force: true });
  }
});

test("real root npm install provides a working TypeScript executable", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "devtask-npm-install-"));
  try {
    await mkdir(workspace, { recursive: true });
    await mkdir(path.join(workspace, "frontend"), { recursive: true });
    await writeFile(
      path.join(workspace, "package.json"),
      JSON.stringify({
        name: "devtask-npm-regression",
        private: true,
        devDependencies: { typescript: "^5" },
      }),
      "utf8",
    );
    await writeFile(
      path.join(workspace, "frontend", "package.json"),
      JSON.stringify({
        name: "devtask-npm-regression-frontend",
        private: true,
        scripts: { lint: "eslint src", typecheck: "tsc --noEmit", build: "tsc --noEmit" },
        dependencies: { next: "^16", react: "^19", "react-dom": "^19" },
        devDependencies: { eslint: "^10", typescript: "^5" },
      }),
      "utf8",
    );

    await ensureSessionDependencies(workspace);

    assert.equal(await hasRequiredRootDependencies(workspace), true);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("root dependency setup rejects missing TypeScript and tsc", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "devtask-dependencies-"));
  try {
    await mkdir(path.join(workspace, "frontend"), { recursive: true });
    await writeFile(path.join(workspace, "package.json"), '{"name":"demo","devDependencies":{"typescript":"^5"}}', "utf8");
    await writeFile(path.join(workspace, "frontend", "package.json"), JSON.stringify({
      name: "demo-frontend",
      scripts: { lint: "eslint src", typecheck: "tsc --noEmit", build: "tsc --noEmit" },
      dependencies: { next: "^16", react: "^19", "react-dom": "^19" },
      devDependencies: { eslint: "^10", typescript: "^5" },
    }), "utf8");

    await rm(path.join(workspace, "node_modules", "typescript"), { recursive: true, force: true });
    await assert.rejects(
      ensureSessionDependencies(workspace, async () => {}),
      /required TypeScript dependencies are missing/,
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("session dependency setup fails clearly when template package.json is missing", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "devtask-dependencies-"));
  try {
    await mkdir(path.join(workspace, "frontend"), { recursive: true });
    await writeFile(path.join(workspace, "package.json"), '{"name":"demo"}', "utf8");
    await assert.rejects(
      ensureSessionDependencies(workspace),
      /Missing frontend package\.json in session workspace/,
    );
    assert.equal(hasDependencySetupLock(workspace), false);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("session dependency setup verifies all required frontend packages, not just eslint", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "devtask-dependencies-"));
  try {
    await mkdir(path.join(workspace, "frontend"), { recursive: true });
    await writeFile(path.join(workspace, "package.json"), '{"name":"demo"}', "utf8");
    await writeFile(path.join(workspace, "frontend", "package.json"), '{"name":"demo-frontend"}', "utf8");
    await seedInstalledDeps(workspace, "next");

    let installCalls = 0;
    await ensureSessionDependencies(workspace, async () => {
      installCalls++;
      await seedInstalledDeps(workspace);
    });

    assert.equal(installCalls, 1);
    assert.equal(hasDependencySetupLock(workspace), false);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("concurrent dependency setup calls serialize and clean up the lock map", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "devtask-dependencies-"));
  try {
    await mkdir(path.join(workspace, "frontend"), { recursive: true });
    await writeFile(path.join(workspace, "package.json"), '{"name":"demo"}', "utf8");
    await writeFile(path.join(workspace, "frontend", "package.json"), '{"name":"demo-frontend"}', "utf8");

    let installCalls = 0;
    await Promise.all([
      ensureSessionDependencies(workspace, async () => {
        installCalls++;
        await new Promise((resolve) => setTimeout(resolve, 25));
        await seedInstalledDeps(workspace);
      }),
      ensureSessionDependencies(workspace, async () => {
        installCalls++;
        await seedInstalledDeps(workspace);
      }),
    ]);

    assert.equal(installCalls, 1);
    assert.equal(hasDependencySetupLock(workspace), false);
    assert.equal(
      await readFile(path.join(workspace, "frontend", "package.json"), "utf8").then(() => true).catch(() => false),
      true,
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("dependency installation failure rejects clearly and cleans up the lock map", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "devtask-dependencies-"));
  try {
    await mkdir(path.join(workspace, "frontend"), { recursive: true });
    await writeFile(path.join(workspace, "package.json"), '{"name":"demo"}', "utf8");
    await writeFile(path.join(workspace, "frontend", "package.json"), '{"name":"demo-frontend"}', "utf8");

    await assert.rejects(
      ensureSessionDependencies(workspace, async () => {
        throw new Error("Simulated npm install failure");
      }),
      /Simulated npm install failure/,
    );
    assert.equal(hasDependencySetupLock(workspace), false);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("frontend template has a package lockfile for deterministic npm ci", async () => {
  const lockfilePath = path.resolve(
    "src",
    "demo-template",
    "frontend",
    "package-lock.json",
  );
  const lockfile = await readFile(lockfilePath, "utf8").then(() => true).catch(() => false);
  assert.equal(lockfile, true);
});
