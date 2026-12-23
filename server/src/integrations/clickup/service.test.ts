import { describe, expect, test } from "bun:test";
import { ClickUpError, clickUpAuthError, type ClickUpApi } from "./api";
import type { ClickUpTask } from "../../../../shared/clickup";
import { createMemoryClickUpCredentialStore } from "./credentials";
import { createClickUpService } from "./service";
import type { ClickUpSettings } from "./settings";

const clickUpTask = {
  id: "86abc",
  name: "T",
  status: "backlog",
} as ClickUpTask;

function fakeApi(overrides: Partial<ClickUpApi> = {}): ClickUpApi {
  return {
    user: async () => ({ id: "7", name: "Ada" }),
    sprint: async (id) => ({
      id,
      name: "Sprint 14",
      start_at: null,
      due_at: null,
      folder: "Sprints",
      space: "Engineering",
    }),
    tasks: async () => ({ tasks: [], truncated: false, teamId: "9012345" }),
    siblingSprints: async (id) => [
      { id, name: "Sprint 14", start_at: null, due_at: null },
    ],
    task: async (id) => ({ ...clickUpTask, id }),
    createTask: async () => clickUpTask,
    addTaskToList: async () => undefined,
    ...overrides,
  };
}

function setup(
  options: {
    env?: Record<string, string | undefined>;
    settings?: ClickUpSettings;
    token?: string;
    api?: ClickUpApi;
  } = {},
) {
  let settings = options.settings;
  const credentials = createMemoryClickUpCredentialStore(
    options.token ? { version: 1, access_token: options.token } : null,
  );
  const service = createClickUpService({
    readSettings: async () => settings,
    updateSettings: async (update) => {
      settings = update(settings);
      return settings;
    },
    credentials,
    fetch: async () => {
      throw new Error("network not used");
    },
    env: options.env ?? {},
    now: () => Date.parse("2026-01-01T00:00:00.000Z"),
    api: options.api ?? fakeApi(),
  });
  return { service, credentials, settings: () => settings };
}

