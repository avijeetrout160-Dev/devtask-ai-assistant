
import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { randomUUID } from "node:crypto";
import path from "node:path";
import os from "node:os";
import { FileDemoSessionStore } from "../storage/demo-session-store.js";

import { orchestrateDeveloperRequest } from "../agent/agent-orchestrator.service.js";

import {
  prepareTaskPlan,
  executeApprovedActions,
  executeApprovedMultiTicketActions,
  type TaskPlan,
  type MultiTicketPlan,
  type AgentActivityEvent,
} from "../agent/agent.service.js";

import { inspectWorkspace } from "../agent/workspace-inspection.service.js";

import {
  generateCodeChangeProposal,
  type CodeChangeProposal,
} from "../agent/code-change-proposal.service.js";

import {
  applyApprovedCodeProposal,
  rollbackAppliedCodeProposal,
  getAppliedProposalRecord,
  type AppliedProposalRecord,
} from "../agent/code-application.service.js";

import {
  analyseValidationFailures,
} from "../agent/self-correction.service.js";

import {
  runValidationSuite,
  type ValidationReport,
} from "../agent/validation-runner.service.js";
import { cancelValidationProcess } from "../agent/validation-runner.service.js";

const app = express();
const PORT = Number(process.env.PORT ?? 4000);
const storageRoot = process.env.DEMO_STORAGE_ROOT ??
  path.join(os.tmpdir(), "devtask-ai-demo");
const sessionTtlMs = Number(process.env.DEMO_SESSION_TTL_MS ?? 24 * 60 * 60 * 1000);
const demoSessionStore = new FileDemoSessionStore(storageRoot, sessionTtlMs);
void demoSessionStore.recoverInterruptedValidationJobs().catch((error) => {
  console.error("Validation job startup recovery failed:", error);
});

function getSessionId(req: express.Request): string {
  const fromRequest = (req as express.Request & { demoSessionId?: string }).demoSessionId;
  if (fromRequest) return fromRequest;
  const fromHeader = req.header("x-demo-session-id");
  if (
    typeof fromHeader === "string" &&
    /^[a-zA-Z0-9_-]{16,128}$/.test(fromHeader)
  ) {
    return fromHeader;
  }
  return randomUUID();
}

const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS ?? "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
}));

app.use(rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.PUBLIC_REQUEST_LIMIT ?? 60),
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    error: "Too many requests. Please try again later.",
  },
}));

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error("Origin is not allowed."));
  },
  exposedHeaders: ["x-demo-session-id"],
}));

app.use(async (req, res, next) => {
  const sessionId = getSessionId(req);
  try {
    await demoSessionStore.ensure(sessionId);
    res.setHeader("x-demo-session-id", sessionId);
    res.locals.demoSessionId = sessionId;
    (req as express.Request & { demoSessionId: string }).demoSessionId = sessionId;
    next();
  } catch (error) {
    console.error("Demo session storage failed:", error);
    res.status(503).json({
      success: false,
      error: "Demo session storage is unavailable.",
    });
  }
});

app.use(express.json({ limit: "2mb" }));

async function recordActivity(
  req: express.Request,
  planId: string,
  activity: AgentActivityEvent,
) {
  const sessionId = getSessionId(req);
  await demoSessionStore.update(sessionId, (state) => {
    const existing = Array.isArray(state.activities[planId])
      ? state.activities[planId] as unknown[]
      : [];
    state.activities[planId] = [...existing, activity];
  });
  console.log(`[Agent Activity] ${activity.message}`);
}

// Health check
app.get("/api/health", (_req, res) => {
  res.json({
    status: "online",
    service: "AI Development Task Assistant",
  });
});

// Readiness check
app.get("/api/ready", async (_req, res) => {
  try {
    const probe = await demoSessionStore.ensure("__readiness_probe__");
    await demoSessionStore.update(probe.id, () => {});
    res.json({ status: "ready", service: "AI Development Task Assistant" });
  } catch {
    res.status(503).json({ status: "not_ready", service: "AI Development Task Assistant" });
  }
});

