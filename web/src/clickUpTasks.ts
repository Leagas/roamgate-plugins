import { clickUpTaskRef, type ClickUpTask } from "../../shared/clickup";

// Filtering happens in the browser: the bridge returns the whole sprint, and
// ClickUp's list endpoint has no text search.

export type ClickUpAssigneeFilter = "me" | "unassigned" | "any";
export type ClickUpSortField = "updated" | "priority" | "status";

export type ClickUpFilters = {
  text?: string;
  statuses?: string[];
  assignee?: ClickUpAssigneeFilter;
  sort?: ClickUpSortField;
};

const PRIORITY_ORDER: Record<string, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};
const STATUS_TYPE_ORDER: Record<ClickUpTask["status_type"], number> = {
  open: 0,
  custom: 1,
  done: 2,
  closed: 3,
};

function matchesText(task: ClickUpTask, text: string): boolean {
  const needle = text.toLowerCase();
  return [task.name, task.id, task.custom_id ?? "", ...task.tags].some(
    (value) => value.toLowerCase().includes(needle),
  );
}

export function filterClickUpTasks(
  tasks: readonly ClickUpTask[],
  filters: ClickUpFilters,
  userId: string | null | undefined,
): ClickUpTask[] {
  const text = filters.text?.trim() ?? "";
  const statuses = new Set(
    (filters.statuses ?? []).map((status) => status.toLowerCase()),
  );
  const result = tasks.filter((task) => {
    if (text && !matchesText(task, text.replace(/^#/, ""))) return false;
    if (statuses.size && !statuses.has(task.status.toLowerCase())) return false;
    if (filters.assignee === "unassigned" && task.assignees.length)
      return false;
    if (
      filters.assignee === "me" &&
      !(userId && task.assignees.some((person) => person.id === userId))
    )
      return false;
    return true;
  });
  const sort = filters.sort ?? "updated";
  const byUpdated = (a: ClickUpTask, b: ClickUpTask) =>
    b.updated_at.localeCompare(a.updated_at);
  return result.sort((a, b) => {
    if (sort === "priority") {
      const rank = (task: ClickUpTask) =>
        PRIORITY_ORDER[task.priority ?? ""] ?? 4;
      return rank(a) - rank(b) || byUpdated(a, b);
    }
    if (sort === "status")
      return (
        STATUS_TYPE_ORDER[a.status_type] - STATUS_TYPE_ORDER[b.status_type] ||
        a.status.localeCompare(b.status) ||
        byUpdated(a, b)
      );
    return byUpdated(a, b);
  });
}

/** Statuses in the order they first appear, for the status filter. */
export function clickUpStatuses(tasks: readonly ClickUpTask[]): string[] {
  return [...new Set(tasks.map((task) => task.status).filter(Boolean))];
}

/** The prompt a new task starts with. */
export function defaultClickUpPrompt(task: ClickUpTask): string {
  return [
    `Work on ClickUp task ${clickUpTaskRef(task)}: ${task.name}.`,
    task.url ? `Task: ${task.url}` : "",
    task.description,
  ]
    .filter(Boolean)
    .join("\n\n");
}
