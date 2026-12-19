"use client";

import { useEffect, useState } from "react";
import IntelligentAgentPanel from "./IntelligentAgentPanel";
import { apiFetch, API_URL } from "../lib/api";

interface ProposedSubtask {
  title: string;
  description: string;
  priority: "Low" | "Medium" | "High";
  acceptanceCriteria: string[];
}

interface TaskPlan {
  ticketId: string;
  summary: string;
  subtasks: ProposedSubtask[];
}

interface AgentActivity {
  event: string;
  message: string;
  status: "in_progress" | "completed" | "waiting" | "failed";
  timestamp: string;
}

interface CreatedTicket {
  id: string;
  title: string;
  description: string;
  priority: "Low" | "Medium" | "High";
  status: string;
}

interface MCPToolResult {
  content?: {
    type: string;
    text?: string;
  }[];
}

interface WorkspaceDirectory {
  directory: string;
  items: {
    name: string;
    type: "file" | "directory";
  }[];
}

interface WorkspaceInspection {
  workspace: string;
  discoveredDirectories: WorkspaceDirectory[];
  inspectedFiles: string[];
  analysis: string;
}

interface ProposedFileChange {
  filePath: string;
  reason: string;
  originalContent: string;
  proposedContent: string;
}

interface CodeChangeProposal {
  proposalId: string;
  developerRequest: string;
  summary: string;
  changes: ProposedFileChange[];
  approvalRequired: boolean;
  filesWillBeModified: boolean;
}

interface CodeApplicationResult {
  proposalId: string;
  modifiedFiles: string[];
  backupDirectory: string;
}

type PreviewMode = "original" | "proposed";

type ValidationStatus = "passed" | "failed" | "timed_out" | "skipped";

interface ValidationResult {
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

interface ValidationReport {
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

export default function Home() {
  // Ticket Management
  const [ticketId, setTicketId] = useState("TASK-101");
  const [request, setRequest] = useState(
    "Analyse this development ticket and prepare an implementation plan."
  );
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [plan, setPlan] = useState<TaskPlan | null>(null);
  const [planId, setPlanId] = useState("");
  const [activities, setActivities] = useState<AgentActivity[]>([]);
  const [result, setResult] = useState<CreatedTicket[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // Workspace Inspection
  const [inspectionLoading, setInspectionLoading] = useState(false);
  const [inspection, setInspection] =
    useState<WorkspaceInspection | null>(null);
  const [inspectionError, setInspectionError] = useState("");

  // AI Code Proposal
  const [codeRequest, setCodeRequest] = useState(
    "Add a small read-only status badge to the dashboard header indicating that project inspection is read-only. Preserve all existing functionality and styling."
  );
  const [proposalLoading, setProposalLoading] = useState(false);
  const [proposalActionLoading, setProposalActionLoading] =
    useState(false);
  const [codeProposal, setCodeProposal] =
    useState<CodeChangeProposal | null>(null);
  const [proposalError, setProposalError] = useState("");
  const [proposalMessage, setProposalMessage] = useState("");
  const [applicationResult, setApplicationResult] =
    useState<CodeApplicationResult | null>(null);
  const [selectedFileIndex, setSelectedFileIndex] = useState(0);
  const [previewMode, setPreviewMode] =
    useState<PreviewMode>("proposed");

  // Automated Validation & AI Self-Correction
  const [validationLoading, setValidationLoading] = useState(false);
  const [validationReport, setValidationReport] =
    useState<ValidationReport | null>(null);
  const [validationError, setValidationError] = useState("");
  const [validationMessage, setValidationMessage] = useState("");
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [validationAnalysis, setValidationAnalysis] = useState("");
  const [validationProposal, setValidationProposal] =
    useState<CodeChangeProposal | null>(null);
  const [validationProposalError, setValidationProposalError] =
    useState("");
  const [validationActionLoading, setValidationActionLoading] =
    useState(false);
  const [validationApplicationResult, setValidationApplicationResult] =
    useState<CodeApplicationResult | null>(null);
  const [validationSelectedFileIndex, setValidationSelectedFileIndex] =
    useState(0);
  const [validationPreviewMode, setValidationPreviewMode] =
    useState<PreviewMode>("proposed");

  async function fetchActivities(id: string) {
    try {
      const response = await apiFetch(`/api/activity/${id}`);

      if (!response.ok) return;

      const data = await response.json();
      setActivities(data.activities ?? []);
    } catch (err) {
      console.error("Unable to fetch agent activity:", err);
    }
  }

  useEffect(() => {
    if (!planId || !actionLoading) return;

    const interval = setInterval(() => {
      void fetchActivities(planId);
    }, 800);

    return () => clearInterval(interval);
  }, [planId, actionLoading]);

  // Ticket Analysis
  async function analyseTask() {
    setLoading(true);
    setPlan(null);
    setPlanId("");
    setActivities([]);
    setResult([]);
    setError("");
    setMessage("");

    try {
      const response = await apiFetch("/api/plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ticketId,
          request,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || "Task analysis failed."
        );
      }

      setPlan(data.plan);
      setPlanId(data.planId);
      setMessage(
        "Implementation plan prepared. Your approval is required."
      );

      await fetchActivities(data.planId);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong."
      );
    } finally {
      setLoading(false);
    }
  }

  // Approve Ticket Plan
  async function approvePlan() {
    if (!planId) return;

    setActionLoading(true);
    setError("");
    setMessage("");
    setResult([]);

    try {
      const response = await apiFetch(
        "/api/approve",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ planId }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || "Approval execution failed."
        );
      }

      const createdTickets: CreatedTicket[] = (
        data.result?.results ?? []
      ).flatMap((item: MCPToolResult) => {
        const textContent = item.content?.find(
          (content) => content.type === "text"
        );

        if (!textContent?.text) return [];

        try {
          const parsed = JSON.parse(textContent.text);

          if (!parsed.ticket) return [];

          return [parsed.ticket as CreatedTicket];
        } catch {
          return [];
        }
      });

      setResult(createdTickets);
      setMessage(data.message);

      await fetchActivities(planId);