// Retrieve activity events
app.get("/api/activity/:planId", async (req, res) => {
  const { planId } = req.params;
  const state = await demoSessionStore.get(getSessionId(req));
  const activities = state?.activities[planId];

  if (!activities) {
    res.status(404).json({
      success: false,
      error: "Activity log not found.",
    });
    return;
  }

  res.json({
    success: true,
    planId,
    activities,
  });
});

// Prepare a single-ticket implementation plan
app.post("/api/plan", async (req, res) => {
  const { ticketId, request } = req.body;

  if (
    typeof ticketId !== "string" ||
    typeof request !== "string" ||
    !ticketId.trim() ||
    !request.trim()
  ) {
    res.status(400).json({
      success: false,
      error: "Ticket ID and request are required.",
    });
    return;
  }

  const planId = randomUUID();
  await demoSessionStore.update(getSessionId(req), (state) => {
    state.activities[planId] = [];
  });

  const onActivity = (activity: AgentActivityEvent) => {
    void recordActivity(req, planId, activity);
  };

  try {
    const plan = await prepareTaskPlan(
      ticketId.trim(),
      request.trim(),
      onActivity,
    );

    await demoSessionStore.update(getSessionId(req), (state) => {
      state.pendingPlans[planId] = plan;
    });

    res.json({
      success: true,
      planId,
      plan,
      approvalRequired: true,
    });
  } catch (error) {
    console.error("Plan preparation failed:", error);

    res.status(500).json({
      success: false,
      planId,
      error: "Unable to prepare the implementation plan.",
    });
  }
});

// Intelligent Agent Orchestration
app.post("/api/agent/execute", async (req, res) => {
  const { request } = req.body;

  if (typeof request !== "string" || !request.trim()) {
    res.status(400).json({
      success: false,
      error: "A developer request is required.",
    });
    return;
  }

  try {
    console.log("[API] Starting intelligent agent orchestration.");

    const workspacePath = await demoSessionStore.getWorkspacePath(getSessionId(req));
    const orchestration = await orchestrateDeveloperRequest(
      request.trim(),
      workspacePath,
    );

    let pendingPlanId: string | null = null;
    let pendingProposalId: string | null = null;

    if (
      orchestration.decision.intent === "ticket" ||
      orchestration.decision.intent === "ticket_automation"
    ) {
      const planId = randomUUID();
      pendingPlanId = planId;

      await demoSessionStore.update(getSessionId(req), (state) => {
        state.pendingPlans[planId] = orchestration.result as unknown;
        state.activities[planId] = [];
      });
    }

    if (orchestration.decision.intent === "code_proposal") {
      const proposal = orchestration.result as CodeChangeProposal;

      await demoSessionStore.update(getSessionId(req), (state) => {
        state.pendingCodeProposals[proposal.proposalId] = proposal;
      });

      pendingProposalId = proposal.proposalId;
    }

    res.json({
      success: true,
      message: "Agent orchestration completed.",
      decision: orchestration.decision,
      result: orchestration.result,
      approvalRequired: orchestration.approvalRequired,
      pendingPlanId,
      pendingProposalId,
    });
  } catch (error) {
    console.error("[API] Agent orchestration failed:", error);

    res.status(500).json({
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Agent orchestration failed.",
    });
  }
});