describe("ClickUp service", () => {
  test("starts unconfigured and never returns the token", async () => {
    const { service } = setup();
    const view = (await service.handle("bridge.clickup.config.get", {})) as any;
    expect(view.auth.state).toBe("not_configured");
    expect(view.token.source).toBeNull();

    const saved = (await service.handle("bridge.clickup.config.update", {
      enabled: true,
      token: "pk_secret",
      sprint: "https://app.clickup.com/9012345/v/li/901",
    })) as any;
    expect(saved.enabled).toBe(true);
    expect(saved.token.source).toBe("settings");
    expect(saved.sprint).toEqual({
      list_id: "901",
      source: "settings",
      name: null,
    });
    expect(saved.auth.state).toBe("authenticated");
    expect(JSON.stringify(saved)).not.toContain("pk_secret");
  });

  test("keeps the token out of settings.json", async () => {
    const { service, credentials, settings } = setup();
    await service.handle("bridge.clickup.config.update", {
      token: "pk_secret",
    });
    expect(credentials.read()?.access_token).toBe("pk_secret");
    expect(JSON.stringify(settings())).not.toContain("pk_secret");
    await service.handle("bridge.clickup.config.update", { token: null });
    expect(credentials.read()).toBeNull();
  });

  test("rejects invalid input without saving anything", async () => {
    const { service, settings, credentials } = setup();
    await expect(
      service.handle("bridge.clickup.config.update", { sprint: "not a list" }),
    ).rejects.toThrow("sprint list ID");
    await expect(
      service.handle("bridge.clickup.config.update", {
        token: "pk with space",
      }),
    ).rejects.toThrow("access token");
    expect(settings()).toBeUndefined();
    expect(credentials.read()).toBeNull();
  });

  test("environment values win and lock the browser fields", async () => {
    const { service } = setup({
      env: {
        ROAMGATE_CLICKUP_TOKEN: "pk_env",
        ROAMGATE_CLICKUP_SPRINT: "902",
      },
      token: "pk_saved",
      settings: { enabled: true, sprint_list_id: "901" },
    });
    const view = (await service.handle("bridge.clickup.config.get", {})) as any;
    expect(view.token.source).toBe("env");
    expect(view.sprint).toMatchObject({ list_id: "902", source: "env" });
    await expect(
      service.handle("bridge.clickup.config.update", { sprint: "903" }),
    ).rejects.toThrow("ROAMGATE_CLICKUP_SPRINT");
    await expect(
      service.handle("bridge.clickup.config.update", { token: "pk_new" }),
    ).rejects.toThrow("ROAMGATE_CLICKUP_TOKEN");
  });

  test("a blank environment variable counts as unset", async () => {
    const { service } = setup({
      env: { ROAMGATE_CLICKUP_TOKEN: " ", ROAMGATE_CLICKUP_SPRINT: "" },
      token: "pk_saved",
      settings: { enabled: true, sprint_list_id: "901" },
    });
    const view = (await service.handle("bridge.clickup.config.get", {})) as any;
    expect(view.token.source).toBe("settings");
    expect(view.sprint.source).toBe("settings");
  });

  test("fetches the sprint's tasks with the token in use", async () => {
    const seen: { listId: string; includeClosed: boolean }[] = [];
    const { service, settings } = setup({
      env: { ROAMGATE_CLICKUP_TOKEN: "pk_env" },
      settings: { enabled: true, sprint_list_id: "901" },
      api: fakeApi({
        tasks: async (listId, { includeClosed }) => {
          seen.push({ listId, includeClosed });
          return { tasks: [], truncated: false, teamId: "9012345" };
        },
      }),
    });
    const result = (await service.handle("bridge.clickup.tasks", {
      include_closed: true,
    })) as any;
    expect(seen).toEqual([{ listId: "901", includeClosed: true }]);
    expect(result.sprint.name).toBe("Sprint 14");
    expect(result.sprint.url).toBe("https://app.clickup.com/9012345/v/li/901");
    expect(settings()?.sprint_name).toBe("Sprint 14");
    const view = (await service.handle("bridge.clickup.config.get", {})) as any;
    expect(view.sprint.name).toBe("Sprint 14");
  });

  test("the first fetch records who the token belongs to", async () => {
    let userCalls = 0;
    const { service } = setup({
      env: { ROAMGATE_CLICKUP_TOKEN: "pk_env" },
      settings: { enabled: true, sprint_list_id: "901" },
      api: fakeApi({
        user: async () => {
          userCalls++;
          return { id: "7", name: "Ada" };
        },
      }),
    });
    await service.handle("bridge.clickup.tasks", {});
    await service.handle("bridge.clickup.tasks", {});
    expect(userCalls).toBe(1);
    const view = (await service.handle("bridge.clickup.config.get", {})) as any;
    expect(view.auth).toMatchObject({ account: "Ada", user_id: "7" });
  });

  test("explains what is missing before calling ClickUp", async () => {
    await expect(
      setup().service.handle("bridge.clickup.tasks", {}),
    ).rejects.toThrow("Choose a ClickUp sprint");
    await expect(
      setup({
        settings: { enabled: true, sprint_list_id: "901" },
      }).service.handle("bridge.clickup.tasks", {}),
    ).rejects.toThrow("Add an access token");
    await expect(
      setup({
        env: { ROAMGATE_CLICKUP_SPRINT: "not a list" },
        token: "pk_saved",
      }).service.handle("bridge.clickup.tasks", {}),
    ).rejects.toThrow("ROAMGATE_CLICKUP_SPRINT is not");
  });

  test("a rejected token shows as an error until the token changes", async () => {
    const { service } = setup({
      token: "pk_bad",
      settings: { enabled: true, sprint_list_id: "901" },
      api: fakeApi({
        sprint: async () => {
          throw clickUpAuthError("Token invalid");
        },
      }),
    });
    await expect(service.handle("bridge.clickup.tasks", {})).rejects.toThrow(
      "ClickUp sign-in required",
    );
    let view = (await service.handle("bridge.clickup.config.get", {})) as any;
    expect(view.auth.state).toBe("error");
    view = await service.handle("bridge.clickup.config.update", {
      token: "pk_new",
    });
    expect(view.auth.state).toBe("authenticated");
    expect(view.auth.error).toBeUndefined();
  });

  test("test records the account and sprint name", async () => {
    const { service } = setup({
      token: "pk_saved",
      settings: { enabled: true, sprint_list_id: "901" },
    });
    const view = (await service.handle("bridge.clickup.test", {})) as any;
    expect(view.auth).toMatchObject({
      state: "authenticated",
      account: "Ada",
      user_id: "7",
      checked_at: "2026-01-01T00:00:00.000Z",
    });
    expect(view.sprint.name).toBe("Sprint 14");
  });

  test("test reports a missing sprint without failing the token", async () => {
    const { service } = setup({
      token: "pk_saved",
      settings: { enabled: true, sprint_list_id: "901" },
      api: fakeApi({
        sprint: async () => {
          throw new ClickUpError(
            "ClickUp could not find that sprint list.",
            "clickup_not_found",
          );
        },
      }),
    });
    await expect(service.handle("bridge.clickup.test", {})).rejects.toThrow(
      "could not find",
    );
    const view = (await service.handle("bridge.clickup.config.get", {})) as any;
    expect(view.auth.state).toBe("authenticated");
  });

  test("remove deletes the token and settings", async () => {
    const { service, credentials, settings } = setup({
      token: "pk_saved",
      settings: { enabled: true, sprint_list_id: "901" },
    });
    const view = (await service.handle(
      "bridge.clickup.config.remove",
      {},
    )) as any;
    expect(credentials.read()).toBeNull();
    expect(settings()).toBeUndefined();
    expect(view.enabled).toBe(false);
  });

  test("new tasks go to the backlog list, then to the chosen sprint", async () => {
    const calls: unknown[] = [];
    const api = fakeApi({
      createTask: async (listId, input) => {
        calls.push([listId, input]);
        return clickUpTask;
      },
      addTaskToList: async (listId, taskId) => {
        calls.push([listId, taskId]);
      },
    });
    const { service } = setup({ token: "pk_saved", api });
    const input = { name: "T", description: "D" };
    expect(await service.createTask(input)).toEqual({
      task: clickUpTask,
      warning: null,
    });
    await service.createTask({ ...input, sprintId: "901" });
    const body = { ...input, status: "backlog" };
    expect(calls).toEqual([
      ["900601046558", body],
      ["900601046558", body],
      ["901", "86abc"],
    ]);
    calls.length = 0;
    await setup({
      env: { ROAMGATE_CLICKUP_BACKLOG: "https://app.clickup.com/1/v/li/77" },
      token: "pk_saved",
      api,
    }).service.createTask(input);
    expect(calls).toEqual([["77", body]]);
    await expect(
      service.createTask({ ...input, sprintId: "not a list" }),
    ).rejects.toThrow("Invalid sprint");
    expect(calls).toHaveLength(1);
  });

  test("a failed sprint step keeps the created task", async () => {
    const { service } = setup({
      token: "pk_saved",
      api: fakeApi({
        addTaskToList: async () => {
          throw new ClickUpError("nope", "clickup_request_failed");
        },
      }),
    });
    const result = await service.createTask({
      name: "T",
      description: "",
      sprintId: "901",
    });
    expect(result.task).toBe(clickUpTask);
    expect(result.warning).toContain("not added to the sprint: nope");
  });

  test("lists sprints around the configured one and reads single tasks", async () => {
    const { service } = setup({
      token: "pk_saved",
      settings: { enabled: true, sprint_list_id: "901" },
    });
    expect(await service.handle("bridge.clickup.sprints", {})).toMatchObject({
      sprints: [{ id: "901" }],
      current_id: "901",
    });
    expect(
      await service.handle("bridge.clickup.task", { id: "86x" }),
    ).toMatchObject({ id: "86x" });
    await expect(
      service.handle("bridge.clickup.task", { id: "../list/1" }),
    ).rejects.toThrow("Invalid ClickUp task");
  });
});
