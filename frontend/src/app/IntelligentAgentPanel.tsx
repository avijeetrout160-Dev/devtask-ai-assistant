"use client";

import React, { FormEvent, useState } from "react";
import { apiFetch } from "../lib/api";

type Intent =
  | "ticket"
  | "ticket_automation"
  | "workspace"
  | "code_proposal"
  | "clarification";

interface Decision {
  intent: Intent;
  reason: string;
}

interface ProposedSubtask {
  title: string;
  description: string;
  priority?: string;
  acceptanceCriteria?: string[];
}

interface ImplementationPlan {
  ticketId?: string;
  summary?: string;
  subtasks?: ProposedSubtask[];
}

interface DiscoveredTicket {
  id: string;
  title: string;
  status?: string;
  priority?: string;
}

interface CreatedTicket {
  id?: string;
  title?: string;
  description?: string;
  priority?: string;
  status?: string;
  parentTicketId?: string;
}

interface AgentResult extends ImplementationPlan {
  totalMatchingTickets?: number;
  totalFound?: number;
  totalCreated?: number;
  message?: string;
  discoveredTickets?: DiscoveredTicket[];
  plans?: ImplementationPlan[];
  results?: unknown[];
  content?: unknown[];
  ticket?: CreatedTicket;
  parentTicketId?: string;
  architectureAnalysis?: string;
  architectureSummary?: string;
  inspectedFiles?: string[];
  changes?: CodeChange[];
}

interface AgentResponse {
  success: boolean;
  decision?: Decision;
  result?: AgentResult | null;
  pendingPlanId?: string | null;
  pendingProposalId?: string | null;
  error?: string;
  message?: string;
}

interface CodeChange {
  operation: "create" | "update";
  filePath: string;
  reason: string;
  proposedContent: string;
}

interface CodeApplicationResponse {
  success: boolean;
  message?: string;
  error?: string;
  createdFiles?: string[];
  modifiedFiles?: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractCreatedTickets(
  value: unknown,
  parentTicketId?: string
): CreatedTicket[] {
  if (!value) return [];

  if (Array.isArray(value)) {
    return value.flatMap((item: unknown) =>
      extractCreatedTickets(item, parentTicketId)
    );
  }

  if (!isRecord(value)) return [];

  const resolvedParentId =
    typeof value.parentTicketId === "string"
      ? value.parentTicketId
      : parentTicketId;

  if (Array.isArray(value.results)) {
    return value.results.flatMap((item: unknown) =>
      extractCreatedTickets(item, resolvedParentId)
    );
  }

  if (Array.isArray(value.content)) {
    const textContent = value.content.find(
      (content: unknown) =>
        isRecord(content) &&
        content.type === "text" &&
        typeof content.text === "string"
    );

    if (isRecord(textContent) && typeof textContent.text === "string") {
      try {
        const parsed: unknown = JSON.parse(textContent.text);

        if (isRecord(parsed) && isRecord(parsed.ticket)) {
          return [
            {
              ...(parsed.ticket as CreatedTicket),
              parentTicketId: resolvedParentId,
            },
          ];
        }

        if (isRecord(parsed) && typeof parsed.id === "string") {
          return [
            {
              ...(parsed as CreatedTicket),
              parentTicketId: resolvedParentId,
            },
          ];
        }

        return [];
      } catch {
        return [];
      }
    }
  }

  if (isRecord(value.ticket)) {
    return [
      {
        ...(value.ticket as CreatedTicket),
        parentTicketId: resolvedParentId,
      },
    ];
  }

  if (typeof value.id === "string") {
    return [
      {
        ...(value as CreatedTicket),
        parentTicketId: resolvedParentId,
      },
    ];
  }

  return [];
}

export default function IntelligentAgentPanel() {
  const [request, setRequest] = useState("");
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const [decision, setDecision] = useState<Decision | null>(null);
  const [result, setResult] = useState<AgentResult | null>(null);

  const [pendingPlanId, setPendingPlanId] = useState<string | null>(null);
  const [pendingProposalId, setPendingProposalId] = useState<string | null>(null);

  const [createdTickets, setCreatedTickets] = useState<CreatedTicket[]>([]);
  const [totalCreated, setTotalCreated] = useState<number | null>(null);

  const [createdFiles, setCreatedFiles] = useState<string[]>([]);
  const [modifiedFiles, setModifiedFiles] = useState<string[]>([]);

  const resetResults = () => {
    setError("");
    setStatus("");
    setDecision(null);
    setResult(null);
    setPendingPlanId(null);
    setPendingProposalId(null);
    setCreatedTickets([]);
    setTotalCreated(null);
    setCreatedFiles([]);
    setModifiedFiles([]);
  };

  const readResponse = async (response: Response) => {
    const data: AgentResponse = await response.json();

    if (!response.ok || data.success === false) {
      throw new Error(
        data.error || `Request failed (${response.status}).`
      );
    }

    return data;
  };

  const handleExecute = async (
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    if (!request.trim() || loading || actionLoading) return;

    resetResults();
    setLoading(true);

    try {
      const response = await apiFetch("/api/agent/execute", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          request: request.trim(),
        }),
      });