// Execute a single-ticket or multi-ticket plan after approval
app.post("/api/approve", async (req, res) => {
  const { planId } = req.body;

  if (typeof planId !== "string" || !planId.trim()) {
    res.status(400).json({
      success: false,
      error: "A valid plan ID is required.",
    });
    return;
  }

  const sessionState = await demoSessionStore.get(getSessionId(req));
  const plan = sessionState?.pendingPlans[planId] as
    | TaskPlan
    | MultiTicketPlan
    | undefined;

  if (!plan) {
    res.status(404).json({
      success: false,
      error: "Plan not found, expired, or already processed.",
    });
    return;
  }

  // Consume the pending plan to prevent duplicate approval.
  await demoSessionStore.update(getSessionId(req), (state) => {
    delete state.pendingPlans[planId];
  });

  const onActivity = (activity: AgentActivityEvent) => {
    void recordActivity(req, planId, activity);
  };

  try {
    // TypeScript-safe single-ticket detection
    if ("subtasks" in plan) {
      const result = await executeApprovedActions(
        plan.subtasks,
        onActivity,
      );

      res.json({
        success: true,
        message: "Approved subtasks executed successfully.",
        ticketId: plan.ticketId,
        result,
      });

      return;
    }

    // Multi-ticket execution
    const result = await executeApprovedMultiTicketActions(
      plan.plans,
      onActivity,
    );

    res.json({
      success: true,
      message: "All approved parent ticket plans executed successfully.",
      totalMatchingTickets: plan.totalMatchingTickets,
      result,
    });
  } catch (error) {
    console.error("Approved execution failed:", error);

    res.status(500).json({
      success: false,
      error: "Unable to execute the approved actions.",
    });
  }
});

// Reject a pending ticket plan
app.post("/api/reject", async (req, res) => {
  const { planId } = req.body;

  if (typeof planId !== "string" || !planId.trim()) {
    res.status(400).json({
      success: false,
      error: "A valid plan ID is required.",
    });
    return;
  }

  const sessionState = await demoSessionStore.get(getSessionId(req));
  if (!sessionState?.pendingPlans[planId]) {
    res.status(404).json({
      success: false,
      error: "Plan not found or already processed.",
    });
    return;
  }

  await demoSessionStore.update(getSessionId(req), (state) => {
    delete state.pendingPlans[planId];
  });

  res.json({
    success: true,
    message: "Plan rejected. No tickets were created.",
  });
});

// Inspect the project using Workspace MCP and Gemini
app.post("/api/workspace/inspect", async (_req, res) => {
  try {
    console.log("Starting AI workspace inspection...");

    const workspacePath = await demoSessionStore.getWorkspacePath(getSessionId(_req));
    const result = await inspectWorkspace(workspacePath);

    res.json({
      success: true,
      message: "Project inspection completed successfully.",
      result,
    });
  } catch (error) {
    console.error("Workspace inspection failed:", error);

    res.status(500).json({
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Unable to inspect the project workspace.",
    });
  }
});

// Generate a code change proposal without modifying files
app.post("/api/code/propose", async (req, res) => {
  const { request } = req.body;

  if (
    typeof request !== "string" ||
    !request.trim()
  ) {
    res.status(400).json({
      success: false,
      error: "A development request is required.",
    });
    return;
  }

  try {
    console.log("Starting AI code change proposal...");

    const workspacePath = await demoSessionStore.getWorkspacePath(getSessionId(req));
    const proposal = await generateCodeChangeProposal(
      request.trim(),
      workspacePath,
    );

    await demoSessionStore.update(getSessionId(req), (state) => {
      state.pendingCodeProposals[proposal.proposalId] = proposal;
    });

    console.log(
      `Code proposal generated: ${proposal.proposalId}`,
    );

    res.json({
      success: true,
      message: "Code change proposal generated successfully.",
      proposal,
      approvalRequired: true,
      filesModified: false,
    });
  } catch (error) {
    console.error("Code proposal generation failed:", error);

    res.status(500).json({
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Unable to generate a code change proposal.",
    });
  }
});

// Retrieve a pending code proposal
app.get("/api/code/proposal/:proposalId", async (req, res) => {
  const { proposalId } = req.params;

  const state = await demoSessionStore.get(getSessionId(req));
  const proposal = state?.pendingCodeProposals[proposalId] as
    | CodeChangeProposal
    | undefined;

  if (!proposal) {
    res.status(404).json({
      success: false,
      error: "Code proposal not found or already processed.",
    });
    return;
  }

  res.json({
    success: true,
    proposal,
    approvalRequired: true,
    filesModified: false,
  });
});

