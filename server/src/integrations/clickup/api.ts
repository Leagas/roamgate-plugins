import {
  CLICKUP_AUTH_ERROR_PREFIX,
  initialsFor,
  type ClickUpSprint,
  type ClickUpSprintOption,
  type ClickUpStatusType,
  type ClickUpTask,
} from "../../../../shared/clickup";

export const CLICKUP_API_BASE = "https://api.clickup.com/api/v2";
/** ClickUp returns at most 100 tasks per page. */
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const REQUEST_TIMEOUT_MS = 20_000;
const DESCRIPTION_LIMIT = 20_000;

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export class ClickUpError extends Error {
  constructor(
    message: string,
    readonly code:
      | "clickup_auth_required"
      | "clickup_not_configured"
      | "clickup_not_found"
      | "clickup_rate_limited"
      | "clickup_request_failed",
  ) {
    super(message);
    this.name = "ClickUpError";
  }
}

export function clickUpAuthError(detail?: string): ClickUpError {
  return new ClickUpError(
    `${CLICKUP_AUTH_ERROR_PREFIX}: ${detail || "the access token was rejected. Check it in Configuration › Integrations › ClickUp."}`,
    "clickup_auth_required",
  );
}

export type ClickUpUser = { id: string; name: string };

export type ClickUpApi = {
  user(): Promise<ClickUpUser>;
  sprint(listId: string): Promise<Omit<ClickUpSprint, "url">>;
  /** The lists in the same folder as this sprint, newest first. */
  siblingSprints(listId: string): Promise<ClickUpSprintOption[]>;
  task(taskId: string): Promise<ClickUpTask>;
  createTask(
    listId: string,
    input: { name: string; description: string; status: string },
  ): Promise<ClickUpTask>;
  /** Adds a task to another list and keeps it in its own. */
  addTaskToList(listId: string, taskId: string): Promise<void>;
  /** Every task in the list, up to MAX_PAGES pages. */
  tasks(
    listId: string,
    options: { includeClosed: boolean },
  ): Promise<{
    tasks: ClickUpTask[];
    truncated: boolean;
    teamId: string | null;
  }>;
};

type Json = Record<string, unknown>;

function str(value: unknown): string {
  return typeof value === "string"
    ? value
    : typeof value === "number"
      ? String(value)
      : "";
}

function obj(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : {};
}

/** ClickUp sends dates as millisecond strings. */
function isoFromMillis(value: unknown): string | null {
  const millis = Number(str(value));
  return str(value) && Number.isFinite(millis) && millis > 0
    ? new Date(millis).toISOString()
    : null;
}

const STATUS_TYPES = new Set<ClickUpStatusType>([
  "open",
  "custom",
  "closed",
  "done",
]);

export function parseClickUpTask(raw: unknown): ClickUpTask | null {
  const task = obj(raw);
  const id = str(task.id);
  if (!id) return null;
  const status = obj(task.status);
  const statusType = str(status.type) as ClickUpStatusType;
  const priority = obj(task.priority);
  const points = Number(task.points);
  return {
    id,
    custom_id: str(task.custom_id) || null,
    name: str(task.name) || "(untitled)",
    description: (
      str(task.markdown_description) ||
      str(task.text_content) ||
      str(task.description)
    ).slice(0, DESCRIPTION_LIMIT),
    status: str(status.status),
    status_type: STATUS_TYPES.has(statusType) ? statusType : "custom",
    status_color: str(status.color) || null,
    priority: str(priority.priority) || null,
    assignees: (Array.isArray(task.assignees) ? task.assignees : []).map(
      (entry) => {
        const user = obj(entry);
        const name = str(user.username) || str(user.email) || "Unknown";
        return {
          id: str(user.id),
          name,
          initials: str(user.initials) || initialsFor(name),
        };
      },
    ),
    tags: (Array.isArray(task.tags) ? task.tags : [])
      .map((tag) => str(obj(tag).name))
      .filter(Boolean),
    points: task.points != null && Number.isFinite(points) ? points : null,
    updated_at: isoFromMillis(task.date_updated) ?? "",
    due_at: isoFromMillis(task.due_date),
    url: str(task.url),
    parent: str(task.parent) || null,
  };
}

async function errorDetail(response: Response): Promise<string> {
  try {
    const body = obj(await response.json());
    return str(body.err) || str(body.error) || response.statusText;
  } catch {
    return response.statusText;
  }
}

