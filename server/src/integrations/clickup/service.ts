import {
  CLICKUP_NEW_TASK_STATUS,
  DEFAULT_CLICKUP_BACKLOG_LIST,
  normalizeClickUpListId,
  type ClickUpConfigUpdate,
  type ClickUpConfigView,
  type ClickUpSprintOptions,
  type ClickUpSprintTasks,
  type ClickUpTask,
} from "../../../../shared/clickup";
import { roamgateEnv } from "../../config/environment";
import {
  ClickUpError,
  createClickUpApi,
  type ClickUpApi,
  type FetchLike,
} from "./api";
import type { ClickUpCredentialStore } from "./credentials";
import {
  clickUpConfigView,
  defaultClickUpSettings,
  tokenFingerprint,
  validateClickUpToken,
  withoutAuthResult,
  type ClickUpResolved,
  type ClickUpSettings,
} from "./settings";

export type ClickUpServiceOptions = {
  readSettings(): Promise<ClickUpSettings | undefined>;
  /** Persists the result of `update`; `undefined` removes the integration. */
  updateSettings(
    update: (
      current: ClickUpSettings | undefined,
    ) => ClickUpSettings | undefined,
  ): Promise<ClickUpSettings | undefined>;
  credentials: ClickUpCredentialStore;
  fetch: FetchLike;
  /** Read on every call so tests can vary it; defaults to `process.env`. */
  env?: Record<string, string | undefined>;
  now?: () => number;
  /** Test seam: replaces the REST client. */
  api?: ClickUpApi;
};

function notConfigured(what: "token" | "sprint"): ClickUpError {
  return new ClickUpError(
    what === "token"
      ? "ClickUp is not configured. Add an access token in Configuration › Integrations › ClickUp or set ROAMGATE_CLICKUP_TOKEN."
      : "Choose a ClickUp sprint in Configuration › Integrations › ClickUp or set ROAMGATE_CLICKUP_SPRINT.",
    "clickup_not_configured",
  );
}

/** A blank environment variable counts as unset. */
function envValue(
  env: Record<string, string | undefined>,
  suffix: string,
): string | undefined {
  return roamgateEnv(suffix, env)?.trim() || undefined;
}