// Apply a code proposal after explicit human approval
app.post("/api/code/apply", async (req, res) => {
  const { proposalId, approvalConfirmed } = req.body;

  if (
    typeof proposalId !== "string" ||
    !proposalId.trim()
  ) {
    res.status(400).json({
      success: false,
      error: "A valid proposal ID is required.",
    });
    return;
  }

  if (approvalConfirmed !== true) {
    res.status(400).json({
      success: false,
      error: "Explicit approval is required before applying code changes.",
    });
    return;
  }

  const state = await demoSessionStore.get(getSessionId(req));
  const proposal = state?.pendingCodeProposals[proposalId] as
    | CodeChangeProposal
    | undefined;

  if (!proposal) {
    res.status(404).json({
      success: false,
      error: "Code proposal not found or already processed.",
    });
    return;
  }

  if (state?.applyingCodeProposals.includes(proposalId)) {
    res.status(409).json({
      success: false,
      error: "This proposal is already being applied.",
    });
    return;
  }

  await demoSessionStore.update(getSessionId(req), (session) => {
    session.applyingCodeProposals.push(proposalId);
  });

  try {
    console.log(`Applying approved code proposal: ${proposalId}`);

    const workspacePath = await demoSessionStore.getWorkspacePath(getSessionId(req));
    const result = await applyApprovedCodeProposal(proposal, workspacePath);

    await demoSessionStore.update(getSessionId(req), (session) => {
      delete session.pendingCodeProposals[proposalId];
      const appliedRecord = getAppliedProposalRecord(proposalId);
      if (appliedRecord) {
        session.appliedProposals[proposalId] = appliedRecord;
      }
    });

    console.log(
      `Code proposal applied successfully: ${proposalId}`,
    );

    res.json({
      success: true,
      message: "Approved code changes applied successfully.",
      result,
      filesModified: true,
    });
  } catch (error) {
    console.error("Code application failed:", error);

    res.status(500).json({
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Unable to apply the approved code changes.",
      filesModified: false,
    });
  } finally {
    await demoSessionStore.update(getSessionId(req), (session) => {
      session.applyingCodeProposals =
        session.applyingCodeProposals.filter((id) => id !== proposalId);
    });
  }
});

// Roll back a previously applied code proposal after explicit user action
app.post("/api/code/rollback", async (req, res) => {
  const { proposalId } = req.body;

  if (
    typeof proposalId !== "string" ||
    !proposalId.trim()
  ) {
    res.status(400).json({
      success: false,
      error: "A valid proposal ID is required.",
    });
    return;
  }

  const state = await demoSessionStore.get(getSessionId(req));
  if (state?.applyingCodeProposals.includes(proposalId)) {
    res.status(409).json({
      success: false,
      error: "This proposal is currently being processed.",
    });
    return;
  }

  await demoSessionStore.update(getSessionId(req), (session) => {
    session.applyingCodeProposals.push(proposalId);
  });

  try {
    console.log(`Rolling back code proposal: ${proposalId}`);

    const persistedRecord = state?.appliedProposals[proposalId];
    const workspacePath = await demoSessionStore.getWorkspacePath(getSessionId(req));
    const result = await rollbackAppliedCodeProposal(
      proposalId,
      persistedRecord as AppliedProposalRecord | undefined,
      workspacePath,
    );
    await demoSessionStore.update(getSessionId(req), (session) => {
      delete session.appliedProposals[proposalId];
    });

    console.log(`Code proposal rolled back: ${proposalId}`);

    res.json({
      success: true,
      message: result.message,
      result,
      filesModified: true,
    });
  } catch (error) {
    console.error("Code rollback failed:", error);

    res.status(500).json({
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Unable to roll back the code proposal.",
    });
  } finally {
    await demoSessionStore.update(getSessionId(req), (session) => {
      session.applyingCodeProposals =
        session.applyingCodeProposals.filter((id) => id !== proposalId);
    });
  }
});

