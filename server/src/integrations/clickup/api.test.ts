import { describe, expect, test } from "bun:test";
import {
  CLICKUP_API_BASE,
  createClickUpApi,
  parseClickUpTask,
  type FetchLike,
} from "./api";

const rawTask = {
  id: "86abc",
  custom_id: "DEV-12",
  name: "Fix login",
  text_content: "Steps to reproduce",
  status: { status: "in progress", type: "custom", color: "#4194f6" },
  priority: { priority: "high" },
  assignees: [{ id: 7, username: "Ada Lovelace", initials: "" }],
  tags: [{ name: "auth" }],
  points: 3,
  date_updated: "1700000000000",
  due_date: null,
  url: "https://app.clickup.com/t/86abc",
  team_id: "9012345",
  parent: null,
};

describe("parseClickUpTask", () => {
  test("maps ClickUp's task shape", () => {
    expect(parseClickUpTask(rawTask)).toEqual({
      id: "86abc",
      custom_id: "DEV-12",
      name: "Fix login",
      description: "Steps to reproduce",
      status: "in progress",
      status_type: "custom",
      status_color: "#4194f6",
      priority: "high",
      assignees: [{ id: "7", name: "Ada Lovelace", initials: "AL" }],
      tags: ["auth"],
      points: 3,
      updated_at: new Date(1700000000000).toISOString(),
      due_at: null,
      url: "https://app.clickup.com/t/86abc",
      parent: null,
    });
  });

  test("tolerates missing fields", () => {
    const task = parseClickUpTask({ id: "1", status: { type: "weird" } })!;
    expect(task.name).toBe("(untitled)");
    expect(task.status_type).toBe("custom");
    expect(task.priority).toBeNull();
    expect(task.points).toBeNull();
    expect(parseClickUpTask({})).toBeNull();
  });
});

describe("createClickUpApi", () => {
  test("sends the token and pages until the last page", async () => {
    const calls: { url: string; auth: string | null }[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({
        url,
        auth: new Headers(init?.headers).get("Authorization"),
      });
      const page = Number(new URL(url).searchParams.get("page"));
      return Response.json({
        tasks: page === 0 ? [rawTask] : [{ ...rawTask, id: "86def" }],
        last_page: page === 1,
      });
    };
    const api = createClickUpApi({ fetch, token: () => "pk_secret" });
    const result = await api.tasks("901", { includeClosed: true });
    expect(result.tasks.map((task) => task.id)).toEqual(["86abc", "86def"]);
    expect(result.truncated).toBe(false);
    expect(result.teamId).toBe("9012345");
    expect(calls).toHaveLength(2);
    expect(calls[0].auth).toBe("pk_secret");
    expect(calls[0].url.startsWith(`${CLICKUP_API_BASE}/list/901/task?`)).toBe(
      true,
    );
    const query = new URL(calls[0].url).searchParams;
    expect(query.get("include_closed")).toBe("true");
    // Without this ClickUp omits tasks whose home list is not the sprint.
    expect(query.get("include_timl")).toBe("true");
  });

  test("stops at a short page when last_page is missing", async () => {
    let calls = 0;
    const api = createClickUpApi({
      fetch: async () => {
        calls++;
        return Response.json({ tasks: [rawTask] });
      },
      token: () => "pk_secret",
    });
    expect(
      (await api.tasks("901", { includeClosed: false })).tasks,
    ).toHaveLength(1);
    expect(calls).toBe(1);
  });

  test("marks a sprint larger than the page budget as truncated", async () => {
    const api = createClickUpApi({
      fetch: async () => Response.json({ tasks: [rawTask], last_page: false }),
      token: () => "pk_secret",
    });
    expect((await api.tasks("901", { includeClosed: false })).truncated).toBe(
      true,
    );
  });

  test("maps HTTP failures to typed errors", async () => {
    const respond = (status: number) =>
      createClickUpApi({
        fetch: async () => Response.json({ err: "Token invalid" }, { status }),
        token: () => "pk_bad",
      });
    await expect(respond(401).user()).rejects.toMatchObject({
      code: "clickup_auth_required",
      message: "ClickUp sign-in required: Token invalid",
    });
    await expect(respond(404).sprint("1")).rejects.toMatchObject({
      code: "clickup_not_found",
    });
    await expect(respond(429).user()).rejects.toMatchObject({
      code: "clickup_rate_limited",
    });
    await expect(respond(500).user()).rejects.toMatchObject({
      code: "clickup_request_failed",
    });
  });

  test("reads the sprint list", async () => {
    const api = createClickUpApi({
      fetch: async () =>
        Response.json({
          id: "901",
          name: "Sprint 14",
          start_date: "1700000000000",
          due_date: "1701000000000",
          folder: { name: "Sprints" },
          space: { name: "Engineering" },
        }),
      token: () => "pk_secret",
    });
    expect(await api.sprint("901")).toEqual({
      id: "901",
      name: "Sprint 14",
      start_at: new Date(1700000000000).toISOString(),
      due_at: new Date(1701000000000).toISOString(),
      folder: "Sprints",
      space: "Engineering",
    });
  });

  test("creates a task and adds it to a sprint", async () => {
    const calls: unknown[] = [];
    const api = createClickUpApi({
      fetch: async (url, init) => {
        calls.push([
          init?.method ?? "GET",
          url.slice(CLICKUP_API_BASE.length),
          init?.body ? JSON.parse(String(init.body)) : undefined,
        ]);
        return Response.json(rawTask);
      },
      token: () => "pk_secret",
    });
    const created = await api.createTask("900", {
      name: "T",
      description: "**D**",
      status: "backlog",
    });
    expect(created.id).toBe("86abc");
    await api.addTaskToList("901", created.id);
    await api.task("86abc");
    expect(calls).toEqual([
      [
        "POST",
        "/list/900/task",
        { name: "T", markdown_content: "**D**", status: "backlog" },
      ],
      ["POST", "/list/901/task/86abc", {}],
      ["GET", "/task/86abc?include_markdown_description=true", undefined],
    ]);
  });

  test("sprints are the lists of the sprint's folder, newest first", async () => {
    const list = (id: string, start: string | null) => ({
      id,
      name: `S${id}`,
      start_date: start,
    });
    const respond = (folder: unknown) =>
      createClickUpApi({
        fetch: async (url) =>
          Response.json(
            url.includes("/folder/55/list")
              ? {
                  lists: [
                    list("1", "1000"),
                    list("2", "2000"),
                    list("3", null),
                  ],
                }
              : { ...list("1", "1000"), folder },
          ),
        token: () => "pk_secret",
      });
    const ids = async (folder: unknown) =>
      (await respond(folder).siblingSprints("1")).map((sprint) => sprint.id);
    expect(await ids({ id: "55" })).toEqual(["2", "1", "3"]);
    expect(await ids({ id: "55", hidden: true })).toEqual(["1"]);
  });
});
