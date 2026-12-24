// Agent tasks: work items that can be handed to a coding agent. Not to be
// confused with Ranger's scheduled tasks (server/src/assistant/tasks.ts).

import type { ClickUpStatusType } from "./clickup";

export const AGENT_TASK_STATUSES = [
  "queued",
  "running",
  "needs_review",
  "done",
] as const;
export type AgentTaskStatus = (typeof AGENT_TASK_STATUSES)[number];

export const AGENT_TASK_STATUS_LABELS: Record<AgentTaskStatus, string> = {
  queued: "Queued",
  running: "Running",
  needs_review: "Needs review",
  done: "Done",
};

export type AgentTaskSession = {
  tab_id: string;
  pane_id: string;
  terminal_id: string;
};

/** The linked ClickUp task as last read; its status is read-only here. */
export type AgentTaskClickUp = {
  id: string;
  custom_id: string | null;
  url: string;
  status: string;
  status_type: ClickUpStatusType;
  status_color: string | null;
};

/**
 * One decision the orchestrator is waiting for. The orchestrator writes these
 * and applies the answers; the bridge only stores them.
 */
export type AgentRunQuestion = {
  id: string;
  /** The run file the answer goes into, such as `task.md`. */
  file: string;
  question: string;
  proposed: string | null;
  /** An invitation to add a decision rather than something that blocks. */
  optional: boolean;
};

/**
 * A sign-off the orchestrator is waiting for, such as a task's acceptance
 * criteria. Its ID changes with the text, so it covers only what was shown.
 */
export type AgentRunApproval = { id: string; file: string };

export type AgentRunFile = { path: string; content: string };

/** What `bridge.tasks.review_get` returns for the Review dialog. */
export type AgentTaskReview = {
  why: string | null;
  questions: AgentRunQuestion[];
  /** Saved answers the orchestrator has not picked up yet, by question ID. */
  answers: Record<string, string>;
  /** Set when the questions can be approved as they are instead. */
  approval: { id: string; approved: boolean } | null;
  files: AgentRunFile[];
  updated_at: string;
};

export type AgentTask = {
  id: string;
  title: string;
  description: string;
  /** Optional extra instructions, passed after the task ID on start. */
  prompt: string;
  clickup: AgentTaskClickUp | null;
  /** Set while the orchestrator is stopped with decisions a human can make. */
  review: { questions: number; answered: number; approval: boolean } | null;
  status: AgentTaskStatus;
  connection_id: string | null;
  workspace_id: string | null;
  agent: string | null;
  session: AgentTaskSession | null;
  started_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export type AgentTaskSnapshot = { revision: number; tasks: AgentTask[] };

export const AGENT_TASK_FILTERS = ["queued", "running", "done"] as const;
export type AgentTaskFilter = (typeof AGENT_TASK_FILTERS)[number];

/** A task waiting for review is still in progress, so it counts as running. */
export function agentTaskFilterOf(
  task: Pick<AgentTask, "status">,
): AgentTaskFilter {
  return task.status === "needs_review" ? "running" : task.status;
}

/** No filter selected shows every task. */
export function agentTaskMatchesFilters(
  task: Pick<AgentTask, "status">,
  filters: readonly AgentTaskFilter[],
): boolean {
  return filters.length === 0 || filters.includes(agentTaskFilterOf(task));
}

export function agentTaskFilterCounts(
  tasks: readonly Pick<AgentTask, "status">[],
): Record<AgentTaskFilter, number> {
  const counts = { queued: 0, running: 0, done: 0 };
  for (const task of tasks) counts[agentTaskFilterOf(task)]++;
  return counts;
}

type ClickUpGate = Pick<AgentTaskClickUp, "status" | "status_type"> | null;

function statusName(clickup: NonNullable<ClickUpGate>): string {
  return clickup.status.trim().toLowerCase();
}

/**
 * Why ClickUp does not allow a start yet; null when it does. The status name
 * decides: ClickUp's "open" status type is the first column (backlog).
 */
export function clickUpStartBlock(clickup: ClickUpGate): string | null {
  if (!clickup) return "Create a ClickUp task for this task before starting it.";
  return statusName(clickup) === "open"
    ? null
    : `The ClickUp task must be Open to start (it is ${clickup.status || "unknown"}).`;
}

/** Why ClickUp does not allow marking done yet; null once it is in review. */
export function clickUpDoneBlock(clickup: ClickUpGate): string | null {
  if (!clickup) return "This task has no ClickUp task that is in review.";
  // Statuses after review count too, so a task QA already picked up can close.
  return ["in review", "ready for qa"].includes(statusName(clickup)) ||
    clickup.status_type === "done" ||
    clickup.status_type === "closed"
    ? null
    : `The ClickUp task must be In review to mark this done (it is ${clickup.status || "unknown"}).`;
}

/** The top bar badge: work that is waiting on, or held by, an agent. */
export function activeAgentTaskCount(
  tasks: readonly Pick<AgentTask, "status">[],
): number {
  return tasks.filter(
    (task) =>
      task.status === "queued" ||
      task.status === "running" ||
      task.status === "needs_review",
  ).length;
}

export function isAgentTaskSnapshot(value: unknown): value is AgentTaskSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Partial<AgentTaskSnapshot>;
  return (
    typeof snapshot.revision === "number" &&
    Array.isArray(snapshot.tasks) &&
    snapshot.tasks.every(
      (task) =>
        task &&
        typeof task === "object" &&
        typeof (task as AgentTask).id === "string" &&
        AGENT_TASK_STATUSES.includes((task as AgentTask).status),
    )
  );
}