// Reject a code proposal
app.post("/api/code/reject", async (req, res) => {
  const { proposalId } = req.body;

  if (
    typeof proposalId !== "string" ||
    !proposalId.trim()
  ) {
    res.status(400).json({
      success: false,
      error: "A valid proposal ID is required.",
    });
    return;
  }

  const state = await demoSessionStore.get(getSessionId(req));
  if (state?.applyingCodeProposals.includes(proposalId)) {
    res.status(409).json({
      success: false,
      error: "This proposal is currently being applied.",
    });
    return;
  }

  if (!state?.pendingCodeProposals[proposalId]) {
    res.status(404).json({
      success: false,
      error: "Code proposal not found or already processed.",
    });
    return;
  }

  await demoSessionStore.update(getSessionId(req), (session) => {
    delete session.pendingCodeProposals[proposalId];
  });

  res.json({
    success: true,
    message: "Code proposal rejected. No project files were modified.",
    filesModified: false,
  });
});

// Run the predefined automated validation pipeline
app.post("/api/validation/run", async (req, res) => {
  const sessionId = getSessionId(req);
  const state = await demoSessionStore.get(sessionId);
  await demoSessionStore.update(sessionId, (session) => {
    const now = Date.now();
    let changed = false;
    for (const job of Object.values(session.validationJobs)) {
      if (
        (job.status === "queued" || job.status === "running") &&
        now - new Date(job.createdAt).getTime() >= 15 * 60 * 1000
      ) {
        job.status = "failed";
        job.completedAt = new Date().toISOString();
        job.error = "Validation job expired before completion.";
        job.recoveryStatus = "interrupted";
        changed = true;
      }
    }
    if (changed) session.isValidationRunning = false;
  });
  const existingRunning = Object.values(state?.validationJobs ?? {})
    .find((job) => job.status === "queued" || job.status === "running");
  if (existingRunning) {
    res.status(409).json({
      success: false,
      error: "A validation pipeline is already running.",
    });
    return;
  }

  const jobId = randomUUID();
  await demoSessionStore.update(sessionId, (session) => {
    session.isValidationRunning = true;
    session.validationJobs[jobId] = {
      id: jobId,
      status: "queued",
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      progress: 0,
      report: null,
      error: null,
    };
  });

  void runValidationJob(sessionId, jobId);
  res.status(202).json({
    success: true,
    jobId,
    status: "queued",
    message: "Validation job queued.",
  });
});

async function runValidationJob(sessionId: string, jobId: string): Promise<void> {
  const workspacePath = await demoSessionStore.getWorkspacePath(sessionId);
  await demoSessionStore.update(sessionId, (session) => {
    const job = session.validationJobs[jobId];
    if (job) {
      job.status = "running";
      job.startedAt = new Date().toISOString();
      job.progress = 5;
    }
  });

  console.log("Starting automated validation pipeline...");
  let progress = 10;

  try {
    const report = await runValidationSuite((result) => {
      if (result.status === "passed") {
        console.log(
          `[Validation] ${result.name}: passed (${result.durationMs}ms)`,
        );
      } else {
        console.error(
          `[Validation] ${result.name}: ${result.status}`,
          JSON.stringify({
            exitCode: result.exitCode,
            error: result.error ?? null,
            stdout: result.stdout,
            stderr: result.stderr,
          }),
        );
      }
      progress = Math.min(95, progress + 17);
      void demoSessionStore.update(sessionId, (session) => {
        const job = session.validationJobs[jobId];
        if (job) job.progress = progress;
      });
    }, workspacePath, jobId);

    await demoSessionStore.update(sessionId, (session) => {
      session.latestValidationReport = report;
      session.isValidationRunning = false;
      const job = session.validationJobs[jobId];
      if (job) {
        job.status = report.success ? "passed" : "failed";
        job.completedAt = new Date().toISOString();
        job.progress = 100;
        job.report = report;
      }
    });
  } catch (error) {
    console.error("Validation pipeline failed:", error);
    await demoSessionStore.update(sessionId, (session) => {
      session.isValidationRunning = false;
      const job = session.validationJobs[jobId];
      if (job) {
        job.status = "failed";
        job.completedAt = new Date().toISOString();
        job.error =
          error instanceof Error
            ? error.message
            : "Unable to execute the validation pipeline.";
      }
    });
  }
}