      setPlan(null);
      setPlanId("");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong."
      );
    } finally {
      setActionLoading(false);
    }
  }

  // Reject Ticket Plan
  async function rejectPlan() {
    if (!planId) return;

    setActionLoading(true);
    setError("");
    setMessage("");

    try {
      const response = await apiFetch(
        "/api/reject",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ planId }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || "Unable to reject the plan."
        );
      }

      setPlan(null);
      setPlanId("");
      setMessage(data.message);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong."
      );
    } finally {
      setActionLoading(false);
    }
  }

  // Project Inspection
  async function inspectProject() {
    setInspectionLoading(true);
    setInspection(null);
    setInspectionError("");

    try {
      const response = await apiFetch(
        "/api/workspace/inspect",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || "Unable to inspect the project."
        );
      }

      if (!data.result?.analysis) {
        throw new Error(
          "Gemini returned an empty project analysis."
        );
      }

      setInspection(data.result);
    } catch (err) {
      setInspectionError(
        err instanceof Error
          ? err.message
          : "Project inspection failed."
      );
    } finally {
      setInspectionLoading(false);
    }
  }

  // Generate AI Code Proposal
  async function generateCodeProposal() {
    if (!codeRequest.trim()) return;

    setProposalLoading(true);
    setCodeProposal(null);
    setApplicationResult(null);
    setProposalError("");
    setProposalMessage("");
    setSelectedFileIndex(0);
    setPreviewMode("proposed");

    try {
      const response = await apiFetch(
        "/api/code/propose",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            request: codeRequest.trim(),
          }),
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error ||
            "Unable to generate code proposal."
        );
      }

      if (
        !data.proposal ||
        !Array.isArray(data.proposal.changes)
      ) {
        throw new Error(
          "Invalid proposal response received."
        );
      }

      if (data.proposal.changes.length === 0) {
        throw new Error(
          data.proposal.summary ||
            "Gemini did not propose any file changes."
        );
      }

      setCodeProposal(data.proposal);
      setProposalMessage(
        "Code proposal generated. Review the changes below. No project files have been modified."
      );
    } catch (err) {
      setProposalError(
        err instanceof Error
          ? err.message
          : "Code proposal generation failed."
      );
    } finally {
      setProposalLoading(false);
    }
  }

  // Apply AI Code Proposal after explicit user confirmation
  async function applyCodeProposal() {
    if (!codeProposal || proposalActionLoading) return;

    const fileList = codeProposal.changes
      .map((change) => `• ${change.filePath}`)
      .join("\n");

    const confirmed = window.confirm(
      `You are about to apply ${codeProposal.changes.length} file change(s):\n\n${fileList}\n\nOriginal files will be backed up. Files changed since the proposal was generated will be rejected. Continue?`
    );

    if (!confirmed) return;

    setProposalActionLoading(true);
    setProposalError("");
    setProposalMessage("");

    try {
      const response = await apiFetch(
        "/api/code/apply",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            proposalId: codeProposal.proposalId,
            approvalConfirmed: true,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error || "Unable to apply the approved code changes."
        );
      }

      const appliedResult: CodeApplicationResult = {
        proposalId: codeProposal.proposalId,
        modifiedFiles: data.result?.modifiedFiles ?? [],
        backupDirectory: data.result?.backupDirectory ?? "",
      };

      setApplicationResult(appliedResult);
      setProposalMessage(
        `Code changes applied successfully. ${appliedResult.modifiedFiles.length} file(s) modified.`
      );
    } catch (err) {
      setProposalError(
        err instanceof Error
          ? err.message
          : "Code application failed."
      );
    } finally {
      setProposalActionLoading(false);
    }
  }

  // Reject AI Code Proposal
  async function rejectCodeProposal() {
    if (!codeProposal) return;

    setProposalActionLoading(true);
    setProposalError("");
    setProposalMessage("");

    try {
      const response = await apiFetch(
        "/api/code/reject",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            proposalId: codeProposal.proposalId,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error || "Unable to reject proposal."
        );
      }

      setCodeProposal(null);
      setApplicationResult(null);
      setSelectedFileIndex(0);
      setProposalMessage(
        "Code proposal rejected. No project files were modified."
      );
    } catch (err) {
      setProposalError(
        err instanceof Error
          ? err.message
          : "Proposal rejection failed."
      );
    } finally {
      setProposalActionLoading(false);
    }
  }

  // Run the backend validation pipeline. HTTP 422 is a valid response
  // when checks finish but one or more checks fail or are skipped.
  async function runValidation() {
    if (
      validationLoading ||
      analysisLoading ||
      validationActionLoading ||
      (validationProposal &&
        validationApplicationResult?.proposalId !== validationProposal.proposalId)
    ) return;

    setValidationLoading(true);
    setValidationError("");
    setValidationMessage("");
    setValidationAnalysis("");
    setValidationProposal(null);
    setValidationProposalError("");
    setValidationApplicationResult(null);

    try {
      const response = await apiFetch("/api/validation/run", {
        method: "POST",
      });
      const data = await response.json();

      if (!response.ok || !data.jobId) {
        throw new Error(data.error || "Validation job could not be started.");
      }

      const jobId = data.jobId as string;
      const startedAt = Date.now();
      while (Date.now() - startedAt < 15 * 60 * 1000) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const statusResponse = await apiFetch(`/api/validation/jobs/${jobId}`);
        const statusData = await statusResponse.json();
        if (!statusResponse.ok || !statusData.job) {
          throw new Error(statusData.error || "Unable to retrieve validation status.");
        }
        const job = statusData.job as {
          status: "queued" | "running" | "passed" | "failed" | "cancelled";
          report?: ValidationReport;
          error?: string | null;
        };
        if (job.status === "passed" || job.status === "failed") {
          if (!job.report) {
            throw new Error(job.error || "The validation report was not returned.");
          }
          setValidationReport(job.report);
          setValidationMessage(
            job.report.success
              ? "All validation checks passed successfully."
              : "Validation finished. Review the failed and skipped checks below."
          );
          return;
        }
        if (job.status === "cancelled") {
          throw new Error(job.error || "Validation was cancelled.");
        }
      }
      throw new Error("Validation timed out while waiting for the job.");
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : "Unable to run validation."
      );
    } finally {
      setValidationLoading(false);
    }
  }

  // Ask Gemini to analyse the latest failed validation report.
  async function analyseValidationFailures() {
    if (
      !validationReport ||
      validationReport.success ||
      analysisLoading ||
      validationLoading ||
      validationActionLoading
    ) return;

    setAnalysisLoading(true);
    setValidationProposalError("");
    setValidationAnalysis("");
    setValidationProposal(null);
    setValidationApplicationResult(null);

    try {
      const response = await apiFetch("/api/validation/analyse", {
        method: "POST",
      });
      const data = await response.json();

      if (!response.ok || !data.success || !data.proposal) {
        throw new Error(data.error || "AI failure analysis failed.");
      }

      setValidationAnalysis(data.analysis || "No analysis was returned.");
      setValidationProposal(data.proposal as CodeChangeProposal);
      setValidationSelectedFileIndex(0);
      setValidationPreviewMode("proposed");
    } catch (err) {
      setValidationProposalError(
        err instanceof Error ? err.message : "Unable to analyse validation failures."
      );
    } finally {
      setAnalysisLoading(false);
    }
  }

  // Apply only the proposal stored by the backend after explicit confirmation.
  async function applyValidationProposal() {
    if (!validationProposal || validationActionLoading) return;

    const files = validationProposal.changes
      .map((change) => `• ${change.filePath}`)
      .join("\n");
    const confirmed = window.confirm(
      `Apply the AI corrective proposal to ${validationProposal.changes.length} file(s)?\n\n${files}\n\nOriginal files will be backed up. Continue?`
    );
    if (!confirmed) return;

    setValidationActionLoading(true);
    setValidationProposalError("");

    try {
      const response = await apiFetch("/api/code/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposalId: validationProposal.proposalId,
          approvalConfirmed: true,
        }),
      });
      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Unable to apply the corrective proposal.");
      }

      setValidationApplicationResult({
        proposalId: validationProposal.proposalId,
        modifiedFiles: data.result?.modifiedFiles ?? [],
        backupDirectory: data.result?.backupDirectory ?? "",
      });
      setValidationMessage(
        "Approved corrective changes were applied. Run validation again to verify the result."
      );
    } catch (err) {
      setValidationProposalError(
        err instanceof Error ? err.message : "Code application failed."
      );
    } finally {
      setValidationActionLoading(false);
    }
  }

  // Reject the corrective proposal without changing project files.
  async function rejectValidationProposal() {
    if (!validationProposal || validationActionLoading) return;

    setValidationActionLoading(true);
    setValidationProposalError("");

    try {
      const response = await apiFetch("/api/code/reject", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposalId: validationProposal.proposalId }),
      });
      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Unable to reject the corrective proposal.");
      }

      setValidationProposal(null);
      setValidationAnalysis("");
      setValidationApplicationResult(null);
      setValidationMessage("Corrective proposal rejected. No project files were modified.");
    } catch (err) {
      setValidationProposalError(
        err instanceof Error ? err.message : "Proposal rejection failed."
      );
    } finally {
      setValidationActionLoading(false);
    }
  }

  function validationStatusStyle(status: ValidationStatus) {
    if (status === "passed") return "bg-emerald-500/20 text-emerald-300";
    if (status === "failed") return "bg-red-500/20 text-red-300";
    if (status === "timed_out") return "bg-amber-500/20 text-amber-300";
    return "bg-slate-700 text-slate-300";
  }

  function activityColor(
    status: AgentActivity["status"]
  ) {
    if (status === "completed") return "bg-emerald-400";
    if (status === "failed") return "bg-red-400";
    if (status === "waiting") return "bg-amber-400";
    return "bg-blue-400";
  }

  function activityLabel(
    status: AgentActivity["status"]
  ) {
    if (status === "completed") return "Completed";
    if (status === "failed") return "Failed";
    if (status === "waiting") return "Waiting";
    return "In progress";
  }

  function priorityStyle(
    priority: CreatedTicket["priority"]
  ) {
    if (priority === "High") {
      return "bg-red-500/20 text-red-300";
    }

    if (priority === "Medium") {
      return "bg-amber-500/20 text-amber-300";
    }

    return "bg-slate-700 text-slate-300";
  }

  const selectedChange =
    codeProposal?.changes[selectedFileIndex];

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <div className="flex min-h-screen">
        {/* Sidebar */}
        <aside className="fixed inset-y-0 left-0 z-20 hidden w-60 shrink-0 border-r border-slate-800/80 bg-slate-950 px-5 py-6 lg:block">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-xl bg-blue-600 text-sm font-bold shadow-lg shadow-blue-950/40">DA</div>
            <div>
              <h1 className="text-lg font-bold text-white">DevTask AI</h1>
              <p className="text-[11px] text-slate-500">AI Development Assistant</p>
            </div>
          </div>

          <nav className="mt-8 space-y-1 text-sm">
            <a
              href="#dashboard"
              className="flex items-center rounded-lg bg-blue-600 px-3 py-2.5 font-medium text-white shadow-lg shadow-blue-950/30"
            >
              Dashboard
            </a>

            <a
              href="#ticket-management"
              className="block rounded-lg px-3 py-2.5 text-slate-400 hover:bg-slate-900 hover:text-slate-100"
            >
              Ticket Management
            </a>

            <a
              href="#coding-agent"
              className="block rounded-lg px-3 py-2.5 text-slate-400 hover:bg-slate-900 hover:text-slate-100"
            >
              AI Coding Agent
            </a>

            <a
              href="#agent-activity"
              className="block rounded-lg px-3 py-2.5 text-slate-400 hover:bg-slate-900 hover:text-slate-100"
            >
              Agent Activity
            </a>

            <a
              href="#validation-self-correction"
              className="block rounded-lg px-3 py-2.5 text-slate-400 hover:bg-slate-900 hover:text-slate-100"
            >
              Validation & Self-Correction
            </a>
          </nav>

          <div className="absolute bottom-6 left-5 right-5 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <p className="text-sm font-semibold">
              System Status
            </p>

            <p className="mt-2 text-xs text-emerald-400">
              ● Dashboard online
            </p>

            <p className="mt-1 text-xs text-slate-400">
              ● Backend API: {API_URL || "configured backend"}
            </p>

            <p className="mt-1 text-xs text-slate-400">
              ● Workspace MCP configured
            </p>
          </div>
        </aside>

        {/* Main Dashboard */}
        <section
          id="dashboard"
          className="min-w-0 flex-1 px-5 pb-16 pt-6 sm:px-8 lg:ml-60 lg:px-10 lg:py-8"
        >
          <div className="sticky top-0 z-10 border-b border-slate-800/70 bg-slate-950/95 px-5 py-3 backdrop-blur lg:hidden">
            <div className="flex items-center justify-between">
              <span className="font-bold text-white">DevTask AI</span>
              <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300">Online</span>
            </div>
          </div>
          <header className="mb-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-blue-400">
                DEVELOPER WORKSPACE
              </p>
              <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300">
                Read-only inspection
              </span>
            </div>

            <h2 className="mt-3 text-2xl font-bold tracking-tight text-white sm:text-3xl">
              AI Development Task Assistant
            </h2>

            <p className="mt-2 text-sm text-slate-400 sm:text-base">
              Understand projects. Analyse requirements.
              Accelerate development.
            </p>
          </header>

          <IntelligentAgentPanel />

          {/* Statistics */}
          <div className="grid gap-5 md:grid-cols-3">
            {[
              ["Ticket MCP", "5 Tools"],
              ["Workspace MCP", "2 Tools"],
              ["AI Engine", "Gemini"],
            ].map(([label, value]) => (
              <div
                key={label}
                className="rounded-xl border border-slate-800 bg-slate-900 p-5"
              >
                <p className="text-sm text-slate-400">
                  {label}
                </p>

                <p className="mt-3 text-xl font-semibold">
                  {value}
                </p>
              </div>
            ))}
          </div>

          {/* Workspace Inspection */}
          <div
            id="coding-agent"
            className="mt-8 rounded-xl border border-emerald-800/60 bg-slate-900 p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-emerald-400">
                  AI CODING AGENT
                </p>

                <h3 className="mt-2 text-xl font-semibold">
                  Project Workspace Inspection
                </h3>

                <p className="mt-2 text-sm text-slate-400">
                  Let Gemini inspect actual project source
                  code through Workspace MCP.
                </p>
              </div>

              <span className="rounded-full bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                Read-only access
              </span>
            </div>

            <div className="mt-5 rounded-lg border border-slate-700 bg-slate-950 p-4">
              <p className="text-xs text-slate-500">
                ACTIVE WORKSPACE
              </p>

              <p className="mt-2 text-sm text-slate-200">
                DevTask AI project root
              </p>

              <p className="mt-2 text-xs text-slate-500">
                Workspace inspection cannot modify project files.
              </p>
            </div>

            <button
              type="button"
              onClick={inspectProject}
              disabled={inspectionLoading}
              className="mt-5 rounded-lg bg-emerald-600 px-6 py-3 font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {inspectionLoading
                ? "Inspecting project..."
                : "Inspect Project with AI →"}
            </button>

            {inspectionLoading && (
              <div className="mt-5 rounded-lg border border-blue-800 bg-blue-950/20 p-4">
                <p className="font-medium text-blue-300">
                  Gemini is inspecting your project...
                </p>

                <p className="mt-2 text-sm text-slate-400">
                  Discovering directories, reading source
                  files and preparing the architecture report.
                </p>

                <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-800">
                  <div className="h-full w-2/3 animate-pulse rounded-full bg-blue-500" />
                </div>
              </div>
            )}

            {inspectionError && (
              <div className="mt-5 rounded-lg border border-red-800 bg-red-950/20 p-4">
                <p className="text-sm text-red-400">
                  Inspection failed: {inspectionError}
                </p>
              </div>
            )}

            {inspection && (
              <div className="mt-8 space-y-6">
                <div className="rounded-lg border border-emerald-800 bg-emerald-950/20 p-5">
                  <h4 className="font-semibold text-emerald-300">
                    Project inspection completed
                  </h4>

                  <div className="mt-5 grid gap-4 sm:grid-cols-3">
                    <div>
                      <p className="text-xs text-slate-400">
                        Workspace
                      </p>
                      <p className="mt-1 font-semibold">
                        {inspection.workspace}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-slate-400">
                        Directories inspected
                      </p>
                      <p className="mt-1 text-2xl font-bold">
                        {inspection.discoveredDirectories.length}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-slate-400">
                        Files read
                      </p>
                      <p className="mt-1 text-2xl font-bold">
                        {inspection.inspectedFiles.length}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-700 bg-slate-950 p-5">
                  <h4 className="font-semibold">
                    Discovered Project Structure
                  </h4>

                  <div className="mt-4 space-y-4">
                    {inspection.discoveredDirectories.map(
                      (directory) => (
                        <div key={directory.directory}>
                          <p className="text-sm font-semibold text-blue-300">
                            {directory.directory}
                          </p>

                          <div className="mt-2 flex flex-wrap gap-2">
                            {directory.items.map((item) => (
                              <span
                                key={`${directory.directory}-${item.name}`}
                                className={`rounded-md border px-2 py-1 text-xs ${
                                  item.type === "directory"
                                    ? "border-blue-800 bg-blue-950/30 text-blue-300"
                                    : "border-slate-700 bg-slate-900 text-slate-300"
                                }`}
                              >
                                {item.type === "directory"
                                  ? "📁"
                                  : "📄"}{" "}
                                {item.name}
                              </span>
                            ))}
                          </div>
                        </div>
                      )
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-700 bg-slate-950 p-5">
                  <h4 className="font-semibold">
                    Files Analysed by Gemini
                  </h4>

                  <div className="mt-4 grid gap-2 sm:grid-cols-2">
                    {inspection.inspectedFiles.map((file) => (
                      <div
                        key={file}
                        className="break-all rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-300"
                      >
                        📄 {file}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-lg border border-blue-800 bg-slate-950 p-5">
                  <h4 className="text-lg font-semibold text-blue-300">
                    Gemini Architecture Analysis
                  </h4>

                  <article className="mt-5 whitespace-pre-wrap break-words text-sm leading-7 text-slate-300">
                    {inspection.analysis}
                  </article>
                </div>
              </div>
            )}
          </div>

          {/* AI Code Proposal Review */}
          <div className="mt-8 rounded-xl border border-violet-800/60 bg-slate-900 p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-violet-400">
                  AI CODING AGENT
                </p>

                <h3 className="mt-2 text-2xl font-semibold">
                  AI Code Change Proposal
                </h3>

                <p className="mt-2 text-sm leading-6 text-slate-400">
                  Describe a development change. Gemini will
                  inspect the project and propose replacement
                  code for your review.
                </p>
              </div>

              <span className="rounded-full bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                Human approval required
              </span>
            </div>

            <label
              htmlFor="code-request"
              className="mt-6 block text-sm font-medium text-slate-200"
            >
              What code change do you want?
            </label>

            <textarea
              id="code-request"
              value={codeRequest}
              onChange={(event) =>
                setCodeRequest(event.target.value)
              }
              disabled={
                proposalLoading || proposalActionLoading
              }
              rows={5}
              placeholder="Example: Add a status badge to the dashboard header."
              className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-4 text-sm leading-6 text-white outline-none focus:border-violet-500 disabled:opacity-60"
            />

            <button
              type="button"
              onClick={generateCodeProposal}
              disabled={
                proposalLoading ||
                proposalActionLoading ||
                !codeRequest.trim()
              }
              className="mt-5 rounded-lg bg-violet-600 px-6 py-3 font-semibold text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {proposalLoading
                ? "Generating code proposal..."
                : "Generate Code Proposal →"}
            </button>

            {proposalLoading && (
              <div className="mt-6 rounded-lg border border-violet-800 bg-violet-950/20 p-5">
                <p className="font-medium text-violet-300">
                  Gemini is preparing your code changes...
                </p>

                <p className="mt-2 text-sm text-slate-400">
                  Reading project files, analysing your
                  request and generating a code proposal.
                  This may take some time.
                </p>

                <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-800">
                  <div className="h-full w-2/3 animate-pulse rounded-full bg-violet-500" />
                </div>
              </div>
            )}

            {proposalError && (
              <div
                role="alert"
                className="mt-6 rounded-lg border border-red-800 bg-red-950/20 p-4"
              >
                <p className="whitespace-pre-wrap text-sm text-red-400">
                  {proposalError}
                </p>
              </div>
            )}

            {proposalMessage && !proposalError && (
              <div
                role="status"
                className="mt-6 rounded-lg border border-emerald-800 bg-emerald-950/20 p-4"
              >
                <p className="text-sm text-emerald-300">
                  {proposalMessage}
                </p>
              </div>
            )}

            {codeProposal && (
              <div className="mt-8 space-y-6">
                {/* Proposal Summary */}
                <div className="rounded-lg border border-violet-800 bg-slate-950 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h4 className="text-lg font-semibold">
                      Generated Code Proposal
                    </h4>

                    <span className={`rounded-full px-3 py-1 text-xs ${
                      applicationResult?.proposalId === codeProposal.proposalId
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-amber-500/20 text-amber-300"
                    }`}>
                      {applicationResult?.proposalId === codeProposal.proposalId
                        ? "Applied"
                        : "Awaiting review"}
                    </span>
                  </div>

                  <p className="mt-4 text-sm leading-7 text-slate-300">
                    {codeProposal.summary}
                  </p>

                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <div className="rounded-lg border border-slate-800 bg-slate-900 p-4">
                      <p className="text-xs text-slate-400">
                        Files proposed for modification
                      </p>

                      <p className="mt-2 text-2xl font-bold text-violet-300">
                        {codeProposal.changes.length}
                      </p>
                    </div>

                    <div className="rounded-lg border border-slate-800 bg-slate-900 p-4">
                      <p className="text-xs text-slate-400">
                        Actual files modified
                      </p>

                      <p className="mt-2 text-2xl font-bold text-emerald-300">
                        {applicationResult?.proposalId === codeProposal.proposalId
                          ? applicationResult.modifiedFiles.length
                          : 0}
                      </p>
                    </div>
                  </div>

                  <p className="mt-4 break-all text-xs text-slate-500">
                    Proposal ID: {codeProposal.proposalId}
                  </p>
                </div>

                {/* Changed File Selection */}
                <div className="rounded-lg border border-slate-700 bg-slate-950 p-5">
                  <h4 className="font-semibold">
                    Proposed File Changes
                  </h4>

                  <p className="mt-2 text-sm text-slate-400">
                    Select a file to review the original
                    and proposed code.
                  </p>

                  <div className="mt-4 space-y-3">
                    {codeProposal.changes.map(
                      (change, index) => (
                        <button
                          key={`${change.filePath}-${index}`}
                          type="button"
                          onClick={() => {
                            setSelectedFileIndex(index);
                            setPreviewMode("proposed");
                          }}
                          className={`w-full rounded-lg border p-4 text-left transition ${
                            selectedFileIndex === index
                              ? "border-violet-500 bg-violet-950/30"
                              : "border-slate-700 bg-slate-900 hover:border-slate-500"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <p className="break-all font-mono text-sm text-violet-300">
                              {change.filePath}
                            </p>

                            <span className="text-xs text-slate-400">
                              File {index + 1}
                            </span>
                          </div>

                          <p className="mt-2 text-sm leading-6 text-slate-400">
                            {change.reason}
                          </p>
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Original / Proposed Code Preview */}
                {selectedChange && (
                  <div className="min-w-0 overflow-hidden rounded-lg border border-slate-700 bg-slate-950">
                    <div className="border-b border-slate-800 p-5">
                      <h4 className="font-semibold">
                        Code Review
                      </h4>

                      <p className="mt-2 break-all font-mono text-xs text-slate-400">
                        {selectedChange.filePath}
                      </p>

                      <p className="mt-3 text-sm leading-6 text-slate-300">
                        {selectedChange.reason}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2 border-b border-slate-800 p-4">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewMode("original")
                        }
                        className={`rounded-lg px-4 py-2 text-sm font-medium ${
                          previewMode === "original"
                            ? "bg-blue-600 text-white"
                            : "bg-slate-800 text-slate-400 hover:text-white"
                        }`}
                      >
                        Original Code
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setPreviewMode("proposed")
                        }
                        className={`rounded-lg px-4 py-2 text-sm font-medium ${
                          previewMode === "proposed"
                            ? "bg-violet-600 text-white"
                            : "bg-slate-800 text-slate-400 hover:text-white"
                        }`}
                      >
                        Proposed Code
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3">
                      <span className="text-xs text-slate-400">
                        {previewMode === "original"
                          ? "Current source code"
                          : "Gemini-generated replacement code"}
                      </span>

                      <span className="rounded-md bg-slate-800 px-2 py-1 text-xs text-slate-300">
                        Read-only preview
                      </span>
                    </div>

                    <div className="max-h-[520px] overflow-auto p-5">
                      <pre className="w-max min-w-full font-mono text-xs leading-6 text-slate-300">
                        <code>
                          {previewMode === "original"
                            ? selectedChange.originalContent
                            : selectedChange.proposedContent}
                        </code>
                      </pre>
                    </div>
                  </div>
                )}

                {/* Approval Safety Notice */}
                <div className={`rounded-lg border p-5 ${
                  applicationResult?.proposalId === codeProposal.proposalId
                    ? "border-emerald-800 bg-emerald-950/20"
                    : "border-amber-800/60 bg-amber-950/20"
                }`}>
                  <h4 className={`font-semibold ${
                    applicationResult?.proposalId === codeProposal.proposalId
                      ? "text-emerald-300"
                      : "text-amber-300"
                  }`}>
                    {applicationResult?.proposalId === codeProposal.proposalId
                      ? "Code changes applied"
                      : "Review and approve before applying"}
                  </h4>

                  <p className="mt-2 text-sm leading-6 text-slate-300">
                    {applicationResult?.proposalId === codeProposal.proposalId
                      ? "The approved replacement code has been written. Original files were backed up before application."
                      : "No project files have been modified yet. Applying will replace the listed files after your confirmation. The backend checks that the originals have not changed and creates backups first."}
                  </p>

                  {applicationResult?.proposalId === codeProposal.proposalId && (
                    <div className="mt-4 space-y-2 text-sm text-emerald-200">
                      <p className="font-medium">Modified files:</p>

                      <ul className="list-disc space-y-1 pl-5">
                        {applicationResult.modifiedFiles.map((file) => (
                          <li
                            key={file}
                            className="break-all font-mono text-xs"
                          >
                            {file}
                          </li>
                        ))}
                      </ul>

                      {applicationResult.backupDirectory && (
                        <p className="break-all pt-2 text-xs text-slate-400">
                          Backup location: {applicationResult.backupDirectory}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={applyCodeProposal}
                    disabled={
                      proposalActionLoading ||
                      applicationResult?.proposalId === codeProposal.proposalId
                    }
                    className="rounded-lg bg-emerald-600 px-6 py-3 font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {proposalActionLoading
                      ? "Applying changes..."
                      : applicationResult?.proposalId === codeProposal.proposalId
                        ? "Changes Applied"
                        : "Apply Changes"}
                  </button>

                  {applicationResult?.proposalId !== codeProposal.proposalId && (
                    <button
                      type="button"
                      onClick={rejectCodeProposal}
                      disabled={proposalActionLoading}
                      className="rounded-lg border border-red-600 px-6 py-3 font-semibold text-red-400 hover:bg-red-950 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {proposalActionLoading
                        ? "Processing..."
                        : "Reject Proposal"}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Automated Validation & AI Self-Correction */}
          <section
            id="validation-self-correction"
            className="mt-8 rounded-xl border border-cyan-800/60 bg-slate-900 p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-cyan-400">
                  QUALITY ENGINEERING AGENT
                </p>
                <h3 className="mt-2 text-2xl font-semibold">
                  Validation & AI Self-Correction
                </h3>
                <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">
                  Run the project checks, let Gemini analyse failures, review a corrective code proposal,
                  and decide whether to apply it. Changes are never applied without your approval.
                </p>
              </div>
              <span className="rounded-full bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                Human approval required
              </span>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["Backend TypeScript", "npm run typecheck"],
                ["Frontend TypeScript", "npx tsc --noEmit"],
                ["Frontend ESLint", "npm run lint"],
                ["Production Build + Cypress", "Build first, then E2E tests"],
              ].map(([name, command]) => (
                <div key={name} className="rounded-lg border border-slate-700 bg-slate-950 p-3">
                  <p className="text-sm font-medium text-slate-200">{name}</p>
                  <p className="mt-1 text-xs text-slate-500">{command}</p>
                </div>
              ))}
            </div>

            <div className="mt-5 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={runValidation}
                disabled={
                  validationLoading || analysisLoading || validationActionLoading ||
                  (!!validationProposal && validationApplicationResult?.proposalId !== validationProposal.proposalId)
                }
                className="rounded-lg bg-cyan-600 px-6 py-3 font-semibold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {validationLoading ? "Running validation..." : "Run Full Validation →"}
              </button>
              <button
                type="button"
                onClick={analyseValidationFailures}
                disabled={
                  !validationReport || validationReport.success || validationLoading ||
                  analysisLoading || validationActionLoading || !!validationProposal
                }
                className="rounded-lg bg-violet-600 px-6 py-3 font-semibold text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {analysisLoading ? "Gemini analysing failures..." : "Analyse Failures with AI →"}
              </button>
            </div>

            {validationLoading && (
              <div className="mt-5 rounded-lg border border-cyan-800 bg-cyan-950/20 p-4">
                <p className="font-medium text-cyan-300">Validation pipeline is running</p>
                <p className="mt-1 text-sm text-slate-400">
                  Fast checks run first. Production build and Cypress run only when the earlier checks pass.
                </p>
                <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-800">
                  <div className="h-full w-2/3 animate-pulse rounded-full bg-cyan-500" />
                </div>
              </div>
            )}

            {validationError && (
              <div role="alert" className="mt-5 rounded-lg border border-red-800 bg-red-950/20 p-4">
                <p className="whitespace-pre-wrap text-sm text-red-300">{validationError}</p>
              </div>
            )}
            {validationMessage && (
              <div role="status" className="mt-5 rounded-lg border border-emerald-800 bg-emerald-950/20 p-4">
                <p className="whitespace-pre-wrap text-sm text-emerald-300">{validationMessage}</p>
              </div>
            )}

            {validationReport && (
              <div className="mt-6 space-y-5">
                <div className={`rounded-lg border p-5 ${
                  validationReport.success
                    ? "border-emerald-800 bg-emerald-950/20"
                    : "border-amber-800 bg-amber-950/20"
                }`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-lg font-semibold">
                        {validationReport.success ? "All validation checks passed" : "Validation completed with issues"}
                      </h4>
                      <p className="mt-1 text-xs text-slate-400">
                        Duration: {(validationReport.totalDurationMs / 1000).toFixed(1)}s
                      </p>
                    </div>
                    <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      validationReport.success ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"
                    }`}>
                      {validationReport.success ? "PASSED" : "REVIEW REQUIRED"}
                    </span>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
                    {[
                      ["Total", validationReport.summary.total],
                      ["Passed", validationReport.summary.passed],
                      ["Failed", validationReport.summary.failed],
                      ["Timed out", validationReport.summary.timedOut],
                      ["Skipped", validationReport.summary.skipped],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-lg border border-slate-700 bg-slate-950 p-3">
                        <p className="text-xs text-slate-400">{label}</p>
                        <p className="mt-1 text-2xl font-bold">{value}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <h4 className="font-semibold">Individual Validation Results</h4>
                  {validationReport.results.map((check) => (
                    <details key={check.id} className="rounded-lg border border-slate-700 bg-slate-950 p-4">
                      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-medium text-slate-200">{check.name}</p>
                          <p className="mt-1 break-all font-mono text-xs text-slate-500">{check.command}</p>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-xs text-slate-400">{(check.durationMs / 1000).toFixed(1)}s</span>
                          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${validationStatusStyle(check.status)}`}>
                            {check.status.replace("_", " ").toUpperCase()}
                          </span>
                        </div>
                      </summary>
                      {check.error && (
                        <p className="mt-4 whitespace-pre-wrap text-sm text-red-300">{check.error}</p>
                      )}
                      {(check.stdout || check.stderr) && (
                        <div className="mt-4 space-y-3">
                          {check.stdout && (
                            <div>
                              <p className="mb-1 text-xs font-semibold text-slate-400">STDOUT</p>
                              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-black/40 p-3 text-xs leading-5 text-slate-300">{check.stdout}</pre>
                            </div>
                          )}
                          {check.stderr && (
                            <div>
                              <p className="mb-1 text-xs font-semibold text-slate-400">STDERR</p>
                              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-black/40 p-3 text-xs leading-5 text-red-200">{check.stderr}</pre>
                            </div>
                          )}
                          {check.outputTruncated && (
                            <p className="text-xs text-amber-300">Output was truncated by the validation runner.</p>
                          )}
                        </div>
                      )}
                    </details>
                  ))}
                </div>
              </div>
            )}

            {analysisLoading && (
              <div className="mt-5 rounded-lg border border-violet-800 bg-violet-950/20 p-4">
                <p className="font-medium text-violet-300">Gemini is analysing validation failures...</p>
                <p className="mt-1 text-sm text-slate-400">The AI is preparing a proposed correction. No files are modified during analysis.</p>
              </div>
            )}
            {validationProposalError && (
              <div role="alert" className="mt-5 rounded-lg border border-red-800 bg-red-950/20 p-4">
                <p className="whitespace-pre-wrap text-sm text-red-300">{validationProposalError}</p>
              </div>
            )}

            {validationAnalysis && (
              <div className="mt-6 rounded-lg border border-violet-800 bg-slate-950 p-5">
                <h4 className="text-lg font-semibold text-violet-300">Gemini Failure Analysis</h4>
                <article className="mt-3 whitespace-pre-wrap break-words text-sm leading-7 text-slate-300">{validationAnalysis}</article>
              </div>
            )}

            {validationProposal && (
              <div className="mt-5 space-y-5">
                <div className="rounded-lg border border-violet-800 bg-slate-950 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h4 className="text-lg font-semibold">AI Corrective Code Proposal</h4>
                    <span className={`rounded-full px-3 py-1 text-xs ${
                      validationApplicationResult?.proposalId === validationProposal.proposalId
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-amber-500/20 text-amber-300"
                    }`}>
                      {validationApplicationResult?.proposalId === validationProposal.proposalId ? "Applied" : "Awaiting approval"}
                    </span>
                  </div>
                  <p className="mt-3 text-sm leading-6 text-slate-300">{validationProposal.summary}</p>
                  <p className="mt-3 break-all text-xs text-slate-500">Proposal ID: {validationProposal.proposalId}</p>
                  <p className="mt-2 text-xs text-amber-300">{validationProposal.changes.length} file(s) proposed. No changes are applied until you approve.</p>
                </div>

                <div className="rounded-lg border border-slate-700 bg-slate-950 p-5">
                  <h4 className="font-semibold">Files Proposed for Correction</h4>
                  <div className="mt-3 space-y-2">
                    {validationProposal.changes.map((change, index) => (
                      <button
                        key={`${change.filePath}-${index}`}
                        type="button"
                        onClick={() => {
                          setValidationSelectedFileIndex(index);
                          setValidationPreviewMode("proposed");
                        }}
                        className={`w-full rounded-lg border p-3 text-left ${
                          validationSelectedFileIndex === index
                            ? "border-violet-500 bg-violet-950/30"
                            : "border-slate-700 bg-slate-900 hover:border-slate-500"
                        }`}
                      >
                        <p className="break-all font-mono text-sm text-violet-300">{change.filePath}</p>
                        <p className="mt-1 text-sm text-slate-400">{change.reason}</p>
                      </button>
                    ))}
                  </div>
                </div>

                {validationProposal.changes[validationSelectedFileIndex] && (
                  <div className="min-w-0 overflow-hidden rounded-lg border border-slate-700 bg-slate-950">
                    <div className="border-b border-slate-800 p-4">
                      <h4 className="font-semibold">Corrective Code Review</h4>
                      <p className="mt-1 break-all font-mono text-xs text-slate-400">
                        {validationProposal.changes[validationSelectedFileIndex].filePath}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 border-b border-slate-800 p-3">
                      <button type="button" onClick={() => setValidationPreviewMode("original")} className={`rounded-lg px-4 py-2 text-sm ${validationPreviewMode === "original" ? "bg-blue-600 text-white" : "bg-slate-800 text-slate-300"}`}>Original</button>
                      <button type="button" onClick={() => setValidationPreviewMode("proposed")} className={`rounded-lg px-4 py-2 text-sm ${validationPreviewMode === "proposed" ? "bg-violet-600 text-white" : "bg-slate-800 text-slate-300"}`}>Proposed</button>
                    </div>
                    <pre className="max-h-[520px] overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-xs leading-6 text-slate-300">
                      {validationPreviewMode === "original"
                        ? validationProposal.changes[validationSelectedFileIndex].originalContent
                        : validationProposal.changes[validationSelectedFileIndex].proposedContent}
                    </pre>
                  </div>
                )}

                {validationApplicationResult?.proposalId === validationProposal.proposalId && (
                  <div className="rounded-lg border border-emerald-800 bg-emerald-950/20 p-5">
                    <h4 className="font-semibold text-emerald-300">Corrective changes applied</h4>
                    <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-emerald-200">
                      {validationApplicationResult.modifiedFiles.map((file) => (
                        <li key={file} className="break-all font-mono text-xs">{file}</li>
                      ))}
                    </ul>
                    {validationApplicationResult.backupDirectory && (
                      <p className="mt-3 break-all text-xs text-slate-400">Backup: {validationApplicationResult.backupDirectory}</p>
                    )}
                  </div>
                )}

                <div className="rounded-lg border border-amber-800/60 bg-amber-950/20 p-4">
                  <p className="text-sm leading-6 text-slate-300">
                    Review every proposed file before applying. The backend verifies the original content and creates backups. You remain in control of the final approval.
                  </p>
                </div>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={applyValidationProposal}
                    disabled={validationActionLoading || validationApplicationResult?.proposalId === validationProposal.proposalId}
                    className="rounded-lg bg-emerald-600 px-6 py-3 font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {validationActionLoading ? "Applying..." : validationApplicationResult?.proposalId === validationProposal.proposalId ? "Changes Applied" : "Approve & Apply Correction"}
                  </button>
                  {validationApplicationResult?.proposalId !== validationProposal.proposalId && (
                    <button
                      type="button"
                      onClick={rejectValidationProposal}
                      disabled={validationActionLoading}
                      className="rounded-lg border border-red-600 px-6 py-3 font-semibold text-red-300 hover:bg-red-950 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {validationActionLoading ? "Processing..." : "Reject Proposal"}
                    </button>
                  )}
                  {validationApplicationResult?.proposalId === validationProposal.proposalId && (
                    <button
                      type="button"
                      onClick={runValidation}
                      disabled={validationLoading || validationActionLoading}
                      className="rounded-lg bg-cyan-600 px-6 py-3 font-semibold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {validationLoading ? "Revalidating..." : "Run Validation Again →"}
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Ticket Management */}
          <div
            id="ticket-management"
            className="mb-4 mt-12"
          >
            <p className="text-sm font-medium text-blue-400">
              TICKET MANAGEMENT AGENT
            </p>

            <h3 className="mt-2 text-2xl font-semibold">
              Development Task Analysis
            </h3>

            <p className="mt-2 text-sm text-slate-400">
              Analyse requirements, generate subtasks
              and create development tickets after approval.
            </p>
          </div>

          {/* Ticket Form */}
          <div className="mt-6 rounded-xl border border-slate-800 bg-slate-900 p-6">
            <h3 className="text-xl font-semibold">
              Start a development task
            </h3>

            <p className="mt-2 text-sm text-slate-400">
              Enter a ticket ID and describe what you
              want the AI assistant to do.
            </p>

            <label
              htmlFor="ticket-id"
              className="mt-6 block text-sm font-medium"
            >
              Ticket ID
            </label>

            <input
              id="ticket-id"
              value={ticketId}
              onChange={(event) =>
                setTicketId(event.target.value)
              }
              disabled={loading || actionLoading}
              className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-3 outline-none focus:border-blue-500"
              placeholder="Example: TASK-101"
            />

            <label
              htmlFor="ticket-request"
              className="mt-5 block text-sm font-medium"
            >
              Your request
            </label>

            <textarea
              id="ticket-request"
              value={request}
              onChange={(event) =>
                setRequest(event.target.value)
              }
              disabled={loading || actionLoading}
              rows={4}
              className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-3 outline-none focus:border-blue-500"
            />

            <button
              type="button"
              onClick={analyseTask}
              disabled={
                loading ||
                actionLoading ||
                !ticketId.trim() ||
                !request.trim()
              }
              className="mt-5 rounded-lg bg-blue-600 px-6 py-3 font-semibold hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading
                ? "Analysing..."
                : "Analyse Development Task →"}
            </button>
          </div>

          {loading && (
            <div className="mt-8 rounded-xl border border-slate-800 bg-slate-900 p-6">
              <p className="text-blue-400">
                Gemini is analysing the ticket and
                preparing subtasks...
              </p>
            </div>
          )}

          {error && (
            <div className="mt-8 rounded-xl border border-red-800 bg-red-950/30 p-5">
              <p className="whitespace-pre-wrap text-red-400">
                Error: {error}
              </p>
            </div>
          )}

          {message && !error && (
            <div className="mt-8 rounded-xl border border-emerald-800 bg-emerald-950/20 p-5">
              <p className="text-emerald-400">
                {message}
              </p>
            </div>
          )}

          {/* Agent Activity Timeline */}
          {activities.length > 0 && (
            <div
              id="agent-activity"
              className="mt-8 rounded-xl border border-slate-800 bg-slate-900 p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-xl font-semibold">
                  Agent Activity Timeline
                </h3>

                <span className="rounded-full bg-blue-500/20 px-3 py-1 text-xs text-blue-300">
                  {activities.length} events recorded
                </span>
              </div>

              <div className="mt-6 space-y-5">
                {activities.map((activity, index) => (
                  <div
                    key={`${activity.event}-${index}`}
                    className="flex gap-4"
                  >
                    <div className="flex flex-col items-center">
                      <span
                        className={`mt-1.5 h-3 w-3 rounded-full ${activityColor(
                          activity.status
                        )}`}
                      />
                      {index < activities.length - 1 && (
                        <span className="mt-1 h-full w-0.5 bg-slate-800" />
                      )}
                    </div>

                    <div className="flex-1 pb-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs uppercase tracking-wider text-slate-400">
                          {activity.event}
                        </span>

                        <div className="flex items-center gap-2">
                          <span className="text-xs text-slate-500">
                            {new Date(
                              activity.timestamp
                            ).toLocaleTimeString()}
                          </span>

                          <span
                            className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                              activity.status === "completed"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : activity.status === "failed"
                                  ? "bg-red-500/20 text-red-300"
                                  : activity.status === "waiting"
                                    ? "bg-amber-500/20 text-amber-300"
                                    : "bg-blue-500/20 text-blue-300"
                            }`}
                          >
                            {activityLabel(activity.status)}
                          </span>
                        </div>
                      </div>

                      <p className="mt-2 text-sm leading-6 text-slate-200">
                        {activity.message}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Ticket Plan & Approval */}
          {plan && (
            <div className="mt-8 rounded-xl border border-amber-800/60 bg-slate-900 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-amber-400">
                    HUMAN APPROVAL REQUIRED
                  </p>

                  <h3 className="mt-2 text-2xl font-semibold">
                    Proposed Implementation Plan
                  </h3>
                </div>

                <span className="rounded-full bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                  Waiting for sign-off
                </span>
              </div>

              <p className="mt-4 text-sm leading-7 text-slate-300">
                {plan.summary}
              </p>

              <div className="mt-6 space-y-4">
                {plan.subtasks.map((subtask, index) => (
                  <div
                    key={`${subtask.title}-${index}`}
                    className="rounded-lg border border-slate-800 bg-slate-950 p-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h4 className="font-semibold text-white">
                        {index + 1}. {subtask.title}
                      </h4>

                      <span
                        className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                          subtask.priority === "High"
                            ? "bg-red-500/20 text-red-300"
                            : subtask.priority === "Medium"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {subtask.priority} priority
                      </span>
                    </div>

                    <pre className="mt-3 whitespace-pre-wrap font-sans text-sm leading-6 text-slate-300">
                      {subtask.description}
                    </pre>

                    <div className="mt-4">
                      <p className="text-xs font-semibold text-slate-400">
                        Acceptance Criteria:
                      </p>

                      <ul className="mt-2 space-y-1">
                        {subtask.acceptanceCriteria.map(
                          (criterion, critIndex) => (
                            <li
                              key={`${criterion}-${critIndex}`}
                              className="flex items-start gap-2 text-sm text-slate-300"
                            >
                              <span className="text-blue-400">
                                ✓
                              </span>
                              <span>{criterion}</span>
                            </li>
                          )
                        )}
                      </ul>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-6 flex flex-wrap gap-4">
                <button
                  type="button"
                  onClick={approvePlan}
                  disabled={actionLoading}
                  className="rounded-lg bg-emerald-600 px-6 py-3 font-semibold hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {actionLoading
                    ? "Creating tickets..."
                    : "Approve & Create Tickets →"}
                </button>

                <button
                  type="button"
                  onClick={rejectPlan}
                  disabled={actionLoading}
                  className="rounded-lg border border-red-600 px-6 py-3 font-semibold text-red-400 hover:bg-red-950 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {actionLoading ? "Rejecting..." : "Reject Plan"}
                </button>
              </div>
            </div>
          )}

          {/* Created Tickets Result */}
          {result.length > 0 && (
            <div className="mt-8 rounded-xl border border-emerald-800 bg-slate-900 p-6">
              <h3 className="text-xl font-semibold text-emerald-400">
                Successfully Created Tickets ({result.length})
              </h3>

              <div className="mt-6 space-y-4">
                {result.map((ticket) => (
                  <div
                    key={ticket.id}
                    className="rounded-lg border border-slate-800 bg-slate-950 p-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-sm font-bold text-blue-400">
                          {ticket.id}
                        </span>
                        <h4 className="font-semibold">
                          {ticket.title}
                        </h4>
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                            priorityStyle(ticket.priority)
                          }`}
                        >
                          {ticket.priority}
                        </span>

                        <span className="rounded-md bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-300">
                          {ticket.status}
                        </span>
                      </div>
                    </div>

                    <pre className="mt-3 whitespace-pre-wrap font-sans text-sm leading-6 text-slate-300">
                      {ticket.description}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