      const data: AgentResponse = await readResponse(response);

      if (!data.decision) {
        throw new Error("The agent did not return a decision.");
      }

      setDecision(data.decision);
      setResult(data.result ?? null);
      setPendingPlanId(data.pendingPlanId ?? null);
      setPendingProposalId(data.pendingProposalId ?? null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Agent execution failed."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleTicketAction = async (approve: boolean) => {
    if (!pendingPlanId || actionLoading) return;

    setActionLoading(true);
    setError("");
    setStatus("");

    try {
      const response = await apiFetch(
        approve ? "/api/approve" : "/api/reject",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            planId: pendingPlanId,
          }),
        }
      );

      const data = await readResponse(response);

      if (approve) {
        const results = extractCreatedTickets(
          data.result?.results
        );

        setCreatedTickets(results);

        const count =
          typeof data.result?.totalCreated === "number"
            ? data.result.totalCreated
            : results.length;

        setTotalCreated(count);

        setStatus(
          data.message ||
            "Approved ticket plans executed successfully."
        );
      } else {
        setStatus(data.message || "Ticket plan rejected.");
      }

      setPendingPlanId(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Ticket action failed."
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleCodeAction = async (approve: boolean) => {
    if (!pendingProposalId || actionLoading) return;

    setActionLoading(true);
    setError("");
    setStatus("");

    try {
      const response = await apiFetch(
        approve ? "/api/code/apply" : "/api/code/reject",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(
            approve
              ? {
                  proposalId: pendingProposalId,
                  approvalConfirmed: true,
                }
              : {
                  proposalId: pendingProposalId,
                }
          ),
        }
      );

      const data: CodeApplicationResponse =
        await readResponse(response);

      if (approve) {
        setCreatedFiles(
          Array.isArray(data.createdFiles)
            ? data.createdFiles
            : []
        );

        setModifiedFiles(
          Array.isArray(data.modifiedFiles)
            ? data.modifiedFiles
            : []
        );

        setStatus(
          data.message || "Code proposal applied successfully."
        );
      } else {
        setStatus(data.message || "Code proposal rejected.");
      }

      setPendingProposalId(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Code action failed."
      );
    } finally {
      setActionLoading(false);
    }
  };

  const workspaceAnalysis =
    result?.architectureAnalysis ||
    result?.architectureSummary;

  const isMultiTicketAutomation =
    decision?.intent === "ticket_automation" &&
    Array.isArray(result?.plans);

  const implementationPlans: ImplementationPlan[] = isMultiTicketAutomation
    ? result?.plans ?? []
    : result?.subtasks
      ? [result]
      : [];

  return (
    <section className="w-full space-y-6 rounded-2xl border border-slate-700/80 bg-slate-900/80 p-5 text-slate-100 shadow-xl shadow-slate-950/20 sm:p-6">
      <header>
        <h2 className="text-2xl font-bold text-indigo-600 dark:text-indigo-400">
          Intelligent Agent
        </h2>

        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Submit development requests and review the agent&apos;s proposed actions.
        </p>
      </header>

      <form onSubmit={handleExecute} className="space-y-3">
        <label
          htmlFor="intelligent-agent-request"
          className="block text-sm font-semibold"
        >
          Developer Request
        </label>

        <textarea
          id="intelligent-agent-request"
          value={request}
          onChange={(event) => setRequest(event.target.value)}
          placeholder="Example: Analyse TASK-101, find all open high-priority tickets, inspect my workspace, or propose a code change..."
          rows={4}
          required
          disabled={loading || actionLoading}
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm text-slate-100 caret-indigo-400 placeholder:text-slate-500 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 disabled:opacity-60"
        />

        <button
          type="submit"
          disabled={loading || actionLoading || !request.trim()}
          className="rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? "Processing..." : "Execute Request"}
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300"
        >
          <strong>Error:</strong> {error}
        </div>
      )}

      {status && (
        <div
          role="status"
          className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          {status}
        </div>
      )}

      {decision && (
        <section className="space-y-2 rounded-lg border border-slate-200 p-4 dark:border-slate-700">
          <h3 className="font-semibold">Agent Decision</h3>

          <p className="text-sm">
            <strong>Selected Intent:</strong>{" "}
            <span className="font-semibold uppercase text-indigo-600 dark:text-indigo-400">
              {decision.intent}
            </span>
          </p>

          <p className="text-sm text-slate-600 dark:text-slate-300">
            <strong>Gemini Reason:</strong> {decision.reason}
          </p>
        </section>
      )}

      {(decision?.intent === "ticket" ||
        decision?.intent === "ticket_automation") &&
        result && (
          <section className="space-y-4 rounded-lg border border-slate-200 p-4 dark:border-slate-700">
            <h3 className="text-lg font-semibold">
              {decision.intent === "ticket_automation"
                ? "Automated Ticket Discovery & Implementation Plans"
                : "Ticket Implementation Plan"}
            </h3>

            {decision.intent === "ticket_automation" && (
              <div className="space-y-3">
                <div className="rounded-lg bg-indigo-50 p-3 dark:bg-indigo-950/40">
                  <p className="text-sm font-semibold text-indigo-700 dark:text-indigo-300">
                    Automation Discovery Results
                  </p>

                  <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">
                    Total matching open high-priority tickets:{" "}
                    <strong>
                      {result.totalMatchingTickets ??
                        result.totalFound ??
                        0}
                    </strong>
                  </p>

                  {isMultiTicketAutomation && (
                    <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">
                      Plans generated:{" "}
                      <strong>{result.plans?.length ?? 0}</strong>
                    </p>
                  )}
                </div>

                {result.message && (
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {result.message}
                  </p>
                )}

                {Array.isArray(result.discoveredTickets) &&
                  result.discoveredTickets.map((ticket: DiscoveredTicket) => (
                    <article
                      key={ticket.id}
                      className="rounded-lg border border-slate-200 p-3 dark:border-slate-700"
                    >
                      <div className="flex flex-wrap justify-between gap-2">
                        <h4 className="font-semibold">
                          {ticket.title}
                        </h4>

                        <span className="text-xs font-semibold text-indigo-600">
                          {ticket.priority}
                        </span>
                      </div>

                      <p className="mt-1 text-xs text-slate-500">
                        {ticket.id} · {ticket.status}
                      </p>
                    </article>
                  ))}
              </div>
            )}

            {implementationPlans.length > 0 && (
              <div className="space-y-4">
                <h4 className="font-semibold">
                  Generated Implementation Plans
                </h4>

                {implementationPlans.map(
                  (plan: ImplementationPlan, planIndex: number) => {
                    const parentTicket = Array.isArray(
                      result.discoveredTickets
                    )
                      ? result.discoveredTickets.find(
                          (ticket: DiscoveredTicket) =>
                            ticket.id === plan.ticketId
                        )
                      : null;

                    return (
                      <article
                        key={plan.ticketId || planIndex}
                        className="space-y-3 rounded-xl border border-indigo-200 p-4 dark:border-indigo-900"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                              {plan.ticketId ||
                                `Plan ${planIndex + 1}`}
                            </p>

                            <h4 className="mt-1 font-semibold">
                              {parentTicket?.title ||
                                plan.ticketId ||
                                "Implementation Plan"}
                            </h4>
                          </div>

                          {isMultiTicketAutomation && (
                            <span className="rounded-full bg-indigo-100 px-3 py-1 text-xs font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                              Parent {planIndex + 1}
                            </span>
                          )}
                        </div>

                        {plan.summary && (
                          <div>
                            <h5 className="text-sm font-semibold">
                              Plan Summary
                            </h5>

                            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600 dark:text-slate-300">
                              {plan.summary}
                            </p>
                          </div>
                        )}

                        <div className="space-y-2">
                          <h5 className="text-sm font-semibold">
                            Implementation Subtasks (
                            {Array.isArray(plan.subtasks)
                              ? plan.subtasks.length
                              : 0}
                            )
                          </h5>

                          {Array.isArray(plan.subtasks) &&
                            plan.subtasks.map(
                              (task: ProposedSubtask, index: number) => (
                                <article
                                  key={index}
                                  className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800"
                                >
                                  <div className="flex flex-wrap justify-between gap-2">
                                    <h6 className="font-semibold">
                                      {index + 1}. {task.title}
                                    </h6>

                                    <span className="text-xs font-semibold text-indigo-600">
                                      {task.priority}
                                    </span>
                                  </div>

                                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                                    {task.description}
                                  </p>

                                  {Array.isArray(
                                    task.acceptanceCriteria
                                  ) &&
                                    task.acceptanceCriteria.length > 0 && (
                                      <div className="mt-2">
                                        <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                                          Acceptance Criteria
                                        </p>

                                        <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-slate-500 dark:text-slate-400">
                                          {task.acceptanceCriteria.map(
                                            (
                                              criterion: string,
                                              criterionIndex: number
                                            ) => (
                                              <li key={criterionIndex}>
                                                {criterion}
                                              </li>
                                            )
                                          )}
                                        </ul>
                                      </div>
                                    )}
                                </article>
                              )
                            )}
                        </div>
                      </article>
                    );
                  }
                )}
              </div>
            )}

            {!isMultiTicketAutomation && (
              <>
                {result.ticketId && (
                  <p className="text-sm">
                    Selected Ticket ID:{" "}
                    <strong>{result.ticketId}</strong>
                  </p>
                )}
              </>
            )}

            {pendingPlanId && (
              <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-700">
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Review all generated plans before approving. Ticket
                  creation will start only after your approval.
                </p>

                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => handleTicketAction(true)}
                    disabled={actionLoading}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {actionLoading
                      ? "Processing..."
                      : "Approve & Create Tickets"}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleTicketAction(false)}
                    disabled={actionLoading}
                    className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    Reject Plan
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

      {decision?.intent === "workspace" && result && (
        <section className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-700">
          <h3 className="text-lg font-semibold">
            Workspace Analysis
          </h3>

          <p className="whitespace-pre-wrap text-sm">
            {workspaceAnalysis ||
              result.message ||
              "Workspace inspection completed."}
          </p>

          {Array.isArray(result.inspectedFiles) && (
            <div>
              <h4 className="mb-2 text-sm font-semibold">
                Inspected Files
              </h4>

              <ul className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-200">
                {result.inspectedFiles.map(
                  (file: string, index: number) => (
                    <li key={index}>{file}</li>
                  )
                )}
              </ul>
            </div>
          )}
        </section>
      )}

      {decision?.intent === "code_proposal" && result && (
        <section className="space-y-4 rounded-lg border border-slate-200 p-4 dark:border-slate-700">
          <h3 className="text-lg font-semibold">
            Code Change Proposal
          </h3>

          <p className="text-sm">{result.summary}</p>

          {Array.isArray(result.changes) &&
            result.changes.map(
              (change: CodeChange, index: number) => (
                <article
                  key={index}
                  className="space-y-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800"
                >
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="break-all font-mono text-sm font-semibold">
                      {change.filePath}
                    </span>

                    <span className="rounded bg-indigo-100 px-2 py-1 text-xs font-bold uppercase text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                      {change.operation}
                    </span>
                  </div>

                  <p className="text-xs text-slate-500">
                    {change.reason}
                  </p>

                  <details>
                    <summary className="cursor-pointer text-sm font-semibold text-indigo-600 dark:text-indigo-400">
                      View Proposed Code
                    </summary>

                    <pre className="mt-2 max-h-96 overflow-auto rounded bg-slate-950 p-3 text-xs text-slate-100">
                      <code>{change.proposedContent}</code>
                    </pre>
                  </details>
                </article>
              )
            )}

          {pendingProposalId && (
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => handleCodeAction(true)}
                disabled={actionLoading}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {actionLoading
                  ? "Applying..."
                  : "Approve & Apply Code"}
              </button>

              <button
                type="button"
                onClick={() => handleCodeAction(false)}
                disabled={actionLoading}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                Reject Proposal
              </button>
            </div>
          )}
        </section>
      )}

      {decision?.intent === "clarification" && result && (
        <section className="rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30">
          <h3 className="font-semibold">
            Clarification Needed
          </h3>

          <p className="mt-2 whitespace-pre-wrap text-sm">
            {result.message || JSON.stringify(result, null, 2)}
          </p>
        </section>
      )}

      {totalCreated !== null && (
        <section className="space-y-4 rounded-xl border border-emerald-200 bg-white p-5 dark:border-emerald-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold text-emerald-700 dark:text-emerald-400">
                Ticket Execution Results
              </h3>

              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Approved subtasks have been submitted successfully.
              </p>
            </div>

            <span className="rounded-full bg-emerald-100 px-3 py-1 text-sm font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              {totalCreated} Created
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {createdTickets.map((ticket: CreatedTicket, index: number) => (
              <article
                key={ticket.id || index}
                className="rounded-lg border border-slate-200 p-4 transition hover:shadow-md dark:border-slate-700"
              >
                {ticket.parentTicketId && (
                  <p className="mb-2 text-xs font-medium text-indigo-600 dark:text-indigo-400">
                    Created from: {ticket.parentTicketId}
                  </p>
                )}

                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                      {ticket.id || "Ticket ID unavailable"}
                    </p>

                    <h4 className="mt-2 font-semibold text-slate-900 dark:text-slate-100">
                      {ticket.title || "Untitled ticket"}
                    </h4>
                  </div>

                  <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                    Created
                  </span>
                </div>

                {ticket.description && (
                  <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">
                    {ticket.description}
                  </p>
                )}

                <div className="mt-4 flex flex-wrap gap-2">
                  {ticket.priority && (
                    <span className="rounded bg-indigo-50 px-2 py-1 text-xs font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                      Priority: {ticket.priority}
                    </span>
                  )}

                  {ticket.status && (
                    <span className="rounded bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      Status: {ticket.status}
                    </span>
                  )}
                </div>
              </article>
            ))}
          </div>

          {createdTickets.length === 0 && totalCreated > 0 && (
            <p className="text-sm text-amber-600 dark:text-amber-400">
              The API reported successful creation, but ticket details
              were not returned in the expected format.
            </p>
          )}
        </section>
      )}

      {(createdFiles.length > 0 ||
        modifiedFiles.length > 0) && (
        <section className="space-y-3 rounded-lg border border-emerald-200 p-4 dark:border-emerald-800">
          <h3 className="font-semibold text-emerald-700 dark:text-emerald-400">
            Applied Code Results
          </h3>

          {createdFiles.length > 0 && (
            <div>
              <h4 className="text-sm font-semibold">
                Created Files
              </h4>

              <ul className="list-disc break-all pl-5 text-sm">
                {createdFiles.map((file, index) => (
                  <li key={index}>{file}</li>
                ))}
              </ul>
            </div>
          )}

          {modifiedFiles.length > 0 && (
            <div>
              <h4 className="text-sm font-semibold">
                Modified Files
              </h4>

              <ul className="list-disc break-all pl-5 text-sm">
                {modifiedFiles.map((file, index) => (
                  <li key={index}>{file}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </section>
  );
}