app.get("/api/validation/jobs/:jobId", async (req, res) => {
  const state = await demoSessionStore.get(getSessionId(req));
  const job = state?.validationJobs[req.params.jobId];
  if (!job) {
    res.status(404).json({ success: false, error: "Validation job not found." });
    return;
  }
  res.json({ success: true, job });
});

app.post("/api/validation/jobs/:jobId/cancel", async (req, res) => {
  const sessionId = getSessionId(req);
  const state = await demoSessionStore.get(sessionId);
  const job = state?.validationJobs[req.params.jobId];
  if (!job) {
    res.status(404).json({ success: false, error: "Validation job not found." });
    return;
  }
  if (job.status !== "queued" && job.status !== "running") {
    res.status(409).json({ success: false, error: "Validation job is already completed." });
    return;
  }

  cancelValidationProcess(req.params.jobId);
  await demoSessionStore.update(sessionId, (session) => {
    const current = session.validationJobs[req.params.jobId];
    if (current) {
      current.status = "cancelled";
      current.completedAt = new Date().toISOString();
      current.error = "Cancelled by the session owner.";
    }
    session.isValidationRunning = false;
  });

  res.json({ success: true, message: "Validation job cancelled." });
});

// Analyse validation failures and generate a corrective proposal
app.post("/api/validation/analyse", async (req, res) => {
  const sessionId = getSessionId(req);
  const state = await demoSessionStore.get(sessionId);
  if (state?.isValidationRunning) {
    res.status(409).json({
      success: false,
      error: "Validation is currently running. Please wait.",
    });
    return;
  }

  if (!state?.latestValidationReport) {
    res.status(400).json({
      success: false,
      error: "Run validation before requesting AI failure analysis.",
    });
    return;
  }

  const latestValidationReport = state.latestValidationReport as ValidationReport;
  if (latestValidationReport.success) {
    res.status(400).json({
      success: false,
      error: "All validation checks passed. No correction is required.",
    });
    return;
  }

  try {
    console.log("Starting AI validation failure analysis...");

    const result = await analyseValidationFailures(
      latestValidationReport,
      await demoSessionStore.getWorkspacePath(sessionId),
    );

    await demoSessionStore.update(sessionId, (session) => {
      session.pendingCodeProposals[result.proposal.proposalId] = result.proposal;
    });

    console.log(
      `AI corrective proposal generated: ${result.proposal.proposalId}`,
    );

    res.json({
      success: true,
      message: "AI failure analysis and corrective proposal generated.",
      analysis: result.analysis,
      proposal: result.proposal,
      approvalRequired: true,
      filesModified: false,
    });
  } catch (error) {
    console.error("AI failure analysis failed:", error);

    res.status(500).json({
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Unable to analyse validation failures.",
      filesModified: false,
    });
  }
});

app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  console.error("Unexpected API error:", error);
  res.status(500).json({
    success: false,
    error: "An unexpected server error occurred.",
  });
});

const cleanupInterval = setInterval(() => {
  void demoSessionStore.cleanupExpired().catch((error) => {
    console.error("Demo session cleanup failed:", error);
  });
}, 60 * 60 * 1000);

const server = app.listen(PORT, () => {
  console.log(`Backend API running on port ${PORT}`);
});

async function gracefulShutdown(signal: string) {
  console.log(`Received ${signal}. Shutting down gracefully.`);
  clearInterval(cleanupInterval);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.once("SIGTERM", () => void gracefulShutdown("SIGTERM"));
process.once("SIGINT", () => void gracefulShutdown("SIGINT"));