export function createClickUpService(options: ClickUpServiceOptions) {
  const now = options.now ?? Date.now;
  const env = () => options.env ?? process.env;

  /** The environment wins over values saved from the browser. */
  function resolve(settings: ClickUpSettings | undefined): ClickUpResolved {
    const envToken = envValue(env(), "CLICKUP_TOKEN");
    const envSprint = envValue(env(), "CLICKUP_SPRINT");
    const savedToken = envToken
      ? null
      : options.credentials.read()?.access_token;
    const sprintFromEnv = envSprint ? normalizeClickUpListId(envSprint) : null;
    return {
      token: envToken ?? savedToken ?? null,
      tokenSource: envToken ? "env" : savedToken ? "settings" : null,
      // An invalid environment sprint still blocks the saved one, so the
      // misconfiguration is visible rather than silently ignored.
      listId: envSprint ? sprintFromEnv : (settings?.sprint_list_id ?? null),
      sprintSource: envSprint
        ? "env"
        : settings?.sprint_list_id
          ? "settings"
          : null,
    };
  }

  function client(token: string): ClickUpApi {
    return (
      options.api ??
      createClickUpApi({ fetch: options.fetch, token: () => token })
    );
  }

  async function view(): Promise<ClickUpConfigView> {
    const settings = await options.readSettings();
    return clickUpConfigView(settings, resolve(settings));
  }

  async function record(patch: Partial<ClickUpSettings>) {
    await options
      .updateSettings((current) => ({
        ...(current ?? defaultClickUpSettings()),
        ...patch,
      }))
      .catch(() => undefined);
  }

  /** Runs a call and records whether the token worked. */
  async function withToken<T>(
    operation: (api: ClickUpApi, token: string) => Promise<T>,
  ): Promise<T> {
    const settings = await options.readSettings();
    const { token } = resolve(settings);
    if (!token) throw notConfigured("token");
    try {
      return await operation(client(token), token);
    } catch (error) {
      if (
        error instanceof ClickUpError &&
        error.code === "clickup_auth_required"
      )
        await record({
          auth_fingerprint: tokenFingerprint(token),
          auth_checked_at: new Date(now()).toISOString(),
          auth_error: error.message.slice(0, 1000),
        });
      throw error;
    }
  }

  async function testConnection(): Promise<ClickUpConfigView> {
    const settings = await options.readSettings();
    const { token, listId } = resolve(settings);
    if (!token) throw notConfigured("token");
    const fingerprint = tokenFingerprint(token);
    try {
      const api = client(token);
      const user = await api.user();
      const sprint = listId ? await api.sprint(listId) : null;
      await record({
        auth_fingerprint: fingerprint,
        auth_checked_at: new Date(now()).toISOString(),
        auth_account: user.name || undefined,
        auth_user_id: user.id || undefined,
        auth_error: undefined,
        ...(sprint
          ? {
              sprint_name: sprint.name,
              sprint_name_list_id: listId ?? undefined,
            }
          : {}),
      });
    } catch (error) {
      const message = ((error as Error).message || "Connection failed").slice(
        0,
        1000,
      );
      // A wrong sprint is not a bad token: report it without failing auth.
      if (error instanceof ClickUpError && error.code === "clickup_not_found") {
        await record({
          auth_fingerprint: fingerprint,
          auth_checked_at: new Date(now()).toISOString(),
          auth_error: undefined,
        });
        throw error;
      }
      await record({
        auth_fingerprint: fingerprint,
        auth_checked_at: new Date(now()).toISOString(),
        auth_error: message,
      });
    }
    return view();
  }

  function requireSprint(settings: ClickUpSettings | undefined): string {
    const { listId, sprintSource } = resolve(settings);
    if (listId) return listId;
    if (sprintSource === "env")
      throw new ClickUpError(
        "ROAMGATE_CLICKUP_SPRINT is not a ClickUp list ID or list URL.",
        "clickup_not_configured",
      );
    throw notConfigured("sprint");
  }

  async function sprints(): Promise<ClickUpSprintOptions> {
    const listId = requireSprint(await options.readSettings());
    return {
      sprints: await withToken((api) => api.siblingSprints(listId)),
      current_id: listId,
    };
  }

  async function task(id: unknown): Promise<ClickUpTask> {
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id))
      throw new Error("Invalid ClickUp task.");
    return withToken((api) => api.task(id));
  }

  /**
   * Creates a backlog task and optionally adds it to a sprint. A failed
   * sprint step returns a warning: the task exists, so it must not be retried.
   */
  async function createTask(input: {
    name: string;
    description: string;
    sprintId?: string | null;
  }): Promise<{ task: ClickUpTask; warning: string | null }> {
    const configured = envValue(env(), "CLICKUP_BACKLOG");
    const backlog = normalizeClickUpListId(
      configured ?? DEFAULT_CLICKUP_BACKLOG_LIST,
    );
    if (!backlog)
      throw new ClickUpError(
        "ROAMGATE_CLICKUP_BACKLOG is not a ClickUp list ID or list URL.",
        "clickup_not_configured",
      );
    const sprintId = input.sprintId
      ? normalizeClickUpListId(input.sprintId)
      : null;
    if (input.sprintId && !sprintId) throw new Error("Invalid sprint.");
    return withToken(async (api) => {
      const created = await api.createTask(backlog, {
        name: input.name,
        description: input.description,
        status: CLICKUP_NEW_TASK_STATUS,
      });
      if (!sprintId) return { task: created, warning: null };
      try {
        await api.addTaskToList(sprintId, created.id);
        return { task: created, warning: null };
      } catch (error) {
        return {
          task: created,
          warning: `Created in ClickUp but not added to the sprint: ${(error as Error).message}`,
        };
      }
    });
  }

  async function sprintTasks(params: {
    include_closed?: unknown;
  }): Promise<ClickUpSprintTasks> {
    const settings = await options.readSettings();
    const listId = requireSprint(settings);
    return withToken(async (api, token) => {
      const fingerprint = tokenFingerprint(token);
      // The panel's "Assignee: Me" needs the account, which an environment
      // token has not reported until something checks it.
      const needsUser =
        settings?.auth_fingerprint !== fingerprint || !settings?.auth_user_id;
      const [sprint, result, user] = await Promise.all([
        api.sprint(listId),
        api.tasks(listId, { includeClosed: params.include_closed === true }),
        needsUser ? api.user() : null,
      ]);
      if (
        user ||
        settings?.sprint_name !== sprint.name ||
        settings?.sprint_name_list_id !== listId
      )
        await record({
          sprint_name: sprint.name,
          sprint_name_list_id: listId,
          ...(user
            ? {
                auth_fingerprint: fingerprint,
                auth_checked_at: new Date(now()).toISOString(),
                auth_account: user.name || undefined,
                auth_user_id: user.id || undefined,
                auth_error: undefined,
              }
            : {}),
        });
      return {
        sprint: {
          ...sprint,
          url: result.teamId
            ? `https://app.clickup.com/${encodeURIComponent(result.teamId)}/v/li/${encodeURIComponent(listId)}`
            : null,
        },
        tasks: result.tasks,
        truncated: result.truncated,
      };
    });
  }

  function applyUpdate(
    current: ClickUpSettings,
    update: ClickUpConfigUpdate,
  ): ClickUpSettings {
    let next: ClickUpSettings = { ...current };
    if (update.enabled !== undefined) next.enabled = update.enabled === true;
    if (update.sprint !== undefined) {
      if (envValue(env(), "CLICKUP_SPRINT"))
        throw new Error(
          "The sprint is set by ROAMGATE_CLICKUP_SPRINT. Change or unset it on the server.",
        );
      if (update.sprint === null || update.sprint.trim() === "") {
        next.sprint_list_id = undefined;
      } else {
        const listId = normalizeClickUpListId(update.sprint);
        if (!listId)
          throw new Error(
            "Enter a sprint list ID, or paste the sprint's ClickUp URL.",
          );
        next.sprint_list_id = listId;
      }
    }
    if (update.token !== undefined) {
      if (envValue(env(), "CLICKUP_TOKEN"))
        throw new Error(
          "The token is set by ROAMGATE_CLICKUP_TOKEN. Change or unset it on the server.",
        );
      // A new token needs its own check.
      next = withoutAuthResult(next);
    }
    return next;
  }

  async function handle(
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    switch (method) {
      case "bridge.clickup.config.get":
        return view();
      case "bridge.clickup.config.update": {
        const update = params as ClickUpConfigUpdate;
        // Validate everything before saving anything.
        const token =
          update.token === undefined ||
          update.token === null ||
          update.token === ""
            ? null
            : validateClickUpToken(update.token);
        await options.updateSettings((current) =>
          applyUpdate(current ?? defaultClickUpSettings(), update),
        );
        if (update.token !== undefined) {
          if (token)
            options.credentials.write({ version: 1, access_token: token });
          else options.credentials.remove();
        }
        return view();
      }
      case "bridge.clickup.config.remove":
        options.credentials.remove();
        await options.updateSettings(() => undefined);
        return view();
      case "bridge.clickup.test":
        return testConnection();
      case "bridge.clickup.tasks":
        return sprintTasks(params);
      case "bridge.clickup.sprints":
        return sprints();
      case "bridge.clickup.task":
        return task(params.id);
      default:
        throw new Error(`unknown ClickUp method: ${method}`);
    }
  }

  return { handle, view, task, createTask };
}
export type ClickUpService = ReturnType<typeof createClickUpService>;
