// ClickUp wire types and helpers shared by the bridge and the browser. The
// access token never appears here: the browser can send one, but the bridge
// only ever reports where the token came from.

/** Where a value came from: the environment wins over the settings file. */
export type ClickUpValueSource = "env" | "settings" | null;

export type ClickUpAuthState = "not_configured" | "authenticated" | "error";

/** What the browser may see of the ClickUp integration. Never carries tokens. */
export type ClickUpConfigView = {
  enabled: boolean;
  token: { source: ClickUpValueSource };
  sprint: {
    list_id: string | null;
    source: ClickUpValueSource;
    /** Name of the sprint list, cached from the last successful read. */
    name: string | null;
  };
  auth: {
    state: ClickUpAuthState;
    checked_at?: string;
    account?: string;
    user_id?: string;
    error?: string;
  };
};

export type ClickUpConfigUpdate = {
  enabled?: boolean;
  /** A sprint list ID or ClickUp URL; null or "" clears the saved sprint. */
  sprint?: string | null;
  /** A personal or OAuth access token; null or "" clears the saved token. */
  token?: string | null;
};

export type ClickUpStatusType = "open" | "custom" | "closed" | "done";

export type ClickUpTask = {
  id: string;
  custom_id: string | null;
  name: string;
  description: string;
  status: string;
  status_type: ClickUpStatusType;
  status_color: string | null;
  priority: string | null;
  assignees: { id: string; name: string; initials: string }[];
  tags: string[];
  points: number | null;
  updated_at: string;
  due_at: string | null;
  url: string;
  parent: string | null;
};

export type ClickUpSprint = {
  id: string;
  name: string;
  start_at: string | null;
  due_at: string | null;
  folder: string | null;
  space: string | null;
  /** Known once a task reveals the workspace (team) ID. */
  url: string | null;
};

export type ClickUpSprintTasks = {
  sprint: ClickUpSprint;
  tasks: ClickUpTask[];
  /** True when the sprint has more tasks than one fetch returns. */
  truncated: boolean;
};

/** A sprint a new task can be added to. */
export type ClickUpSprintOption = Pick<
  ClickUpSprint,
  "id" | "name" | "start_at" | "due_at"
>;

export type ClickUpSprintOptions = {
  sprints: ClickUpSprintOption[];
  /** The sprint chosen in the ClickUp settings. */
  current_id: string;
};

export const CLICKUP_TOKEN_ENV = "ROAMGATE_CLICKUP_TOKEN";
export const CLICKUP_SPRINT_ENV = "ROAMGATE_CLICKUP_SPRINT";
/** The list new ClickUp tasks are created in; `ROAMGATE_CLICKUP_BACKLOG` wins. */
export const DEFAULT_CLICKUP_BACKLOG_LIST = "900601046558";
export const CLICKUP_NEW_TASK_STATUS = "backlog";

const LIST_ID_RE = /^[A-Za-z0-9]{1,64}$/;

/**
 * Accepts a sprint list ID or a ClickUp URL that names a list, and returns
 * the list ID; null for anything else. URLs look like
 * `https://app.clickup.com/<team>/v/li/<list>` or, for a list view,
 * `https://app.clickup.com/<team>/v/l/6-<list>-1`.
 */
export function normalizeClickUpListId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  if (LIST_ID_RE.test(text)) return text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !/(^|\.)clickup\.com$/i.test(url.hostname))
    return null;
  const parts = url.pathname.split("/").filter(Boolean);
  for (let index = 0; index < parts.length - 1; index++) {
    const next = parts[index + 1];
    if (parts[index] === "li" && LIST_ID_RE.test(next)) return next;
    if (parts[index] === "l") {
      const view = /^\d+-([A-Za-z0-9]+)-\d+$/.exec(next);
      if (view) return view[1];
    }
  }
  return null;
}

/** Closed and done statuses count as finished work. */
/** "Ada Lovelace" -> "AL", for assignee avatars. */
export function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

export function clickUpTaskDone(task: Pick<ClickUpTask, "status_type">) {
  return task.status_type === "closed" || task.status_type === "done";
}

/** The reference shown for a task: its custom ID when the space has them. */
export function clickUpTaskRef(task: Pick<ClickUpTask, "id" | "custom_id">) {
  return task.custom_id || `#${task.id}`;
}

/**
 * RPC errors carry only a message, so auth failures use a fixed prefix the
 * browser can recognise to offer a link to the ClickUp settings.
 */
export const CLICKUP_AUTH_ERROR_PREFIX = "ClickUp sign-in required";

export function isClickUpAuthError(message: string | null | undefined) {
  return !!message && message.startsWith(CLICKUP_AUTH_ERROR_PREFIX);
}