/** REST v2 client. The token goes in `Authorization` as ClickUp expects. */
export function createClickUpApi(options: {
  fetch: FetchLike;
  token: () => string;
  baseUrl?: string;
}): ClickUpApi {
  const base = options.baseUrl ?? CLICKUP_API_BASE;

  async function request(
    path: string,
    { body, missing }: { body?: Json; missing?: string } = {},
  ): Promise<Json> {
    let response: Response;
    try {
      response = await options.fetch(`${base}${path}`, {
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
        headers: {
          Authorization: options.token(),
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new ClickUpError(
        `Could not reach ClickUp: ${(error as Error).message}`,
        "clickup_request_failed",
      );
    }
    if (response.status === 401)
      throw clickUpAuthError(await errorDetail(response));
    if (response.status === 404)
      throw new ClickUpError(
        missing ??
          "ClickUp could not find that sprint list. Check the sprint list ID.",
        "clickup_not_found",
      );
    if (response.status === 429)
      throw new ClickUpError(
        "ClickUp's rate limit was reached. Try again in a minute.",
        "clickup_rate_limited",
      );
    if (!response.ok)
      throw new ClickUpError(
        `ClickUp request failed (${response.status}): ${await errorDetail(response)}`,
        "clickup_request_failed",
      );
    return obj(await response.json());
  }

  const get = (path: string, missing?: string) => request(path, { missing });

  function parsedTask(raw: Json): ClickUpTask {
    const task = parseClickUpTask(raw);
    if (!task)
      throw new ClickUpError(
        "ClickUp returned an unexpected task.",
        "clickup_request_failed",
      );
    return task;
  }

  function sprintOption(list: Json): ClickUpSprintOption {
    return {
      id: str(list.id),
      name: str(list.name) || str(list.id),
      start_at: isoFromMillis(list.start_date),
      due_at: isoFromMillis(list.due_date),
    };
  }

  return {
    async user() {
      const user = obj((await get("/user")).user);
      return {
        id: str(user.id),
        name: str(user.username) || str(user.email),
      };
    },
    async sprint(listId) {
      const list = await get(`/list/${encodeURIComponent(listId)}`);
      return {
        id: str(list.id) || listId,
        name: str(list.name) || listId,
        start_at: isoFromMillis(list.start_date),
        due_at: isoFromMillis(list.due_date),
        folder: str(obj(list.folder).name) || null,
        space: str(obj(list.space).name) || null,
      };
    },
    async siblingSprints(listId) {
      const list = await get(`/list/${encodeURIComponent(listId)}`);
      const folder = obj(list.folder);
      const folderId = str(folder.id);
      // A list outside any folder reports a hidden one that cannot be listed.
      const lists =
        folderId && folder.hidden !== true
          ? (
              await get(
                `/folder/${encodeURIComponent(folderId)}/list?archived=false`,
              )
            ).lists
          : [list];
      return (Array.isArray(lists) ? lists : [])
        .map((entry) => sprintOption(obj(entry)))
        .filter((entry) => entry.id)
        .sort(
          (a, b) =>
            (b.start_at ?? "").localeCompare(a.start_at ?? "") ||
            b.name.localeCompare(a.name, undefined, { numeric: true }),
        );
    },
    async task(taskId) {
      return parsedTask(
        await get(
          `/task/${encodeURIComponent(taskId)}?include_markdown_description=true`,
          "That ClickUp task no longer exists.",
        ),
      );
    },
    async createTask(listId, { name, description, status }) {
      return parsedTask(
        await request(`/list/${encodeURIComponent(listId)}/task`, {
          body: { name, markdown_content: description, status },
          missing:
            "ClickUp could not find the backlog list. Check ROAMGATE_CLICKUP_BACKLOG.",
        }),
      );
    },
    async addTaskToList(listId, taskId) {
      await request(
        `/list/${encodeURIComponent(listId)}/task/${encodeURIComponent(taskId)}`,
        { body: {}, missing: "ClickUp could not find that sprint." },
      );
    },
    async tasks(listId, { includeClosed }) {
      const tasks: ClickUpTask[] = [];
      let teamId: string | null = null;
      for (let page = 0; page < MAX_PAGES; page++) {
        const query = new URLSearchParams({
          page: String(page),
          subtasks: "true",
          // Sprint tasks usually live in another list (the backlog) and are
          // only added to the sprint; ClickUp leaves those out by default.
          include_timl: "true",
          include_closed: includeClosed ? "true" : "false",
          order_by: "updated",
        });
        const body = await get(
          `/list/${encodeURIComponent(listId)}/task?${query}`,
        );
        const rows = Array.isArray(body.tasks) ? body.tasks : [];
        for (const row of rows) {
          teamId ??= str(obj(row).team_id) || null;
          const task = parseClickUpTask(row);
          if (task) tasks.push(task);
        }
        const lastPage =
          typeof body.last_page === "boolean"
            ? body.last_page
            : rows.length < PAGE_SIZE;
        if (lastPage || rows.length === 0)
          return { tasks, truncated: false, teamId };
      }
      return { tasks, truncated: true, teamId };
    },
  };
}
